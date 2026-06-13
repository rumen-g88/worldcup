/**
 * GET /sim-runs/:id — full inputs hash, trigger, outputs (reproducibility).
 */

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { getSimRunById, getFairPricesByRunId } from '../../db/repo/simsRepo.js';
import { getAllTeams } from '../../db/repo/teamsRepo.js';

interface SimRunsParams {
  id: string;
}

export async function simRunsRoutes(app: FastifyInstance): Promise<void> {
  app.get('/sim-runs/:id', {
    schema: {
      tags: ['infra'],
      summary: 'Full inputs hash, trigger type, and fair-price outputs for a sim run',
      params: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'string', description: 'Sim run ID (integer)' },
        },
      },
      response: {
        200: {
          type: 'object',
          properties: {
            id:             { type: 'integer' },
            runAt:          { type: 'string', format: 'date-time' },
            triggerType:    { type: 'string' },
            triggerEventId: { type: 'integer', nullable: true },
            nSims:          { type: 'integer' },
            seed:           { type: 'string' },
            durationMs:     { type: 'integer' },
            ratingsVersion: { type: 'string' },
            inputsHash:     { type: 'string' },
            fairPrices:     { type: 'array', items: { $ref: 'FairPrice#' } },
          },
        },
        404: { $ref: 'ApiError#' },
        400: { $ref: 'ApiError#' },
      },
    },
  }, async (req: FastifyRequest<{ Params: SimRunsParams }>, reply) => {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) return reply.status(400).send({ error: 'Invalid sim run id' });

    const [simRun, fairPrices, teams] = await Promise.all([
      getSimRunById(id),
      getFairPricesByRunId(id),
      getAllTeams(),
    ]);

    if (!simRun) return reply.status(404).send({ error: `Sim run ${id} not found` });

    const teamById = new Map(teams.map((t) => [t.id, t]));
    const prices = fairPrices.map((fp) => ({
      teamId: fp.team_id,
      teamName: teamById.get(fp.team_id)?.canonical_name ?? `team:${fp.team_id}`,
      marketType: fp.market_type,
      fair: fp.fair,
      mcStderr: fp.mc_stderr,
    }));

    return {
      id: simRun.id,
      runAt: simRun.run_at,
      triggerType: simRun.trigger_type,
      triggerEventId: simRun.trigger_event_id,
      nSims: simRun.n_sims,
      seed: simRun.seed,
      durationMs: simRun.duration_ms,
      ratingsVersion: simRun.ratings_version,
      inputsHash: simRun.inputs_hash,
      fairPrices: prices,
    };
  });
}
