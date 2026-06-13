/**
 * API-Football poller — three independent setInterval loops:
 *
 *   Loop 1 (FOOTBALL_LIVE_POLL_MS): live fixtures + events/cards/goals
 *   Loop 2 (FOOTBALL_STANDINGS_POLL_MS): group standings
 *   Loop 3 (FOOTBALL_LINEUP_POLL_MS): lineups for upcoming matches (T−60m)
 *
 * When no WC matches are live, Loop 1 slows to 60s to conserve API quota.
 *
 * NOTE: API-Football free tier = 100 req/day. A paid plan is required for
 * live World Cup monitoring of multiple concurrent matches.
 */
import { apifbClient } from './client.js';
import { diffFixtureEvents } from './eventDiff.js';
import { healthState } from '../../api/routes/health.js';
import { config } from '../../config.js';
import {
  upsertFixture,
  getFixtureByApifootballId,
  getLiveFixtures,
} from '../../db/repo/fixturesRepo.js';
import { insertMatchEvent } from '../../db/repo/fixturesRepo.js';
import { getTeamByApifootballId, updateTeamGroupCode } from '../../db/repo/teamsRepo.js';
import { bus } from '../../bus/eventBus.js';
import type { ApifbFixture, ApifbFixtureWithEvents, ApifbStandingTeam } from '../../types/index.js';

// In-memory standings cache (consumed by the model engine in later phases)
export const standingsCache = new Map<string, ApifbStandingTeam[]>();

// ---------------------------------------------------------------------------
// API helpers
// ---------------------------------------------------------------------------

async function fetchLiveFixtures(): Promise<ApifbFixtureWithEvents[]> {
  const res = await apifbClient.get<{
    response: ApifbFixtureWithEvents[];
  }>('/fixtures', {
    params: {
      live: 'all',
      league: config.API_FOOTBALL_LEAGUE_ID,
      season: config.API_FOOTBALL_SEASON,
    },
  });
  return res.data.response ?? [];
}

async function fetchFixtureEvents(fixtureId: number): Promise<ApifbFixtureWithEvents | null> {
  try {
    const res = await apifbClient.get<{ response: ApifbFixtureWithEvents[] }>('/fixtures/events', {
      params: { fixture: fixtureId },
    });
    const fixture = res.data.response[0];
    return fixture ?? null;
  } catch {
    return null;
  }
}

async function fetchStandings(): Promise<ApifbStandingTeam[][]> {
  const res = await apifbClient.get<{
    response: Array<{ league: { standings: ApifbStandingTeam[][] } }>;
  }>('/standings', {
    params: { league: config.API_FOOTBALL_LEAGUE_ID, season: config.API_FOOTBALL_SEASON },
  });
  return res.data.response[0]?.league?.standings ?? [];
}

async function fetchLineup(fixtureId: number): Promise<void> {
  // Lineups are logged for future use by Phase 2 model; not consumed in Phase 1
  try {
    const res = await apifbClient.get('/fixtures/lineups', { params: { fixture: fixtureId } });
    console.log(`[poller] lineup fetched for fixture ${fixtureId}: ${res.data.results} items`);
  } catch (err) {
    console.warn(`[poller] lineup fetch failed for ${fixtureId}:`, (err as Error).message);
  }
}

// ---------------------------------------------------------------------------
// Normalize and persist a fixture
// ---------------------------------------------------------------------------

async function processFixture(fixture: ApifbFixture): Promise<number> {
  const homeTeam = await getTeamByApifootballId(fixture.teams.home.id);
  const awayTeam = await getTeamByApifootballId(fixture.teams.away.id);

  // Derive group_code from whichever team has it set (both should agree)
  const groupCode = homeTeam?.group_code ?? awayTeam?.group_code ?? null;

  const internalId = await upsertFixture(
    fixture.fixture.id,
    groupCode,
    homeTeam?.id ?? null,
    awayTeam?.id ?? null,
    new Date(fixture.fixture.date),
    fixture.fixture.status.short,
    fixture.goals.home ?? 0,
    fixture.goals.away ?? 0,
    null,
  );

  healthState.lastFootballPollMs = Date.now();
  return internalId;
}

// ---------------------------------------------------------------------------
// Loop 1 — live fixtures + event diff
// ---------------------------------------------------------------------------

let loop1Timer: ReturnType<typeof setTimeout> | null = null;
let isAnyMatchLive = false;

async function runLiveLoop(): Promise<void> {
  try {
    const liveFixtures = await fetchLiveFixtures();
    isAnyMatchLive = liveFixtures.length > 0;

    for (const fixture of liveFixtures) {
      const internalId = await processFixture(fixture);
      const dbFixture = await getFixtureByApifootballId(fixture.fixture.id);
      if (!dbFixture) continue;

      // Fetch full events payload separately (live endpoint may not include events)
      const withEvents = await fetchFixtureEvents(fixture.fixture.id);
      if (withEvents) {
        diffFixtureEvents(
          { ...fixture, events: withEvents.events ?? [] },
          internalId,
          dbFixture.home_team_id,
          dbFixture.away_team_id,
        );
      }
    }
  } catch (err) {
    console.warn('[poller] live loop error:', (err as Error).message);
  }

  // Adaptive interval: slow down when no matches are live
  const delay = isAnyMatchLive ? config.FOOTBALL_LIVE_POLL_MS : 60000;
  loop1Timer = setTimeout(runLiveLoop, delay);
}

