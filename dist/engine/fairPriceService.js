"use strict";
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
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.startFairPriceService = startFairPriceService;
exports.stopFairPriceService = stopFairPriceService;
exports.getLastSimRunId = getLastSimRunId;
exports.updateLiveState = updateLiveState;
exports.getLiveMatchStates = getLiveMatchStates;
const crypto_1 = __importDefault(require("crypto"));
const eventBus_js_1 = require("../bus/eventBus.js");
const config_js_1 = require("../config.js");
const connection_js_1 = require("../db/connection.js");
const fixturesRepo_js_1 = require("../db/repo/fixturesRepo.js");
const teamsRepo_js_1 = require("../db/repo/teamsRepo.js");
const simsRepo_js_1 = require("../db/repo/simsRepo.js");
const ledger_js_1 = require("../calibration/ledger.js");
const monteCarlo_js_1 = require("../model/tournament/monteCarlo.js");
const simCache_js_1 = require("../model/tournament/simCache.js");
const ratingsStore_js_1 = require("../model/ratings/ratingsStore.js");
// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
let lastSimRunId = null;
let debounceTimer = null;
let periodicTimer = null;
let anyMatchLive = false;
let lastTriggerType = 'BASELINE';
let lastTriggerEventId = null;
const liveMatchStates = new Map(); // keyed by internal fixture id
async function loadActiveNewsAdjustments() {
    const pool = (0, connection_js_1.getPool)();
    const [rows] = await pool.query(`SELECT na.team_id, na.goals_delta
     FROM news_adjustments na
     INNER JOIN teams t ON t.id = na.team_id
     WHERE na.expires_at > NOW()
     ORDER BY na.created_at DESC`);
    return rows.map((r) => ({
        teamId: r.team_id,
        goalsDelta: Number(r.goals_delta),
    }));
}
// ---------------------------------------------------------------------------
// Build McInput from DB state
// ---------------------------------------------------------------------------
async function buildMcInput(seed) {
    const allTeams = await (0, teamsRepo_js_1.getAllTeams)();
    if (allTeams.length === 0)
        return null;
    const allFixtures = await (0, fixturesRepo_js_1.getAllActiveFixtures)();
    const newsAdjs = await loadActiveNewsAdjustments();
    const rho = (0, ratingsStore_js_1.getRho)();
    const { mu } = (0, ratingsStore_js_1.getGlobalParams)();
    // Build group → teams map
    const groups = new Map();
    for (const team of allTeams) {
        if (!team.group_code)
            continue;
        const gc = team.group_code;
        const { lambdaH } = (0, ratingsStore_js_1.getLambda)(team.id, team.id); // dummy — just get attack/defence
        const ratings = (0, ratingsStore_js_1.getGlobalParams)(); // we need per-team ratings
        const entry = {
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
    const { getAllRatings } = await Promise.resolve().then(() => __importStar(require('../model/ratings/ratingsStore.js')));
    const ratingsList = getAllRatings();
    const ratingsMap = new Map(ratingsList.map((r) => [r.teamId, r]));
    for (const teams of groups.values()) {
        for (const t of teams) {
            const r = ratingsMap.get(t.teamId);
            if (r) {
                t.attack = r.attack;
                t.defence = r.defence;
            }
        }
    }
    // Build fixtures list
    const simFixtures = [];
    for (const fix of allFixtures) {
        if (!fix.group_code || !fix.home_team_id || !fix.away_team_id)
            continue;
        const isFinished = ['FT', 'AET', 'PEN'].includes(fix.status ?? '');
        const liveStateRaw = liveMatchStates.get(fix.id);
        const { lambdaH, lambdaA } = (0, ratingsStore_js_1.getLambda)(fix.home_team_id, fix.away_team_id, true);
        const homeNewsAdj = newsAdjs.find((a) => a.teamId === fix.home_team_id);
        const awayNewsAdj = newsAdjs.find((a) => a.teamId === fix.away_team_id);
        const fixtureNewsAdjs = [
            ...(homeNewsAdj ? [homeNewsAdj] : []),
            ...(awayNewsAdj ? [awayNewsAdj] : []),
        ];
        let liveState = null;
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
            groupCode: fix.group_code,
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
        ratingsVersion: (0, ratingsStore_js_1.getCurrentVersion)(),
        fixtures: simFixtures.map((f) => ({
            id: f.fixtureId,
            lH: f.lambdaH.toFixed(4),
            lA: f.lambdaA.toFixed(4),
        })),
        newsAdjs: newsAdjs.map((a) => `${a.teamId}:${a.goalsDelta.toFixed(3)}`).sort(),
    });
    const inputsHash = crypto_1.default.createHash('sha256').update(hashInput).digest('hex').slice(0, 16);
    return { seed, nSims: config_js_1.config.N_SIMS, groups, fixtures: simFixtures, rho, mu };
}
// ---------------------------------------------------------------------------
// Run one sim cycle
// ---------------------------------------------------------------------------
async function runSimCycle(triggerType, triggerEventId) {
    const seed = Math.floor(Math.random() * 2 ** 32);
    const mcInput = await buildMcInput(seed);
    if (!mcInput) {
        console.warn('[fairPriceService] no teams/fixtures loaded — skipping sim');
        return;
    }
    const output = (0, monteCarlo_js_1.runMonteCarlo)(mcInput);
    const invariants = (0, monteCarlo_js_1.checkInvariants)(output);
    if (!invariants.passed) {
        console.error('[fairPriceService] SIM_INVARIANT_FAILED:', invariants.violations);
        return; // Do not persist invalid results
    }
    const fairPrices = [];
    for (const [teamId, fair] of output.winnerProb) {
        fairPrices.push({ teamId, marketType: 'WINNER', fair, mcStderr: output.mcStderr.get(teamId) ?? 0 });
    }
    for (const [teamId, fair] of output.advanceProb) {
        const stderr = Math.sqrt(fair * (1 - fair) / output.nSims);
        fairPrices.push({ teamId, marketType: 'ADVANCE', fair, mcStderr: stderr });
    }
    const hashInput = JSON.stringify({ seed, nSims: mcInput.nSims, ratingsVersion: (0, ratingsStore_js_1.getCurrentVersion)() });
    const inputsHash = crypto_1.default.createHash('sha256').update(hashInput).digest('hex').slice(0, 16);
    try {
        const simRunId = await (0, simsRepo_js_1.saveSimRun)(triggerType, triggerEventId, output.nSims, String(seed), Math.round(output.durationMs), (0, ratingsStore_js_1.getCurrentVersion)(), inputsHash, fairPrices);
        lastSimRunId = simRunId;
        // Append to calibration ledger
        await (0, ledger_js_1.appendLedgerRows)(simRunId, output);
        console.log(`[fairPriceService] sim complete — trigger=${triggerType} sims=${output.nSims} ` +
            `duration=${Math.round(output.durationMs)}ms invariants=${invariants.passed ? 'OK' : 'FAIL'}`);
    }
    catch (err) {
        console.error('[fairPriceService] failed to persist sim results:', err.message);
    }
}
// ---------------------------------------------------------------------------
// Debounced trigger
// ---------------------------------------------------------------------------
function scheduleSim(triggerType, triggerEventId) {
    lastTriggerType = triggerType;
    lastTriggerEventId = triggerEventId;
    if (debounceTimer)
        clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
        debounceTimer = null;
        void runSimCycle(lastTriggerType, lastTriggerEventId);
    }, config_js_1.config.SIM_DEBOUNCE_MS);
}
// ---------------------------------------------------------------------------
// Event bus subscriptions
// ---------------------------------------------------------------------------
function onMatchEvent(event) {
    if (!['GOAL', 'RED_CARD', 'EVENT_REVERSAL', 'STATUS_CHANGE'].includes(event.type))
        return;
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
        (0, simCache_js_1.invalidateFixture)(event.fixtureId);
    }
    scheduleSim(event.type, null);
    anyMatchLive = true;
}
// ---------------------------------------------------------------------------
// Periodic timer
// ---------------------------------------------------------------------------
function startPeriodicTimer() {
    if (periodicTimer)
        clearInterval(periodicTimer);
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
function startFairPriceService() {
    eventBus_js_1.bus.on('matchEvent', onMatchEvent);
    eventBus_js_1.bus.on('ratingsFitted', () => {
        (0, simCache_js_1.invalidateAll)();
        scheduleSim('BASELINE', null);
    });
    eventBus_js_1.bus.on('newsAdjustmentChanged', () => {
        scheduleSim('NEWS', null);
    });
    startPeriodicTimer();
    // Trigger initial run
    scheduleSim('BASELINE', null);
    console.log('[fairPriceService] started');
}
function stopFairPriceService() {
    eventBus_js_1.bus.off('matchEvent', onMatchEvent);
    if (debounceTimer) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
    }
    if (periodicTimer) {
        clearInterval(periodicTimer);
        periodicTimer = null;
    }
}
function getLastSimRunId() {
    return lastSimRunId;
}
/** Expose for integration: update live state from the poller. */
function updateLiveState(internalFixtureId, state) {
    liveMatchStates.set(internalFixtureId, state);
    (0, simCache_js_1.invalidateFixture)(internalFixtureId);
}
/** Read-only snapshot of all currently-tracked in-play states (keyed by internal fixture id). */
function getLiveMatchStates() {
    return liveMatchStates;
}
