/**
 * POST /news-adjustment — the ONLY mutating endpoint.
 *
 * Adds a manual team-specific goals_delta adjustment.
 * Hard cap: |goalsDelta| ≤ 0.5. Every submission is fully audit-logged.
 */

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { getTeamByCanonical } from '../../db/repo/teamsRepo.js';
import { saveNewsAdjustment } from '../../db/repo/signalsRepo.js';
import { bus } from '../../bus/eventBus.js';

const bodySchema = z.object({
  team: z.string().min(1),
  description: z.string().min(1),
  goalsDelta: z.number().min(-0.5).max(0.5),
  expiresAt: z.string().datetime().nullable().optional(),
});

type NewsAdjBody = z.infer<typeof bodySchema>;

export async function newsAdjustmentRoutes(app: FastifyInstance): Promise<void> {
  app.post('/news-adjustment', {
    schema: {
      tags: ['admin'],
      summary: 'Submit a manual goals-delta news adjustment for a team (only mutating endpoint)',
      description: [
        'Adds a team-specific λ shift applied in Layers 2/3. Hard cap |goalsDelta| ≤ 0.5.',
        'Every submission is fully audit-logged and triggers a recalculation.',
      ].join('\n'),
      body: {
        type: 'object',
        required: ['team', 'description', 'goalsDelta'],
        properties: {
          team: { type: 'string' },
          description: { type: 'string' },
          goalsDelta: { type: 'number', minimum: -0.5, maximum: 0.5 },
          expiresAt: { type: 'string', nullable: true },
        },
      },
      response: {
        200: {
          type: 'object',
          properties: {
            id:          { type: 'integer' },
            teamId:      { type: 'integer' },
            teamName:    { type: 'string' },
            description: { type: 'string' },
            goalsDelta:  { type: 'number' },
            expiresAt:   { type: 'string', format: 'date-time', nullable: true },
            createdAt:   { type: 'string', format: 'date-time' },
          },
        },
        400: { $ref: 'ApiError#' },
        404: { $ref: 'ApiError#' },
      },
    },
  }, async (req: FastifyRequest<{ Body: NewsAdjBody }>, reply) => {
    const parsed = bodySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid request', details: parsed.error.flatten() });
    }

    const { team: teamName, description, goalsDelta, expiresAt } = parsed.data;
    const team = await getTeamByCanonical(teamName);
    if (!team) {
      return reply.status(404).send({ error: `Team not found: ${teamName}` });
    }

    const expiresAtDate = expiresAt ? new Date(expiresAt) : null;
    const id = await saveNewsAdjustment(team.id, description, goalsDelta, expiresAtDate);

    // Trigger a recalculation
    bus.emit('newsAdjustmentChanged', { teamId: team.id });

    return {
      id,
      teamId: team.id,
      teamName: team.canonical_name,
      description,
      goalsDelta,
      expiresAt: expiresAtDate?.toISOString() ?? null,
      createdAt: new Date().toISOString(),
    };
  });
}
