"use strict";
/**
 * GET /fair-prices — latest sim run: all teams, WINNER+ADVANCE fair ± stderr, market mid, gap.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.fairPricesRoutes = fairPricesRoutes;
const simsRepo_js_1 = require("../../db/repo/simsRepo.js");
const teamsRepo_js_1 = require("../../db/repo/teamsRepo.js");
const bookStore_js_1 = require("../../ingest/polymarket/bookStore.js");
async function fairPricesRoutes(app) {
    app.get('/fair-prices', {
        schema: {
            tags: ['fair-prices'],
            summary: 'Latest MC fair prices for all 48 teams — WINNER and ADVANCE markets',
            response: {
                200: {
                    type: 'object',
                    properties: {
                        simRun: {
                            nullable: true,
                            type: 'object',
                            properties: {
                                id: { type: 'integer' },
                                runAt: { type: 'string', format: 'date-time' },
                                triggerType: { type: 'string' },
                                nSims: { type: 'integer' },
                                durationMs: { type: 'integer' },
                                ratingsVersion: { type: 'string' },
                            },
                        },
                        fairPrices: {
                            type: 'array',
                            items: { $ref: '#/components/schemas/FairPrice' },
                        },
                        generatedAt: { type: 'string', format: 'date-time' },
                        message: { type: 'string' },
                    },
                },
            },
        },
    }, async () => {
        const [simRun, fairPrices, teams, markets] = await Promise.all([
            (0, simsRepo_js_1.getLatestSimRun)(),
            (0, simsRepo_js_1.getLatestFairPrices)(),
            (0, teamsRepo_js_1.getAllTeams)(),
            (0, teamsRepo_js_1.getActiveMarkets)(),
        ]);
        if (!simRun) {
            return { simRun: null, fairPrices: [], message: 'No simulation run available.' };
        }
        const teamById = new Map(teams.map((t) => [t.id, t]));
        // Build market book lookup: teamId:marketType → mid price
        const midByTeamType = new Map();
        for (const m of markets) {
            if (!m.yes_token_id)
                continue;
            const book = (0, bookStore_js_1.getBook)(m.yes_token_id);
            const mid = book?.bestBid != null && book.bestAsk != null
                ? (book.bestBid + book.bestAsk) / 2
                : null;
            midByTeamType.set(`${m.team_id}:${m.market_type}`, mid);
        }
        const rows = fairPrices.map((fp) => {
            const team = teamById.get(fp.team_id);
            const mid = midByTeamType.get(`${fp.team_id}:${fp.market_type}`) ?? null;
            const gap = mid !== null ? fp.fair - mid : null;
            return {
                teamId: fp.team_id,
                teamName: team?.canonical_name ?? `team:${fp.team_id}`,
                groupCode: team?.group_code ?? null,
                marketType: fp.market_type,
                fair: fp.fair,
                mcStderr: fp.mc_stderr,
                marketMid: mid,
                gap,
                fairLow: fp.fair - fp.mc_stderr,
                fairHigh: fp.fair + fp.mc_stderr,
            };
        });
        return {
            simRun: {
                id: simRun.id,
                runAt: simRun.run_at,
                triggerType: simRun.trigger_type,
                nSims: simRun.n_sims,
                durationMs: simRun.duration_ms,
                ratingsVersion: simRun.ratings_version,
            },
            fairPrices: rows,
            generatedAt: new Date().toISOString(),
        };
    });
}
