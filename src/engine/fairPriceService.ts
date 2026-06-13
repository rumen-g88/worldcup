/**
 * Layer 5 — Fair price service.
 *
 * Subscribes to the event bus for recalc triggers, debounces rapid triggers,
 * assembles McInput from live DB state + ratings, runs the MC, validates invariants,
 * and writes results atomically to sim_runs + fair_prices.
 *
 * Also maintains a periodic baseline timer: every 60s while any match is live,
 * every 15m otherwise.
 */

import crypto from 'crypto';
import { bus } from '../bus/eventBus.js';
import { config } from '../config.js';
import { getPool } from '../db/connection.js';
import { getLiveFixtures, getAllActiveFixtures } from '../db/repo/fixturesRepo.js';
import { getAllTeams } from '../db/repo/teamsRepo.js';
import { saveSimRun } from '../db/repo/simsRepo.js';
import { appendLedgerRows } from '../calibration/ledger.js';
import { runMonteCarlo, checkInvariants } from '../model/tournament/monteCarlo.js';
import { getOrBuildMatrix } from '../model/tournament/simCache.js';
import { invalidateAll, invalidateFixture } from '../model/tournament/simCache.js';
import {
  getLambda,
  getRho,
  getCurrentVersion,
  getGlobalParams,
} from '../model/ratings/ratingsStore.js';
import type { McInput, SimFixture, SimTeam } from '../model/tournament/monteCarlo.js';
import type { GroupCode } from '../model/tournament/format2026.js';
import type { MatchState } from '../model/match/inPlay.js';
import type { MatchEvent } from '../bus/eventBus.js';

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

let lastSimRunId: number | null = null;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let periodicTimer: ReturnType<typeof setInterval> | null = null;
let anyMatchLive = false;
let lastTriggerType = 'BASELINE';
let lastTriggerEventId: number | null = null;

// ---------------------------------------------------------------------------
// Live match state cache (in-memory, populated by event bus)
// ---------------------------------------------------------------------------

interface LiveState {
  homeGoals: number;
  awayGoals: number;
  minuteElapsed: number;
  homeRedCards: number;
  awayRedCards: number;
  statusShort: string;
}

const liveMatchStates = new Map<number, LiveState>(); // keyed by internal fixture id

// ---------------------------------------------------------------------------
// News adjustments (loaded from DB on each sim run)
// ---------------------------------------------------------------------------

interface NewsAdj {
  teamId: number;
  goalsDelta: number;
}

async function loadActiveNewsAdjustments(): Promise<NewsAdj[]> {
  const pool = getPool();
  const [rows] = await pool.query<Array<{ team_id: number; goals_delta: number }> & import('mysql2').RowDataPacket[]>(
    `SELECT na.team_id, na.goals_delta
     FROM news_adjustments na
     INNER JOIN teams t ON t.id = na.team_id
     WHERE na.expires_at > NOW()
     ORDER BY na.created_at DESC`,
  );
  return (rows as Array<{ team_id: number; goals_delta: number }>).map((r) => ({
    teamId: r.team_id,
    goalsDelta: Number(r.goals_delta),
  }));
}

// ---------------------------------------------------------------------------
// Build McInput from DB state
// ---------------------------------------------------------------------------

