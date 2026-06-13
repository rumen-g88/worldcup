import { runMigrations } from './db/migrate.js';
import { closePool } from './db/connection.js';
import { buildServer } from './api/server.js';
import { config } from './config.js';
import { seedTeams, validateAliases } from './seeds/seedTeams.js';
import { discoverWorldCupMarkets } from './ingest/polymarket/clobRest.js';
import { startPolymarketWs, stopPolymarketWs } from './ingest/polymarket/clobWs.js';
import { startFootballPoller, stopFootballPoller } from './ingest/apiFootball/poller.js';
import { getActiveMarkets } from './db/repo/teamsRepo.js';
import { hydrateFromDb } from './model/ratings/ratingsStore.js';
import { startFairPriceService, stopFairPriceService } from './engine/fairPriceService.js';
import { startSignalMarkerJob, stopSignalMarkerJob } from './engine/signalMarkerJob.js';
import { startRatingsRefitJob, stopRatingsRefitJob, runRatingsFit } from './engine/ratingsRefitJob.js';

async function main(): Promise<void> {
  console.log('[boot] running migrations...');
  await runMigrations();
  console.log('[boot] migrations complete');

  console.log('[boot] seeding teams and aliases...');
  await seedTeams();
  const strict = process.env['NODE_ENV'] === 'production';
  await validateAliases(strict);

  console.log('[boot] discovering Polymarket World Cup markets...');
  const discovery = await discoverWorldCupMarkets();
  console.log(`[boot] discovery complete — synced=${discovery.synced} unmapped=${discovery.unmapped.length}`);
  if (discovery.unmapped.length > 0) {
    console.warn('[boot] unmapped Polymarket outcomes (add to teamAliases.ts):', discovery.unmapped);
  }

  const markets = await getActiveMarkets();
  const tokenIds = markets.flatMap((m) => [m.yes_token_id, m.no_token_id].filter(Boolean) as string[]);
  console.log(`[boot] active markets in DB: ${markets.length}, token IDs: ${tokenIds.length}`);

  if (tokenIds.length > 0) {
    console.log(`[boot] subscribing to ${tokenIds.length} Polymarket tokens via WebSocket`);
    startPolymarketWs(tokenIds);
  } else {
    console.warn('[boot] no Polymarket token IDs found — WS subscription skipped');
    console.warn('[boot] possible causes: (1) no WC markets live on Polymarket yet, (2) question format not matched, (3) all outcomes unmapped in teamAliases.ts');
  }

  console.log('[boot] starting API-Football poller...');
  startFootballPoller();

  console.log('[boot] hydrating ratings from DB...');
  const hasRatings = await hydrateFromDb();
  if (!hasRatings) {
    console.warn('[boot] no stored ratings — attempting initial fit...');
    await runRatingsFit();
  }

  console.log('[boot] starting fair price service...');
  startFairPriceService();

  startSignalMarkerJob();
  startRatingsRefitJob();

  const app = await buildServer();
  await app.listen({ port: config.PORT, host: '0.0.0.0' });
  console.log(`[boot] World Cup signal server listening on port ${config.PORT}`);
}

async function shutdown(): Promise<void> {
  console.log('[shutdown] stopping ingestors...');
  stopPolymarketWs();
  stopFootballPoller();
  stopFairPriceService();
  stopSignalMarkerJob();
  stopRatingsRefitJob();
  console.log('[shutdown] closing DB pool...');
  await closePool();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

main().catch((err) => {
  console.error('[boot] fatal error', err);
  process.exit(1);
});
