import Fastify from 'fastify';
import websocketPlugin from '@fastify/websocket';
import swaggerPlugin from '@fastify/swagger';
import swaggerUiPlugin from '@fastify/swagger-ui';
import { config } from '../config.js';
import { healthRoutes } from './routes/health.js';
import { signalsRoutes } from './routes/signals.js';
import { fairPricesRoutes } from './routes/fairPrices.js';
import { teamRoutes } from './routes/team.js';
import { calibrationRoutes } from './routes/calibration.js';
import { simRunsRoutes } from './routes/simRuns.js';
import { newsAdjustmentRoutes } from './routes/newsAdjustment.js';
import { liveMatchesRoutes } from './routes/liveMatches.js';

export async function buildServer() {
  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      ...(process.env['NODE_ENV'] !== 'production' && {
        transport: { target: 'pino-pretty', options: { colorize: true } },
      }),
    },
  });

  // ---------------------------------------------------------------------------
  // OpenAPI / Swagger — must be registered before routes
  // ---------------------------------------------------------------------------
  // Shared schemas — registered before routes so $ref: 'SchemaId#' resolves in serializers
  // @fastify/swagger maps these into #/components/schemas/<$id>
  app.addSchema({
    $id: 'LiveMatchDetail',
    type: 'object',
    description: 'Snapshot of a single in-play fixture',
    properties: {
      fixtureId:            { type: 'integer' },
      apifootballFixtureId: { type: 'integer' },
      groupCode:            { type: 'string', nullable: true },
      homeTeamId:           { type: 'integer' },
      homeTeamName:         { type: 'string' },
      awayTeamId:           { type: 'integer' },
      awayTeamName:         { type: 'string' },
      homeGoals:            { type: 'integer' },
      awayGoals:            { type: 'integer' },
      minuteElapsed:        { type: 'integer', nullable: true },
      status:               { type: 'string', nullable: true },
      kickoffUtc:           { type: 'string', format: 'date-time', nullable: true },
      homeRedCards:         { type: 'integer' },
      awayRedCards:         { type: 'integer' },
    },
  });
  app.addSchema({
    $id: 'ManualSignal',
    type: 'object',
    description: 'Graded manual trading signal with checklist and invalidation rules',
    properties: {
      team:                  { type: 'string' },
      marketType:            { type: 'string', enum: ['WINNER', 'ADVANCE'] },
      rawSignal:             { type: 'string', enum: ['BUY_YES', 'BUY_NO', 'SELL_HELD_YES', 'NO_TRADE'] },
      grade:                 { type: 'string', enum: ['A', 'B', 'C', 'D'] },
      fair:                  { type: 'number' },
      vwapFill:              { type: 'number', nullable: true },
      netEdge:               { type: 'number', nullable: true },
      mcStderr:              { type: 'number' },
      confidence:            { type: 'number' },
      disagreementSource:    { type: 'string', enum: ['STRUCTURE', 'IN_MATCH', 'RATINGS', 'MIXED', 'NONE'] },
      suggestedManualAction: { type: 'string' },
      signalSummary:         { type: 'string' },
      manualChecklist:       { type: 'array', items: { type: 'string' } },
      exitTarget:            { type: 'number', nullable: true },
      stopReviewLevel:       { type: 'number', nullable: true },
      invalidationRules:     { type: 'array', items: { type: 'string' } },
      triggerType:           { type: 'string' },
      bookAgeMs:             { type: 'integer' },
      feedLagMs:             { type: 'integer', nullable: true },
      createdAt:             { type: 'string', format: 'date-time' },
      expiresAt:             { type: 'string', format: 'date-time', nullable: true },
      signalAgeSeconds:      { type: 'number' },
      isExpired:             { type: 'boolean' },
      noTradeReasons:        { type: 'array', items: { type: 'string' } },
      warning:               { type: 'string' },
    },
  });
  app.addSchema({
    $id: 'FairPrice',
    type: 'object',
    properties: {
      teamId:    { type: 'integer' },
      teamName:  { type: 'string' },
      groupCode: { type: 'string', nullable: true },
      marketType:{ type: 'string', enum: ['WINNER', 'ADVANCE'] },
      fair:      { type: 'number' },
      mcStderr:  { type: 'number' },
      marketMid: { type: 'number', nullable: true },
      gap:       { type: 'number', nullable: true },
      fairLow:   { type: 'number' },
      fairHigh:  { type: 'number' },
    },
  });
  app.addSchema({
    $id: 'ApiError',
    type: 'object',
    required: ['error'],
    properties: {
      error: { type: 'string' },
    },
  });

  await app.register(swaggerPlugin, {
    refResolver: {
      buildLocalReference(json: Record<string, unknown>, _baseUri: unknown, _fragment: unknown, i: number) {
        return typeof json['$id'] === 'string' ? json['$id'] : `def-${i}`;
      },
    },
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
        { url: `http://localhost:${config.PORT}`, description: 'Local development' },
      ],
      tags: [
        { name: 'live',        description: 'Real-time in-play match data (REST + WebSocket)' },
        { name: 'signals',     description: 'Trading signals with grades, checklists, and exit guidance' },
        { name: 'fair-prices', description: 'Monte Carlo fair prices from the latest simulation run' },
        { name: 'calibration', description: 'Brier score, log-loss, and reliability calibration' },
        { name: 'teams',       description: 'Per-team signals, fixture state, and prediction ledger' },
        { name: 'admin',       description: 'Manual news adjustments' },
        { name: 'infra',       description: 'Health checks and sim-run introspection' },
      ],
    },
  });

  await app.register(swaggerUiPlugin, {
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
  await app.register(websocketPlugin);

  // ---------------------------------------------------------------------------
  // Routes
  // ---------------------------------------------------------------------------
  await app.register(healthRoutes);
  await app.register(liveMatchesRoutes);   // /live  +  /ws/live
  await app.register(signalsRoutes);
  await app.register(fairPricesRoutes);
  await app.register(teamRoutes);
  await app.register(calibrationRoutes);
  await app.register(simRunsRoutes);
  await app.register(newsAdjustmentRoutes);

  return app;
}
