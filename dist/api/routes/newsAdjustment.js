"use strict";
/**
 * POST /news-adjustment — the ONLY mutating endpoint.
 *
 * Adds a manual team-specific goals_delta adjustment.
 * Hard cap: |goalsDelta| ≤ 0.5. Every submission is fully audit-logged.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.newsAdjustmentRoutes = newsAdjustmentRoutes;
const zod_1 = require("zod");
const teamsRepo_js_1 = require("../../db/repo/teamsRepo.js");
const signalsRepo_js_1 = require("../../db/repo/signalsRepo.js");
const eventBus_js_1 = require("../../bus/eventBus.js");
const bodySchema = zod_1.z.object({
    team: zod_1.z.string().min(1),
    description: zod_1.z.string().min(1),
    goalsDelta: zod_1.z.number().min(-0.5).max(0.5),
    expiresAt: zod_1.z.string().datetime().nullable().optional(),
});
async function newsAdjustmentRoutes(app) {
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
                        id: { type: 'integer' },
                        teamId: { type: 'integer' },
                        teamName: { type: 'string' },
                        description: { type: 'string' },
                        goalsDelta: { type: 'number' },
                        expiresAt: { type: 'string', format: 'date-time', nullable: true },
                        createdAt: { type: 'string', format: 'date-time' },
                    },
                },
                400: { $ref: '#/components/schemas/Error' },
                404: { $ref: '#/components/schemas/Error' },
            },
        },
    }, async (req, reply) => {
        const parsed = bodySchema.safeParse(req.body);
        if (!parsed.success) {
            return reply.status(400).send({ error: 'Invalid request', details: parsed.error.flatten() });
        }
        const { team: teamName, description, goalsDelta, expiresAt } = parsed.data;
        const team = await (0, teamsRepo_js_1.getTeamByCanonical)(teamName);
        if (!team) {
            return reply.status(404).send({ error: `Team not found: ${teamName}` });
        }
        const expiresAtDate = expiresAt ? new Date(expiresAt) : null;
        const id = await (0, signalsRepo_js_1.saveNewsAdjustment)(team.id, description, goalsDelta, expiresAtDate);
        // Trigger a recalculation
        eventBus_js_1.bus.emit('newsAdjustmentChanged', { teamId: team.id });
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