async function buildMcInput(seed: number): Promise<McInput | null> {
  const allTeams = await getAllTeams();
  if (allTeams.length === 0) return null;

  const allFixtures = await getAllActiveFixtures();
  const newsAdjs = await loadActiveNewsAdjustments();
  const rho = getRho();
  const { mu } = getGlobalParams();

  // Build group → teams map
  const groups = new Map<GroupCode, SimTeam[]>();
  for (const team of allTeams) {
    if (!team.group_code) continue;
    const gc = team.group_code as GroupCode;
    const { lambdaH } = getLambda(team.id, team.id); // dummy — just get attack/defence
    const ratings = getGlobalParams(); // we need per-team ratings
    const entry: SimTeam = {
      teamId: team.id,
      groupCode: gc,
      attack: 0, // populated below
      defence: 0,
    };
    const list = groups.get(gc) ?? [];
    list.push(entry);
    groups.set(gc, list);
  }

  if (groups.size === 0) {
    console.warn('[fairPriceService] no group_code assigned to any team — skipping MC until standings populated');
    return null;
  }

  // Populate attack/defence from ratingsStore
  const { getAllRatings } = await import('../model/ratings/ratingsStore.js');
  const ratingsList = getAllRatings();
  const ratingsMap = new Map(ratingsList.map((r) => [r.teamId, r]));
  for (const teams of groups.values()) {
    for (const t of teams) {
      const r = ratingsMap.get(t.teamId);
      if (r) { t.attack = r.attack; t.defence = r.defence; }
    }
  }

  // Build fixtures list
  const simFixtures: SimFixture[] = [];
  for (const fix of allFixtures) {
    if (!fix.group_code || !fix.home_team_id || !fix.away_team_id) continue;

    const isFinished = ['FT', 'AET', 'PEN'].includes(fix.status ?? '');
    const liveStateRaw = liveMatchStates.get(fix.id);

    const { lambdaH, lambdaA } = getLambda(fix.home_team_id, fix.away_team_id, true);

    const homeNewsAdj = newsAdjs.find((a) => a.teamId === fix.home_team_id);
    const awayNewsAdj = newsAdjs.find((a) => a.teamId === fix.away_team_id);
    const fixtureNewsAdjs = [
      ...(homeNewsAdj ? [homeNewsAdj] : []),
      ...(awayNewsAdj ? [awayNewsAdj] : []),
    ];

    let liveState: MatchState | null = null;
    if (liveStateRaw && !isFinished) {
      liveState = {
        minuteElapsed: liveStateRaw.minuteElapsed,
        homeGoals: liveStateRaw.homeGoals,
        awayGoals: liveStateRaw.awayGoals,
        homeRedCards: liveStateRaw.homeRedCards,
        awayRedCards: liveStateRaw.awayRedCards,
        isExtraTime: ['ET', 'BT'].includes(liveStateRaw.statusShort),
        statusShort: liveStateRaw.statusShort,
      };
    }

    simFixtures.push({
      fixtureId: fix.id,
      groupCode: fix.group_code as GroupCode,
      homeTeamId: fix.home_team_id,
      awayTeamId: fix.away_team_id,
      actualHomeGoals: isFinished ? fix.home_goals : null,
      actualAwayGoals: isFinished ? fix.away_goals : null,
      lambdaH,
      lambdaA,
      fixtureInput: {
        fixtureId: fix.id,
        homeTeamId: fix.home_team_id,
        awayTeamId: fix.away_team_id,
        lambdaH,
        lambdaA,
        rho,
        liveState,
        newsAdjustments: fixtureNewsAdjs,
      },
    });
  }

  const hashInput = JSON.stringify({
    ratingsVersion: getCurrentVersion(),
    fixtures: simFixtures.map((f) => ({
      id: f.fixtureId,
      lH: f.lambdaH.toFixed(4),
      lA: f.lambdaA.toFixed(4),
    })),
    newsAdjs: newsAdjs.map((a) => `${a.teamId}:${a.goalsDelta.toFixed(3)}`).sort(),
  });
  const inputsHash = crypto.createHash('sha256').update(hashInput).digest('hex').slice(0, 16);

  return { seed, nSims: config.N_SIMS, groups, fixtures: simFixtures, rho, mu };
}

// ---------------------------------------------------------------------------
// Run one sim cycle
// ---------------------------------------------------------------------------

