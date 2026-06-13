"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.buildServer = buildServer;
const fastify_1 = __importDefault(require("fastify"));
const websocket_1 = __importDefault(require("@fastify/websocket"));
const swagger_1 = __importDefault(require("@fastify/swagger"));
const swagger_ui_1 = __importDefault(require("@fastify/swagger-ui"));
const config_js_1 = require("../config.js");
const health_js_1 = require("./routes/health.js");
const signals_js_1 = require("./routes/signals.js");
const fairPrices_js_1 = require("./routes/fairPrices.js");
const team_js_1 = require("./routes/team.js");
const calibration_js_1 = require("./routes/calibration.js");
const simRuns_js_1 = require("./routes/simRuns.js");
const newsAdjustment_js_1 = require("./routes/newsAdjustment.js");
const liveMatches_js_1 = require("./routes/liveMatches.js");
async function buildServer() {
    const app = (0, fastify_1.default)({
        logger: {
            level: config_js_1.config.LOG_LEVEL,
            ...(process.env['NODE_ENV'] !== 'production' && {
                transport: { target: 'pino-pretty', options: { colorize: true } },
            }),
        },
    });
    // ---------------------------------------------------------------------------
    // OpenAPI / Swagger — must be registered before routes
    // ---------------------------------------------------------------------------
    await app.register(swagger_1.default, {
        openapi: {
            openapi: '3.0.3',
            info: {
                title: 'World Cup Signal Engine',
                description: [
                    'Real-time fair-price and trading signal API for Polymarket 2026 FIFA World Cup markets.',
                    '',
                    '**Hard constraints:** this API is read-only decision support.',
                    'It never executes trades, accesses wallets, or manages positions.',
                    'Every signal carries: *Signal is decision support only. It is not financial advice.*',
                ].join('\n'),
                version: '1.0.0',
            },
            servers: [
                { url: `http://localhost:${config_js_1.config.PORT}`, description: 'Local development' },
            ],
            tags: [
                { name: 'live', description: 'Real-time in-play match data (REST + WebSocket)' },
                { name: 'signals', description: 'Trading signals with grades, checklists, and exit guidance' },
                { name: 'fair-prices', description: 'Monte Carlo fair prices from the latest simulation run' },
                { name: 'calibration', description: 'Brier score, log-loss, and reliability calibration' },
                { name: 'teams', description: 'Per-team signals, fixture state, and prediction ledger' },
                { name: 'admin', description: 'Manual news adjustments' },
                { name: 'infra', description: 'Health checks and sim-run introspection' },
            ],
            components: {
                schemas: {
                    LiveMatchDetail: {
                        type: 'object',
                        description: 'Snapshot of a single in-play fixture',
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
                            status: { type: 'string', nullable: true, description: 'e.g. 2H, HT, FT' },
                            kickoffUtc: { type: 'string', format: 'date-time', nullable: true },
                            homeRedCards: { type: 'integer' },
                            awayRedCards: { type: 'integer' },
                        },
                    },
                    ManualSignal: {
                        type: 'object',
                        description: 'Graded manual trading signal with checklist and invalidation rules',
                        properties: {
                            team: { type: 'string' },
                            marketType: { type: 'string', enum: ['WINNER', 'ADVANCE'] },
                            rawSignal: { type: 'string', enum: ['BUY_YES', 'BUY_NO', 'SELL_HELD_YES', 'NO_TRADE'] },
                            grade: { type: 'string', enum: ['A', 'B', 'C', 'D'] },
                            fair: { type: 'number', description: 'Model fair price 0–1' },
                            vwapFill: { type: 'number', nullable: true },
                            netEdge: { type: 'number', nullable: true },
                            mcStderr: { type: 'number' },
                            confidence: { type: 'number' },
                            disagreementSource: { type: 'string', enum: ['STRUCTURE', 'IN_MATCH', 'RATINGS', 'MIXED', 'NONE'] },
                            suggestedManualAction: { type: 'string' },
                            signalSummary: { type: 'string' },
                            manualChecklist: { type: 'array', items: { type: 'string' } },
                            exitTarget: { type: 'number', nullable: true },
                            stopReviewLevel: { type: 'number', nullable: true },
                            invalidationRules: { type: 'array', items: { type: 'string' } },
                            triggerType: { type: 'string' },
                            bookAgeMs: { type: 'integer' },
                            feedLagMs: { type: 'integer', nullable: true },
                            createdAt: { type: 'string', format: 'date-time' },
                            expiresAt: { type: 'string', format: 'date-time', nullable: true },
                            signalAgeSeconds: { type: 'number' },
                            isExpired: { type: 'boolean' },
                            noTradeReasons: { type: 'array', items: { type: 'string' } },
                            warning: { type: 'string' },
                        },
                    },
                    FairPrice: {
                        type: 'object',
                        properties: {
                            teamId: { type: 'integer' },
                            teamName: { type: 'string' },
                            groupCode: { type: 'string', nullable: true },
                            marketType: { type: 'string', enum: ['WINNER', 'ADVANCE'] },
                            fair: { type: 'number' },
                            mcStderr: { type: 'number' },
                            marketMid: { type: 'number', nullable: true },
                            gap: { type: 'number', nullable: true },
                            fairLow: { type: 'number' },
                            fairHigh: { type: 'number' },
                        },
                    },
                    Error: {
                        type: 'object',
                        required: ['error'],
                        properties: {
                            error: { type: 'string' },
                        },
                    },
                },
            },
        },
    });
    await app.register(swagger_ui_1.default, {
        routePrefix: '/docs',
        uiConfig: { docExpansion: 'list', deepLinking: true },
        staticCSP: false,
        transformStaticCSP: (header) => header,
        transformSpecification: (s) => s,
        transformSpecificationClone: true,
    });
    // ---------------------------------------------------------------------------
    // WebSocket — must be registered before any WS routes
    // ---------------------------------------------------------------------------
    await app.register(websocket_1.default);
    // ---------------------------------------------------------------------------
    // Routes
    // ---------------------------------------------------------------------------
    await app.register(health_js_1.healthRoutes);
    await app.register(liveMatches_js_1.liveMatchesRoutes); // /live  +  /ws/live
    await app.register(signals_js_1.signalsRoutes);
    await app.register(fairPrices_js_1.fairPricesRoutes);
    await app.register(team_js_1.teamRoutes);
    await app.register(calibration_js_1.calibrationRoutes);
    await app.register(simRuns_js_1.simRunsRoutes);
    await app.register(newsAdjustment_js_1.newsAdjustmentRoutes);
    return app;
}
