/**
 * Generates openapi.json from the live Fastify route schemas.
 *
 * Boots only the Fastify app (no DB / background services).
 * All route schemas are declared statically so no live connections are needed.
 *
 * Usage:
 *   npm run generate:openapi
 */

import fs from 'fs';
import path from 'path';
import Fastify from 'fastify';
import websocketPlugin from '@fastify/websocket';
import swaggerPlugin from '@fastify/swagger';
import { config } from '../src/config.js';
import { healthRoutes } from '../src/api/routes/health.js';
import { signalsRoutes } from '../src/api/routes/signals.js';
import { fairPricesRoutes } from '../src/api/routes/fairPrices.js';
import { teamRoutes } from '../src/api/routes/team.js';
import { calibrationRoutes } from '../src/api/routes/calibration.js';
import { simRunsRoutes } from '../src/api/routes/simRuns.js';
import { newsAdjustmentRoutes } from '../src/api/routes/newsAdjustment.js';
import { liveMatchesRoutes } from '../src/api/routes/liveMatches.js';

async function generate(): Promise<void> {
  const app = Fastify({ logger: false });

  // Shared schemas — must be added before routes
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
      fair:                  { type: 'number', description: 'Model fair price 0–1' },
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
      teamId:     { type: 'integer' },
      teamName:   { type: 'string' },
      groupCode:  { type: 'string', nullable: true },
      marketType: { type: 'string', enum: ['WINNER', 'ADVANCE'] },
      fair:       { type: 'number' },
      mcStderr:   { type: 'number' },
      marketMid:  { type: 'number', nullable: true },
      gap:        { type: 'number', nullable: true },
      fairLow:    { type: 'number' },
      fairHigh:   { type: 'number' },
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

  await app.register(websocketPlugin);
  await app.register(healthRoutes);
  await app.register(liveMatchesRoutes);
  await app.register(signalsRoutes);
  await app.register(fairPricesRoutes);
  await app.register(teamRoutes);
  await app.register(calibrationRoutes);
  await app.register(simRunsRoutes);
  await app.register(newsAdjustmentRoutes);

  await app.ready();

  const spec = app.swagger() as { paths?: Record<string, unknown> };
  const outPath = path.resolve(process.cwd(), 'openapi.json');
  fs.writeFileSync(outPath, JSON.stringify(spec, null, 2));

  const pathCount = Object.keys(spec.paths ?? {}).length;
  console.log(`✓ OpenAPI spec written to ${outPath}`);
  console.log(`  Paths: ${pathCount}`);

  await app.close();
}

generate().catch((err: unknown) => {
  console.error('Failed to generate OpenAPI spec:', err);
  process.exit(1);
});