// ---------------------------------------------------------------------------
// Loop 2 — standings
// ---------------------------------------------------------------------------

let loop2Timer: ReturnType<typeof setInterval> | null = null;

// API-Football returns "Group A", "Group B", etc. — extract just the letter.
function normalizeGroupCode(raw: string): string | null {
  const m = /(?:group\s+)?([A-L])/i.exec(raw);
  return m ? m[1]!.toUpperCase() : null;
}

async function runStandingsLoop(): Promise<void> {
  try {
    const allGroups = await fetchStandings();
    let updatedTeams = 0;
    for (const group of allGroups) {
      if (group.length === 0) continue;
      const rawGroup = group[0]?.group ?? 'UNKNOWN';
      standingsCache.set(rawGroup, group);

      const groupCode = normalizeGroupCode(rawGroup);
      if (!groupCode) continue;

      for (const standing of group) {
        await updateTeamGroupCode(standing.team.id, groupCode);
        updatedTeams++;
      }
    }
    console.log(`[poller] standings updated for ${allGroups.length} groups; group_code persisted for ${updatedTeams} teams`);
  } catch (err) {
    console.warn('[poller] standings loop error:', (err as Error).message);
  }
}

// ---------------------------------------------------------------------------
// Loop 3 — upcoming match lineups
// ---------------------------------------------------------------------------

let loop3Timer: ReturnType<typeof setInterval> | null = null;

async function runLineupLoop(): Promise<void> {
  try {
    const now = Date.now();
    const soon = new Date(now + 60 * 60 * 1000);

    const res = await apifbClient.get<{ response: ApifbFixture[] }>('/fixtures', {
      params: {
        league: config.API_FOOTBALL_LEAGUE_ID,
        season: config.API_FOOTBALL_SEASON,
        status: 'NS',
        from: new Date(now).toISOString().slice(0, 10),
        to: soon.toISOString().slice(0, 10),
      },
    });

    for (const fixture of res.data.response ?? []) {
      const kickoff = new Date(fixture.fixture.date).getTime();
      if (kickoff - now <= 60 * 60 * 1000) {
        await fetchLineup(fixture.fixture.id);
      }
    }
  } catch (err) {
    console.warn('[poller] lineup loop error:', (err as Error).message);
  }
}

// ---------------------------------------------------------------------------
// Loop 4 — full fixture list sync (NS + recent results)
// Ensures all WC fixtures are in the DB so the MC can simulate them.
// Runs at boot and every 10m alongside standings.
// ---------------------------------------------------------------------------

let loop4Timer: ReturnType<typeof setInterval> | null = null;

async function runFixtureSync(): Promise<void> {
  try {
    // Fetch all group-stage fixtures (current group stage runs ~17 days)
    const now = new Date();
    const from = '2026-06-11'; // WC group stage start
    const to = new Date(now.getTime() + 20 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

    const res = await apifbClient.get<{ response: ApifbFixture[] }>('/fixtures', {
      params: {
        league: config.API_FOOTBALL_LEAGUE_ID,
        season: config.API_FOOTBALL_SEASON,
        from,
        to,
      },
    });

    const fixtures = res.data.response ?? [];
    let upserted = 0;
    for (const fixture of fixtures) {
      await processFixture(fixture);
      upserted++;
    }
    console.log(`[poller] fixture sync: upserted ${upserted} fixtures`);
  } catch (err) {
    console.warn('[poller] fixture sync error:', (err as Error).message);
  }
}

// ---------------------------------------------------------------------------
// Public start
// ---------------------------------------------------------------------------

export function startFootballPoller(): void {
  console.log('[poller] starting API-Football loops');
  console.log(`[poller] NOTE: Pro plan active — ${config.API_FOOTBALL_LEAGUE_ID} season ${config.API_FOOTBALL_SEASON}`);

  void runLiveLoop();

  loop2Timer = setInterval(() => void runStandingsLoop(), config.FOOTBALL_STANDINGS_POLL_MS);
  void runStandingsLoop();

  loop3Timer = setInterval(() => void runLineupLoop(), config.FOOTBALL_LINEUP_POLL_MS);

  loop4Timer = setInterval(() => void runFixtureSync(), config.FOOTBALL_STANDINGS_POLL_MS);
  void runFixtureSync(); // run immediately at boot
}

export function stopFootballPoller(): void {
  if (loop1Timer) { clearTimeout(loop1Timer); loop1Timer = null; }
  if (loop2Timer) { clearInterval(loop2Timer); loop2Timer = null; }
  if (loop3Timer) { clearInterval(loop3Timer); loop3Timer = null; }
  if (loop4Timer) { clearInterval(loop4Timer); loop4Timer = null; }
}
