"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.healthState = void 0;
exports.healthRoutes = healthRoutes;
// Mutable health state — updated by ingest workers and sim engine at runtime
exports.healthState = {
    wsConnected: false,
    lastPolymarketBookMs: null, // age of last book update in ms
    lastFootballPollMs: null, // age of last football poll in ms
    lastSimRunMs: null, // age of last sim run in ms
    modelAlarm: false,
    bookDesyncs: 0,
    startedAt: new Date().toISOString(),
};
async function healthRoutes(app) {
    app.get('/health', {
        schema: {
            tags: ['infra'],
            summary: 'Service health — WS state, poll ages, sim age, model alarm',
            response: {
                200: {
                    type: 'object',
                    properties: {
                        status: { type: 'string' },
                        startedAt: { type: 'string', format: 'date-time' },
                        wsConnected: { type: 'boolean' },
                        lastPolymarketBookAgeMs: { type: 'integer', nullable: true },
                        lastFootballPollAgeMs: { type: 'integer', nullable: true },
                        lastSimRunAgeMs: { type: 'integer', nullable: true },
                        modelAlarm: { type: 'boolean' },
                        bookDesyncs: { type: 'integer' },
                    },
                },
            },
        },
    }, async (_req, reply) => {
        const now = Date.now();
        return reply.send({
            status: 'ok',
            startedAt: exports.healthState.startedAt,
            wsConnected: exports.healthState.wsConnected,
            lastPolymarketBookAgeMs: exports.healthState.lastPolymarketBookMs !== null
                ? now - exports.healthState.lastPolymarketBookMs
                : null,
            lastFootballPollAgeMs: exports.healthState.lastFootballPollMs !== null
                ? now - exports.healthState.lastFootballPollMs
                : null,
            lastSimRunAgeMs: exports.healthState.lastSimRunMs !== null
                ? now - exports.healthState.lastSimRunMs
                : null,
            modelAlarm: exports.healthState.modelAlarm,
            bookDesyncs: exports.healthState.bookDesyncs,
        });
    });
}
