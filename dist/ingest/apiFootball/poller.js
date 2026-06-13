"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.standingsCache = void 0;
exports.startFootballPoller = startFootballPoller;
exports.stopFootballPoller = stopFootballPoller;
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
const client_js_1 = require("./client.js");
const eventDiff_js_1 = require("./eventDiff.js");
const health_js_1 = require("../../api/routes/health.js");
const config_js_1 = require("../../config.js");
const fixturesRepo_js_1 = require("../../db/repo/fixturesRepo.js");
const teamsRepo_js_1 = require("../../db/repo/teamsRepo.js");
// In-memory standings cache (consumed by the model engine in later phases)
exports.standingsCache = new Map();
// ---------------------------------------------------------------------------
// API helpers
// ---------------------------------------------------------------------------
async function fetchLiveFixtures() {
    const res = await client_js_1.apifbClient.get('/fixtures', {
        params: {
            live: 'all',
            league: config_js_1.config.API_FOOTBALL_LEAGUE_ID,
            season: config_js_1.config.API_FOOTBALL_SEASON,
        },
    });
    return res.data.response ?? [];
}
async function fetchFixtureEvents(fixtureId) {
    try {
        const res = await client_js_1.apifbClient.get('/fixtures/events', {
            params: { fixture: fixtureId },
        });
        const fixture = res.data.response[0];
        return fixture ?? null;
    }
    catch {
        return null;
    }
}
async function fetchStandings() {
    const res = await client_js_1.apifbClient.get('/standings', {
        params: { league: config_js_1.config.API_FOOTBALL_LEAGUE_ID, season: config_js_1.config.API_FOOTBALL_SEASON },
    });
    return res.data.response[0]?.league?.standings ?? [];
}
async function fetchLineup(fixtureId) {
    // Lineups are logged for future use by Phase 2 model; not consumed in Phase 1
    try {
        const res = await client_js_1.apifbClient.get('/fixtures/lineups', { params: { fixture: fixtureId } });
        console.log(`[poller] lineup fetched for fixture ${fixtureId}: ${res.data.results} items`);
    }
    catch (err) {
        console.warn(`[poller] lineup fetch failed for ${fixtureId}:`, err.message);
    }
}
// ---------------------------------------------------------------------------
// Normalize and persist a fixture
// ---------------------------------------------------------------------------
async function processFixture(fixture) {
    const homeTeam = await (0, teamsRepo_js_1.getTeamByApifootballId)(fixture.teams.home.id);
    const awayTeam = await (0, teamsRepo_js_1.getTeamByApifootballId)(fixture.teams.away.id);
    // Derive group_code from whichever team has it set (both should agree)
    const groupCode = homeTeam?.group_code ?? awayTeam?.group_code ?? null;
    const internalId = await (0, fixturesRepo_js_1.upsertFixture)(fixture.fixture.id, groupCode, homeTeam?.id ?? null, awayTeam?.id ?? null, new Date(fixture.fixture.date), fixture.fixture.status.short, fixture.goals.home ?? 0, fixture.goals.away ?? 0, null);
    health_js_1.healthState.lastFootballPollMs = Date.now();
    return internalId;
}
// ---------------------------------------------------------------------------
// Loop 1 — live fixtures + event diff
// ---------------------------------------------------------------------------
let loop1Timer = null;
let isAnyMatchLive = false;
async function runLiveLoop() {
    try {
        const liveFixtures = await fetchLiveFixtures();
        isAnyMatchLive = liveFixtures.length > 0;
        for (const fixture of liveFixtures) {
            const internalId = await processFixture(fixture);
            const dbFixture = await (0, fixturesRepo_js_1.getFixtureByApifootballId)(fixture.fixture.id);
            if (!dbFixture)
                continue;
            // Fetch full events payload separately (live endpoint may not include events)
            const withEvents = await fetchFixtureEvents(fixture.fixture.id);
            if (withEvents) {
                (0, eventDiff_js_1.diffFixtureEvents)({ ...fixture, events: withEvents.events ?? [] }, internalId, dbFixture.home_team_id, dbFixture.away_team_id);
            }
        }
    }
    catch (err) {
        console.warn('[poller] live loop error:', err.message);
    }
    // Adaptive interval: slow down when no matches are live
    const delay = isAnyMatchLive ? config_js_1.config.FOOTBALL_LIVE_POLL_MS : 60000;
    loop1Timer = setTimeout(runLiveLoop, delay);
}
// ---------------------------------------------------------------------------
// Loop 2 — standings
// ---------------------------------------------------------------------------
let loop2Timer = null;
// API-Football returns "Group A", "Group B", etc. — extract just the letter.
function normalizeGroupCode(raw) {
    const m = /(?:group\s+)?([A-L])/i.exec(raw);
    return m ? m[1].toUpperCase() : null;
}
async function runStandingsLoop() {
    try {
        const allGroups = await fetchStandings();
        let updatedTeams = 0;
        for (const group of allGroups) {
            if (group.length === 0)
                continue;
            const rawGroup = group[0]?.group ?? 'UNKNOWN';
            exports.standingsCache.set(rawGroup, group);
            const groupCode = normalizeGroupCode(rawGroup);
            if (!groupCode)
                continue;
            for (const standing of group) {
                await (0, teamsRepo_js_1.updateTeamGroupCode)(standing.team.id, groupCode);
                updatedTeams++;
            }
        }
        console.log(`[poller] standings updated for ${allGroups.length} groups; group_code persisted for ${updatedTeams} teams`);
    }
    catch (err) {
        console.warn('[poller] standings loop error:', err.message);
    }
}
// ---------------------------------------------------------------------------
// Loop 3 — upcoming match lineups
// ---------------------------------------------------------------------------
let loop3Timer = null;
async function runLineupLoop() {
    try {
        const now = Date.now();
        const soon = new Date(now + 60 * 60 * 1000);
        const res = await client_js_1.apifbClient.get('/fixtures', {
            params: {
                league: config_js_1.config.API_FOOTBALL_LEAGUE_ID,
                season: config_js_1.config.API_FOOTBALL_SEASON,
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
    }
    catch (err) {
        console.warn('[poller] lineup loop error:', err.message);
    }
}
// ---------------------------------------------------------------------------
// Loop 4 — full fixture list sync (NS + recent results)
// Ensures all WC fixtures are in the DB so the MC can simulate them.
// Runs at boot and every 10m alongside standings.
// ---------------------------------------------------------------------------
let loop4Timer = null;
async function runFixtureSync() {
    try {
        // Fetch all group-stage fixtures (current group stage runs ~17 days)
        const now = new Date();
        const from = '2026-06-11'; // WC group stage start
        const to = new Date(now.getTime() + 20 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
        const res = await client_js_1.apifbClient.get('/fixtures', {
            params: {
                league: config_js_1.config.API_FOOTBALL_LEAGUE_ID,
                season: config_js_1.config.API_FOOTBALL_SEASON,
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
    }
    catch (err) {
        console.warn('[poller] fixture sync error:', err.message);
    }
}
// ---------------------------------------------------------------------------
// Public start
// ---------------------------------------------------------------------------
function startFootballPoller() {
    console.log('[poller] starting API-Football loops');
    console.log(`[poller] NOTE: Pro plan active — ${config_js_1.config.API_FOOTBALL_LEAGUE_ID} season ${config_js_1.config.API_FOOTBALL_SEASON}`);
    void runLiveLoop();
    loop2Timer = setInterval(() => void runStandingsLoop(), config_js_1.config.FOOTBALL_STANDINGS_POLL_MS);
    void runStandingsLoop();
    loop3Timer = setInterval(() => void runLineupLoop(), config_js_1.config.FOOTBALL_LINEUP_POLL_MS);
    loop4Timer = setInterval(() => void runFixtureSync(), config_js_1.config.FOOTBALL_STANDINGS_POLL_MS);
    void runFixtureSync(); // run immediately at boot
}
function stopFootballPoller() {
    if (loop1Timer) {
        clearTimeout(loop1Timer);
        loop1Timer = null;
    }
    if (loop2Timer) {
        clearInterval(loop2Timer);
        loop2Timer = null;
    }
    if (loop3Timer) {
        clearInterval(loop3Timer);
        loop3Timer = null;
    }
    if (loop4Timer) {
        clearInterval(loop4Timer);
        loop4Timer = null;
    }
}
