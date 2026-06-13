/**
 * GET /signals — serve active ManualSignals computed dynamically from latest sim + live books.
 *
 * The signals table is the audit log; fresh signals are computed on-the-fly so
 * grading reflects the current signal age (trigger-age downgrades).
 */

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { getActiveMarkets, getAllTeams } from '../../db/repo/teamsRepo.js';
import { getLatestFairPrices } from '../../db/repo/simsRepo.js';
import { getLastSimRunId } from '../../engine/fairPriceService.js';
import { computeRawSignals } from '../../engine/signalEngine.js';
import { buildManualSignal, reGradeSignalAtAge } from '../../engine/manualDecisionEngine.js';
import type { MarketContext } from '../../engine/signalEngine.js';

interface SignalsQuery {
  includeExpired?: string;
  grade?: string;
}

export async function signalsRoutes(app: FastifyInstance): Promise<void> {
  app.get('/signals', {
    schema: {
      tags: ['signals'],
      summary: 'Active manual trading signals graded A–D with checklists and exit guidance',
      description: [
        'Signals are computed dynamically from the latest MC sim run + live order books.',
        'The `signals` table is the audit log; this endpoint always reflects current signal age.',
        '',
        '**Every signal carries:** *Signal is decision support only. It is not financial advice.',
        'It does not execute trades. Verify orderbook, news, VAR status, and match state manually before trading.*',
      ].join('\n'),
      querystring: {
        type: 'object',
        properties: {
          includeExpired: { type: 'string', description: 'Set to "true" to include expired signals' },
          grade: { type: 'string', description: 'Comma-separated grade filter, e.g. "A,B"' },
        },
      },
      response: {
        200: {
          type: 'object',
          properties: {
            signals: { type: 'array', items: { $ref: 'ManualSignal#' } },
            meta: {
              type: 'object',
              properties: {
                simRunId:    { type: 'integer', nullable: true },
                count:       { type: 'integer' },
                generatedAt: { type: 'string', format: 'date-time' },
                message:     { type: 'string' },
              },
            },
          },
        },
      },
    },
  }, async (req: FastifyRequest<{ Querystring: SignalsQuery }>) => {
    const includeExpired = req.query.includeExpired === 'true';
    const gradeFilter = req.query.grade
      ? new Set(req.query.grade.split(',').map((g) => g.trim().toUpperCase()))
      : null;

    const simRunId = getLastSimRunId();
    if (simRunId === null) {
      return { signals: [], meta: { simRunId: null, message: 'No sim run available yet.' } };
    }

    const [markets, fairPrices, teams] = await Promise.all([
      getActiveMarkets(),
      getLatestFairPrices(),
      getAllTeams(),
    ]);

    const teamNameById = new Map(teams.map((t) => [t.id, t.canonical_name]));
    const fairByTeamType = new Map(
      fairPrices.map((fp) => [`${fp.team_id}:${fp.market_type}`, fp]),
    );

    const marketContexts: MarketContext[] = markets
      .map((m) => {
        const fp = fairByTeamType.get(`${m.team_id}:${m.market_type}`);
        if (!fp || !m.yes_token_id) return null;
        return {
          teamId: m.team_id,
          teamName: teamNameById.get(m.team_id) ?? `team:${m.team_id}`,
          marketType: m.market_type,
          yesTokenId: m.yes_token_id,
          noTokenId: m.no_token_id ?? null,
          tickSize: m.tick_size ?? 0.01,
          fair: fp.fair,
          mcStderr: fp.mc_stderr,
          simRunId,
        } satisfies MarketContext;
      })
      .filter((x): x is MarketContext => x !== null);

    const now = Date.now();
    const rawSignals = computeRawSignals(marketContexts, {
      type: 'BASELINE',
      description: 'Periodic baseline re-evaluation',
      feedLagMs: null,
    });

    const signals = rawSignals
      .map((raw) => {
        const signal = buildManualSignal(raw);
        return reGradeSignalAtAge(signal, now);
      })
      .filter((s) => {
        if (!includeExpired && s.isExpired) return false;
        if (gradeFilter && !gradeFilter.has(s.grade)) return false;
        return true;
      });

    return {
      signals,
      meta: { simRunId, count: signals.length, generatedAt: new Date().toISOString() },
    };
  });
}