async function runSimCycle(triggerType: string, triggerEventId: number | null): Promise<void> {
  const seed = Math.floor(Math.random() * 2 ** 32);
  const mcInput = await buildMcInput(seed);
  if (!mcInput) {
    console.warn('[fairPriceService] no teams/fixtures loaded — skipping sim');
    return;
  }

  const output = runMonteCarlo(mcInput);
  const invariants = checkInvariants(output);

  if (!invariants.passed) {
    console.error('[fairPriceService] SIM_INVARIANT_FAILED:', invariants.violations);
    return; // Do not persist invalid results
  }

  const fairPrices: Array<{ teamId: number; marketType: 'WINNER' | 'ADVANCE'; fair: number; mcStderr: number }> = [];
  for (const [teamId, fair] of output.winnerProb) {
    fairPrices.push({ teamId, marketType: 'WINNER', fair, mcStderr: output.mcStderr.get(teamId) ?? 0 });
  }
  for (const [teamId, fair] of output.advanceProb) {
    const stderr = Math.sqrt(fair * (1 - fair) / output.nSims);
    fairPrices.push({ teamId, marketType: 'ADVANCE', fair, mcStderr: stderr });
  }

  const hashInput = JSON.stringify({ seed, nSims: mcInput.nSims, ratingsVersion: getCurrentVersion() });
  const inputsHash = crypto.createHash('sha256').update(hashInput).digest('hex').slice(0, 16);

  try {
    const simRunId = await saveSimRun(
      triggerType,
      triggerEventId,
      output.nSims,
      String(seed),
      Math.round(output.durationMs),
      getCurrentVersion(),
      inputsHash,
      fairPrices,
    );
    lastSimRunId = simRunId;

    // Append to calibration ledger
    await appendLedgerRows(simRunId, output);

    console.log(
      `[fairPriceService] sim complete — trigger=${triggerType} sims=${output.nSims} ` +
      `duration=${Math.round(output.durationMs)}ms invariants=${invariants.passed ? 'OK' : 'FAIL'}`,
    );
  } catch (err) {
    console.error('[fairPriceService] failed to persist sim results:', (err as Error).message);
  }
}

// ---------------------------------------------------------------------------
// Debounced trigger
// ---------------------------------------------------------------------------

function scheduleSim(triggerType: string, triggerEventId: number | null): void {
  lastTriggerType = triggerType;
  lastTriggerEventId = triggerEventId;

  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    void runSimCycle(lastTriggerType, lastTriggerEventId);
  }, config.SIM_DEBOUNCE_MS);
}

// ---------------------------------------------------------------------------
// Event bus subscriptions
// ---------------------------------------------------------------------------

function onMatchEvent(event: MatchEvent): void {
  if (!['GOAL', 'RED_CARD', 'EVENT_REVERSAL', 'STATUS_CHANGE'].includes(event.type)) return;

  // Update live state cache
  if (event.type === 'GOAL' || event.type === 'RED_CARD') {
    const state = liveMatchStates.get(event.fixtureId) ?? {
      homeGoals: 0, awayGoals: 0, minuteElapsed: event.minute ?? 0,
      homeRedCards: 0, awayRedCards: 0, statusShort: '1H',
    };
    // This is a simplified update — the full state is polled from API-Football
    liveMatchStates.set(event.fixtureId, {
      ...state,
      minuteElapsed: event.minute ?? state.minuteElapsed,
    });
  }

  if (event.type === 'EVENT_REVERSAL') {
    invalidateFixture(event.fixtureId);
  }

  scheduleSim(event.type, null);
  anyMatchLive = true;
}

// ---------------------------------------------------------------------------
// Periodic timer
// ---------------------------------------------------------------------------

function startPeriodicTimer(): void {
  if (periodicTimer) clearInterval(periodicTimer);
  // Fast timer while live (60s), slow otherwise (15m)
  const delay = anyMatchLive ? 60_000 : 900_000;
  periodicTimer = setInterval(() => {
    scheduleSim('BASELINE', null);
    // Re-schedule with correct cadence
    startPeriodicTimer();
  }, delay);
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export function startFairPriceService(): void {
  bus.on('matchEvent', onMatchEvent);
  bus.on('ratingsFitted', () => {
    invalidateAll();
    scheduleSim('BASELINE', null);
  });
  bus.on('newsAdjustmentChanged', () => {
    scheduleSim('NEWS', null);
  });
  startPeriodicTimer();
  // Trigger initial run
  scheduleSim('BASELINE', null);
  console.log('[fairPriceService] started');
}

export function stopFairPriceService(): void {
  bus.off('matchEvent', onMatchEvent);
  if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = null; }
  if (periodicTimer) { clearInterval(periodicTimer); periodicTimer = null; }
}

export function getLastSimRunId(): number | null {
  return lastSimRunId;
}

/** Expose for integration: update live state from the poller. */
export function updateLiveState(
  internalFixtureId: number,
  state: LiveState,
): void {
  liveMatchStates.set(internalFixtureId, state);
  invalidateFixture(internalFixtureId);
}

/** Read-only snapshot of all currently-tracked in-play states (keyed by internal fixture id). */
export function getLiveMatchStates(): ReadonlyMap<number, LiveState> {
  return liveMatchStates;
}

export type { LiveState };
