"use strict";
/**
 * Live match WebSocket + REST endpoint.
 *
 * REST:  GET /live           → snapshot of all in-play fixtures with state
 * WS:    GET /ws/live        → real-time stream of match events and state updates
 *
 * WebSocket message protocol (server → client):
 *
 *   CONNECTED      Sent immediately on connection. Contains current live snapshot + fair prices.
 *   MATCH_EVENT    Goal / red card / reversal / status change from the poller event-diff.
 *   LIVE_SNAPSHOT  Periodic re-broadcast of all live fixture states (every 30 s).
 *   FAIR_PRICES    Emitted when ratings are re-fitted and new MC prices are available.
 *   PING           Heartbeat every 25 s so the client can detect stale connections.
 *
 * Client → server:
 *   PONG  (optional) — the server ignores all incoming messages; just closes silently on error.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.liveMatchesRoutes = liveMatchesRoutes;
const eventBus_js_1 = require("../../bus/eventBus.js");
const fixturesRepo_js_1 = require("../../db/repo/fixturesRepo.js");
const teamsRepo_js_1 = require("../../db/repo/teamsRepo.js");
const simsRepo_js_1 = require("../../db/repo/simsRepo.js");
const fairPriceService_js_1 = require("../../engine/fairPriceService.js");
// ---------------------------------------------------------------------------
// Connected-client registry
// ---------------------------------------------------------------------------
const clients = new Set();
function broadcast(msg) {
    const payload = JSON.stringify(msg);
    for (const client of clients) {
        if (client.readyState === 1 /* OPEN */) {
            client.send(payload);
        }
    }
}
// ---------------------------------------------------------------------------
// Data helpers
// ---------------------------------------------------------------------------
async function buildLiveMatches() {
    const [fixtures, teams] = await Promise.all([(0, fixturesRepo_js_1.getLiveFixtures)(), (0, teamsRepo_js_1.getAllTeams)()]);
    const teamNameById = new Map(teams.map((t) => [t.id, t.canonical_name]));
    const liveStates = (0, fairPriceService_js_1.getLiveMatchStates)();
    return fixtures.map((f) => {
        const state = f.id ? liveStates.get(f.id) : undefined;
        return {
            fixtureId: f.id,
            apifootballFixtureId: f.apifootball_fixture_id,
            groupCode: f.group_code,
            homeTeamId: f.home_team_id ?? 0,
            homeTeamName: teamNameById.get(f.home_team_id ?? 0) ?? `team:${f.home_team_id}`,
            awayTeamId: f.away_team_id ?? 0,
            awayTeamName: teamNameById.get(f.away_team_id ?? 0) ?? `team:${f.away_team_id}`,
            homeGoals: state?.homeGoals ?? f.home_goals,
            awayGoals: state?.awayGoals ?? f.away_goals,
            minuteElapsed: state?.minuteElapsed ?? null,
            status: state?.statusShort ?? f.status,
            kickoffUtc: f.kickoff_utc ? new Date(f.kickoff_utc).toISOString() : null,
            homeRedCards: state?.homeRedCards ?? 0,
            awayRedCards: state?.awayRedCards ?? 0,
        };
    });
}
async function buildFairPrices(teams) {
    const fps = await (0, simsRepo_js_1.getLatestFairPrices)();
    return fps.map((fp) => ({
        teamId: fp.team_id,
        teamName: teams.get(fp.team_id) ?? `team:${fp.team_id}`,
        marketType: fp.market_type,
        fair: fp.fair,
        mcStderr: fp.mc_stderr,
    }));
}
// ---------------------------------------------------------------------------
// Global bus subscriptions (set up once when the module is first imported)
// ---------------------------------------------------------------------------
let busSubscribed = false;
let pingInterval = null;
let snapshotInterval = null;
function ensureBusSubscriptions() {
    if (busSubscribed)
        return;
    busSubscribed = true;
    // Match events → enriched broadcast
    const teamCache = new Map();
    (0, teamsRepo_js_1.getAllTeams)().then((teams) => teams.forEach((t) => teamCache.set(t.id, t.canonical_name)));
    eventBus_js_1.bus.on('matchEvent', async (event) => {
        if (clients.size === 0)
            return;
        // Lazy-reload team cache
        if (teamCache.size === 0) {
            const teams = await (0, teamsRepo_js_1.getAllTeams)();
            teams.forEach((t) => teamCache.set(t.id, t.canonical_name));
        }
        // Enrich with fixture info from the live state store
        const liveStates = (0, fairPriceService_js_1.getLiveMatchStates)();
        const state = liveStates.get(event.fixtureId);
        // Try to look up team names via the DB fixture (home/away IDs are in liveMatchStates context)
        const payload = {
            fixtureId: event.fixtureId,
            eventType: event.type,
            minute: event.minute,
            teamName: event.teamId ? (teamCache.get(event.teamId) ?? null) : null,
            homeTeamName: null,
            awayTeamName: null,
            homeGoals: state?.homeGoals ?? null,
            awayGoals: state?.awayGoals ?? null,
            status: state?.statusShort ?? null,
            feedLagMs: event.feedLagMs,
        };
        broadcast({ type: 'MATCH_EVENT', ts: new Date().toISOString(), data: payload });
    });
    // Ratings updated → push fresh fair prices
    eventBus_js_1.bus.on('ratingsFitted', async () => {
        if (clients.size === 0)
            return;
        try {
            const allTeams = await (0, teamsRepo_js_1.getAllTeams)();
            const teamNameById = new Map(allTeams.map((t) => [t.id, t.canonical_name]));
            const prices = await buildFairPrices(teamNameById);
            broadcast({ type: 'FAIR_PRICES', ts: new Date().toISOString(), data: { prices } });
        }
        catch {
            // non-fatal
        }
    });
    // Ping every 25 s
    pingInterval = setInterval(() => {
        if (clients.size === 0)
            return;
        broadcast({ type: 'PING', ts: new Date().toISOString() });
    }, 25_000);
    // Live snapshot every 30 s
    snapshotInterval = setInterval(async () => {
        if (clients.size === 0)
            return;
        try {
            const matches = await buildLiveMatches();
            broadcast({ type: 'LIVE_SNAPSHOT', ts: new Date().toISOString(), data: { matches } });
        }
        catch {
            // non-fatal
        }
    }, 30_000);
}
// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------
// Shared response schema for live match detail (reused in REST + OpenAPI)
const liveMatchSchema = {
    type: 'object',
    properties: {
        fixtureId: { type: 'integer' },
        apifootballFixtureId: { type: 'integer' },
        groupCode: { type: 'string', nullable: true },
        homeTeamId: { type: 'integer' },
        homeTeamName: { type: 'string' },
        awayTeamId: { type: 'integer' },
        awayTeamName: { type: 'string' },
        homeGoals: { type: 'integer' },
        awayGoals: { type: 'integer' },
        minuteElapsed: { type: 'integer', nullable: true },
        status: { type: 'string', nullable: true },
        kickoffUtc: { type: 'string', format: 'date-time', nullable: true },
        homeRedCards: { type: 'integer' },
        awayRedCards: { type: 'integer' },
    },
};
async function liveMatchesRoutes(app) {
    ensureBusSubscriptions();
    // ------------------------------------------------------------------
    // REST: GET /live
    // ------------------------------------------------------------------
    app.get('/live', {
        schema: {
            tags: ['live'],
            summary: 'Snapshot of all currently in-play fixtures',
            response: {
                200: {
                    type: 'object',
                    properties: {
                        matches: { type: 'array', items: liveMatchSchema },
                        count: { type: 'integer' },
                        ts: { type: 'string', format: 'date-time' },
                    },
                },
            },
        },
    }, async (_req, reply) => {
        const matches = await buildLiveMatches();
        return reply.send({ matches, count: matches.length, ts: new Date().toISOString() });
    });
    // ------------------------------------------------------------------
    // WebSocket: GET /ws/live
    // ------------------------------------------------------------------
    app.get('/ws/live', {
        websocket: true,
        schema: {
            tags: ['live'],
            summary: 'Real-time WebSocket stream of live match events and state',
            description: [
                'Connect with any WebSocket client. Messages are JSON objects.',
                '',
                '**Server → client message types:**',
                '- `CONNECTED` — sent immediately on connection with live snapshot + fair prices',
                '- `MATCH_EVENT` — goal / red-card / VAR-reversal / status-change',
                '- `LIVE_SNAPSHOT` — periodic full state refresh every 30 s',
                '- `FAIR_PRICES` — emitted after every MC simulation run',
                '- `PING` — heartbeat every 25 s',
            ].join('\n'),
        },
    }, async (connection, _req) => {
        const socket = connection.socket;
        clients.add(socket);
        // Send initial snapshot
        try {
            const [matches, allTeams] = await Promise.all([buildLiveMatches(), (0, teamsRepo_js_1.getAllTeams)()]);
            const teamNameById = new Map(allTeams.map((t) => [t.id, t.canonical_name]));
            const fairPrices = await buildFairPrices(teamNameById);
            const msg = {
                type: 'CONNECTED',
                ts: new Date().toISOString(),
                data: { liveMatches: matches, fairPrices },
            };
            socket.send(JSON.stringify(msg));
        }
        catch {
            // send partial greeting rather than nothing
            socket.send(JSON.stringify({ type: 'CONNECTED', ts: new Date().toISOString(), data: { liveMatches: [], fairPrices: [] } }));
        }
        socket.on('error', () => clients.delete(socket));
        socket.on('close', () => clients.delete(socket));
    });
}
