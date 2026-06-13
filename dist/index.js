"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const migrate_js_1 = require("./db/migrate.js");
const connection_js_1 = require("./db/connection.js");
const server_js_1 = require("./api/server.js");
const config_js_1 = require("./config.js");
const seedTeams_js_1 = require("./seeds/seedTeams.js");
const clobRest_js_1 = require("./ingest/polymarket/clobRest.js");
const clobWs_js_1 = require("./ingest/polymarket/clobWs.js");
const poller_js_1 = require("./ingest/apiFootball/poller.js");
const teamsRepo_js_1 = require("./db/repo/teamsRepo.js");
const ratingsStore_js_1 = require("./model/ratings/ratingsStore.js");
const fairPriceService_js_1 = require("./engine/fairPriceService.js");
const signalMarkerJob_js_1 = require("./engine/signalMarkerJob.js");
const ratingsRefitJob_js_1 = require("./engine/ratingsRefitJob.js");
async function main() {
    console.log('[boot] running migrations...');
    await (0, migrate_js_1.runMigrations)();
    console.log('[boot] migrations complete');
    console.log('[boot] seeding teams and aliases...');
    await (0, seedTeams_js_1.seedTeams)();
    const strict = process.env['NODE_ENV'] === 'production';
    await (0, seedTeams_js_1.validateAliases)(strict);
    console.log('[boot] discovering Polymarket World Cup markets...');
    const discovery = await (0, clobRest_js_1.discoverWorldCupMarkets)();
    console.log(`[boot] discovery complete — synced=${discovery.synced} unmapped=${discovery.unmapped.length}`);
    if (discovery.unmapped.length > 0) {
        console.warn('[boot] unmapped Polymarket outcomes (add to teamAliases.ts):', discovery.unmapped);
    }
    const markets = await (0, teamsRepo_js_1.getActiveMarkets)();
    const tokenIds = markets.flatMap((m) => [m.yes_token_id, m.no_token_id].filter(Boolean));
    console.log(`[boot] active markets in DB: ${markets.length}, token IDs: ${tokenIds.length}`);
    if (tokenIds.length > 0) {
        console.log(`[boot] subscribing to ${tokenIds.length} Polymarket tokens via WebSocket`);
        (0, clobWs_js_1.startPolymarketWs)(tokenIds);
    }
    else {
        console.warn('[boot] no Polymarket token IDs found — WS subscription skipped');
        console.warn('[boot] possible causes: (1) no WC markets live on Polymarket yet, (2) question format not matched, (3) all outcomes unmapped in teamAliases.ts');
    }
    console.log('[boot] starting API-Football poller...');
    (0, poller_js_1.startFootballPoller)();
    console.log('[boot] hydrating ratings from DB...');
    const hasRatings = await (0, ratingsStore_js_1.hydrateFromDb)();
    if (!hasRatings) {
        console.warn('[boot] no stored ratings — attempting initial fit...');
        await (0, ratingsRefitJob_js_1.runRatingsFit)();
    }
    console.log('[boot] starting fair price service...');
    (0, fairPriceService_js_1.startFairPriceService)();
    (0, signalMarkerJob_js_1.startSignalMarkerJob)();
    (0, ratingsRefitJob_js_1.startRatingsRefitJob)();
    const app = await (0, server_js_1.buildServer)();
    await app.listen({ port: config_js_1.config.PORT, host: '0.0.0.0' });
    console.log(`[boot] World Cup signal server listening on port ${config_js_1.config.PORT}`);
}
async function shutdown() {
    console.log('[shutdown] stopping ingestors...');
    (0, clobWs_js_1.stopPolymarketWs)();
    (0, poller_js_1.stopFootballPoller)();
    (0, fairPriceService_js_1.stopFairPriceService)();
    (0, signalMarkerJob_js_1.stopSignalMarkerJob)();
    (0, ratingsRefitJob_js_1.stopRatingsRefitJob)();
    console.log('[shutdown] closing DB pool...');
    await (0, connection_js_1.closePool)();
    process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
main().catch((err) => {
    console.error('[boot] fatal error', err);
    process.exit(1);
});
