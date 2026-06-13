/**
 * GET /fair-prices — latest sim run: all teams, WINNER+ADVANCE fair ± stderr, market mid, gap.
 */

import type { FastifyInstance } from 'fastify';
import { getLatestFairPrices, getLatestSimRun } from '../../db/repo/simsRepo.js';
import { getAllTeams, getActiveMarkets } from '../../db/repo/teamsRepo.js';
import { getBook } from '../../ingest/polymarket/bookStore.js';

export async function fairPricesRoutes(app: FastifyInstance): Promise<void> {
  app.get('/fair-prices', {
    schema: {
      tags: ['fair-prices'],
      summary: 'Latest MC fair prices for all 48 teams — WINNER and ADVANCE markets',
      response: {
        200: {
          type: 'object',
          properties: {
            simRun: {
              nullable: true,
              type: 'object',
              properties: {
                id:              { type: 'integer' },
                runAt:           { type: 'string', format: 'date-time' },
                triggerType:     { type: 'string' },
                nSims:           { type: 'integer' },
                durationMs:      { type: 'integer' },
                ratingsVersion:  { type: 'string' },
              },
            },
            fairPrices: {
              type: 'array',
              items: { $ref: 'FairPrice#' },
            },
            generatedAt: { type: 'string', format: 'date-time' },
            message:     { type: 'string' },
          },
        },
      },
    },
  }, async () => {
    const [simRun, fairPrices, teams, markets] = await Promise.all([
      getLatestSimRun(),
      getLatestFairPrices(),
      getAllTeams(),
      getActiveMarkets(),
    ]);

    if (!simRun) {
      return { simRun: null, fairPrices: [], message: 'No simulation run available.' };
    }

    const teamById = new Map(teams.map((t) => [t.id, t]));

    // Build market book lookup: teamId:marketType → mid price
    const midByTeamType = new Map<string, number | null>();
    for (const m of markets) {
      if (!m.yes_token_id) continue;
      const book = getBook(m.yes_token_id);
      const mid = book?.bestBid != null && book.bestAsk != null
        ? (book.bestBid + book.bestAsk) / 2
        : null;
      midByTeamType.set(`${m.team_id}:${m.market_type}`, mid);
    }

    const rows = fairPrices.map((fp) => {
      const team = teamById.get(fp.team_id);
      const mid = midByTeamType.get(`${fp.team_id}:${fp.market_type}`) ?? null;
      const gap = mid !== null ? fp.fair - mid : null;
      return {
        teamId: fp.team_id,
        teamName: team?.canonical_name ?? `team:${fp.team_id}`,
        groupCode: team?.group_code ?? null,
        marketType: fp.market_type,
        fair: fp.fair,
        mcStderr: fp.mc_stderr,
        marketMid: mid,
        gap,
        fairLow: fp.fair - fp.mc_stderr,
        fairHigh: fp.fair + fp.mc_stderr,
      };
    });

    return {
      simRun: {
        id: simRun.id,
        runAt: simRun.run_at,
        triggerType: simRun.trigger_type,
        nSims: simRun.n_sims,
        durationMs: simRun.duration_ms,
        ratingsVersion: simRun.ratings_version,
      },
      fairPrices: rows,
      generatedAt: new Date().toISOString(),
    };
  });
}
