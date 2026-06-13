import type { FastifyInstance } from 'fastify';

// Mutable health state — updated by ingest workers and sim engine at runtime
export const healthState = {
  wsConnected: false,
  lastPolymarketBookMs: null as number | null,    // age of last book update in ms
  lastFootballPollMs: null as number | null,      // age of last football poll in ms
  lastSimRunMs: null as number | null,             // age of last sim run in ms
  modelAlarm: false,
  bookDesyncs: 0,
  startedAt: new Date().toISOString(),
};

export async function healthRoutes(app: FastifyInstance): Promise<void> {
  app.get('/health', {
    schema: {
      tags: ['infra'],
      summary: 'Service health — WS state, poll ages, sim age, model alarm',
      response: {
        200: {
          type: 'object',
          properties: {
            status:                   { type: 'string' },
            startedAt:                { type: 'string', format: 'date-time' },
            wsConnected:              { type: 'boolean' },
            lastPolymarketBookAgeMs:  { type: 'integer', nullable: true },
            lastFootballPollAgeMs:    { type: 'integer', nullable: true },
            lastSimRunAgeMs:          { type: 'integer', nullable: true },
            modelAlarm:               { type: 'boolean' },
            bookDesyncs:              { type: 'integer' },
          },
        },
      },
    },
  }, async (_req, reply) => {
    const now = Date.now();

    return reply.send({
      status: 'ok',
      startedAt: healthState.startedAt,
      wsConnected: healthState.wsConnected,
      lastPolymarketBookAgeMs: healthState.lastPolymarketBookMs !== null
        ? now - healthState.lastPolymarketBookMs
        : null,
      lastFootballPollAgeMs: healthState.lastFootballPollMs !== null
        ? now - healthState.lastFootballPollMs
        : null,
      lastSimRunAgeMs: healthState.lastSimRunMs !== null
        ? now - healthState.lastSimRunMs
        : null,
      modelAlarm: healthState.modelAlarm,
      bookDesyncs: healthState.bookDesyncs,
    });
  });
}
