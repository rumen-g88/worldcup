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

import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { SocketStream } from '@fastify/websocket';
import type { WebSocket } from 'ws';
import { bus } from '../../bus/eventBus.js';
import type { MatchEvent } from '../../bus/eventBus.js';
import { getLiveFixtures } from '../../db/repo/fixturesRepo.js';
import { getAllTeams } from '../../db/repo/teamsRepo.js';
import { getLatestFairPrices } from '../../db/repo/simsRepo.js';
import { getLiveMatchStates } from '../../engine/fairPriceService.js';

// ---------------------------------------------------------------------------
// Shared types
// ---------------------------------------------------------------------------

export interface LiveMatchDetail {
  fixtureId: number;
  apifootballFixtureId: number;
  groupCode: string | null;
  homeTeamId: number;
  homeTeamName: string;
  awayTeamId: number;
  awayTeamName: string;
  homeGoals: number;
  awayGoals: number;
  minuteElapsed: number | null;
  status: string | null;
  kickoffUtc: string | null;
  homeRedCards: number;
  awayRedCards: number;
}

interface FairPriceEntry {
  teamId: number;
  teamName: string;
  marketType: string;
  fair: number;
  mcStderr: number;
}

// ---------------------------------------------------------------------------
// WS message shapes
// ---------------------------------------------------------------------------

type LiveWsMessage =
  | { type: 'CONNECTED';    ts: string; data: { liveMatches: LiveMatchDetail[]; fairPrices: FairPriceEntry[] } }
  | { type: 'MATCH_EVENT';  ts: string; data: MatchEventPayload }
  | { type: 'LIVE_SNAPSHOT'; ts: string; data: { matches: LiveMatchDetail[] } }
  | { type: 'FAIR_PRICES';  ts: string; data: { prices: FairPriceEntry[] } }
  | { type: 'PING';         ts: string };

interface MatchEventPayload {
  fixtureId: number;
  eventType: string;
  minute: number | null;
  teamName: string | null;
  homeTeamName: string | null;
  awayTeamName: string | null;
  homeGoals: number | null;
  awayGoals: number | null;
  status: string | null;
  feedLagMs: number | null;
}

// ---------------------------------------------------------------------------
// Connected-client registry
// ---------------------------------------------------------------------------

const clients = new Set<WebSocket>();

function broadcast(msg: LiveWsMessage): void {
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

async function buildLiveMatches(): Promise<LiveMatchDetail[]> {
  const [fixtures, teams] = await Promise.all([getLiveFixtures(), getAllTeams()]);
  const teamNameById = new Map(teams.map((t) => [t.id, t.canonical_name]));
  const liveStates = getLiveMatchStates();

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

async function buildFairPrices(teams: Map<number, string>): Promise<FairPriceEntry[]> {
  const fps = await getLatestFairPrices();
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
let pingInterval: ReturnType<typeof setInterval> | null = null;
let snapshotInterval: ReturnType<typeof setInterval> | null = null;

function ensureBusSubscriptions(): void {
  if (busSubscribed) return;
  busSubscribed = true;

  // Match events → enriched broadcast
  const teamCache = new Map<number, string>();
  getAllTeams().then((teams) => teams.forEach((t) => teamCache.set(t.id, t.canonical_name)));

  bus.on('matchEvent', async (event: MatchEvent) => {
    if (clients.size === 0) return;

    // Lazy-reload team cache
    if (teamCache.size === 0) {
      const teams = await getAllTeams();
      teams.forEach((t) => teamCache.set(t.id, t.canonical_name));
    }

    // Enrich with fixture info from the live state store
    const liveStates = getLiveMatchStates();
    const state = liveStates.get(event.fixtureId);

    // Try to look up team names via the DB fixture (home/away IDs are in liveMatchStates context)
    const payload: MatchEventPayload = {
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
  bus.on('ratingsFitted', async () => {
    if (clients.size === 0) return;
    try {
      const allTeams = await getAllTeams();
      const teamNameById = new Map(allTeams.map((t) => [t.id, t.canonical_name]));
      const prices = await buildFairPrices(teamNameById);
      broadcast({ type: 'FAIR_PRICES', ts: new Date().toISOString(), data: { prices } });
    } catch {
      // non-fatal
    }
  });

  // Ping every 25 s
  pingInterval = setInterval(() => {
    if (clients.size === 0) return;
    broadcast({ type: 'PING', ts: new Date().toISOString() });
  }, 25_000);

  // Live snapshot every 30 s
  snapshotInterval = setInterval(async () => {
    if (clients.size === 0) return;
    try {
      const matches = await buildLiveMatches();
      broadcast({ type: 'LIVE_SNAPSHOT', ts: new Date().toISOString(), data: { matches } });
    } catch {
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
    fixtureId:             { type: 'integer' },
    apifootballFixtureId:  { type: 'integer' },
    groupCode:             { type: 'string', nullable: true },
    homeTeamId:            { type: 'integer' },
    homeTeamName:          { type: 'string' },
    awayTeamId:            { type: 'integer' },
    awayTeamName:          { type: 'string' },
    homeGoals:             { type: 'integer' },
    awayGoals:             { type: 'integer' },
    minuteElapsed:         { type: 'integer', nullable: true },
    status:                { type: 'string', nullable: true },
    kickoffUtc:            { type: 'string', format: 'date-time', nullable: true },
    homeRedCards:          { type: 'integer' },
    awayRedCards:          { type: 'integer' },
  },
} as const;

export async function liveMatchesRoutes(app: FastifyInstance): Promise<void> {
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
            count:   { type: 'integer' },
            ts:      { type: 'string', format: 'date-time' },
          },
        },
      },
    },
  }, async (_req: FastifyRequest, reply: FastifyReply) => {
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
  }, async (connection: SocketStream, _req: FastifyRequest) => {
    const socket = connection.socket;
    clients.add(socket);

    // Send initial snapshot
    try {
      const [matches, allTeams] = await Promise.all([buildLiveMatches(), getAllTeams()]);
      const teamNameById = new Map(allTeams.map((t) => [t.id, t.canonical_name]));
      const fairPrices = await buildFairPrices(teamNameById);
      const msg: LiveWsMessage = {
        type: 'CONNECTED',
        ts: new Date().toISOString(),
        data: { liveMatches: matches, fairPrices },
      };
      socket.send(JSON.stringify(msg));
    } catch {
      // send partial greeting rather than nothing
      socket.send(JSON.stringify({ type: 'CONNECTED', ts: new Date().toISOString(), data: { liveMatches: [], fairPrices: [] } }));
    }

    socket.on('error', () => clients.delete(socket));
    socket.on('close', () => clients.delete(socket));
  });
}
