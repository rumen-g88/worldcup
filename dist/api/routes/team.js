"use strict";
/**
 * GET /team/:canonicalName — raw signal, fair prices, fixture state, news adjustments, ledger rows.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.teamRoutes = teamRoutes;
const teamsRepo_js_1 = require("../../db/repo/teamsRepo.js");
const simsRepo_js_1 = require("../../db/repo/simsRepo.js");
const signalsRepo_js_1 = require("../../db/repo/signalsRepo.js");
const connection_js_1 = require("../../db/connection.js");
const bookStore_js_1 = require("../../ingest/polymarket/bookStore.js");
const fairPriceService_js_1 = require("../../engine/fairPriceService.js");
const signalEngine_js_1 = require("../../engine/signalEngine.js");
const manualDecisionEngine_js_1 = require("../../engine/manualDecisionEngine.js");
async function teamRoutes(app) {
    app.get('/team/:canonicalName', {
        schema: {
            tags: ['teams'],
            summary: 'Per-team signals, fair prices, fixture state, news adjustments, and ledger rows',
            params: {
                type: 'object',
                required: ['canonicalName'],
                properties: {
                    canonicalName: { type: 'string', description: 'Team canonical name, e.g. "Brazil"' },
                },
            },
            response: {
                200: {
                    type: 'object',
                    properties: {
                        team: {
                            type: 'object',
                            properties: {
                                id: { type: 'integer' },
                                canonicalName: { type: 'string' },
                                groupCode: { type: 'string', nullable: true },
                                fifaRank: { type: 'integer', nullable: true },
                            },
                        },
                        fairPrices: {
                            type: 'array',
                            items: { $ref: '#/components/schemas/FairPrice' },
                        },
                        liveSignals: {
                            type: 'array',
                            items: { $ref: '#/components/schemas/ManualSignal' },
                        },
                        recentSignals: {
                            type: 'array',
                            items: {
                                type: 'object',
                                properties: {
                                    id: { type: 'integer' },
                                    createdAt: { type: 'string', format: 'date-time' },
                                    grade: { type: 'string' },
                                    rawSignal: { type: 'string' },
                                    netEdge: { type: 'number', nullable: true },
                                    summary: { type: 'string', nullable: true },
                                    expiresAt: { type: 'string', format: 'date-time', nullable: true },
                                    invalidatedAt: { type: 'string', format: 'date-time', nullable: true },
                                },
                            },
                        },
                        newsAdjustments: {
                            type: 'array',
                            items: {
                                type: 'object',
                                properties: {
                                    id: { type: 'integer' },
                                    description: { type: 'string' },
                                    goalsDelta: { type: 'number' },
                                    createdAt: { type: 'string', format: 'date-time' },
                                    expiresAt: { type: 'string', format: 'date-time', nullable: true },
                                },
                            },
                        },
                        books: {
                            type: 'array',
                            items: {
                                type: 'object',
                                properties: {
                                    marketType: { type: 'string' },
                                    yesBestBid: { type: 'number', nullable: true },
                                    yesBestAsk: { type: 'number', nullable: true },
                                    yesBookAgeMs: { type: 'integer', nullable: true },
                                },
                            },
                        },
                        ledger: { type: 'array', items: { type: 'object' } },
                    },
                },
                404: { $ref: '#/components/schemas/Error' },
            },
        },
    }, async (req, reply) => {
        const name = decodeURIComponent(req.params.canonicalName);
        const team = await (0, teamsRepo_js_1.getTeamByCanonical)(name);
        if (!team) {
            return reply.status(404).send({ error: `Team not found: ${name}` });
        }
        const [markets, fairPrices, recentSignals, newsAdjustments] = await Promise.all([
            (0, teamsRepo_js_1.getActiveMarkets)(),
            (0, simsRepo_js_1.getLatestFairPrices)(),
            (0, signalsRepo_js_1.getSignalsForTeam)(team.id, 10),
            (0, signalsRepo_js_1.getActiveNewsAdjustments)(team.id),
        ]);
        const teamMarkets = markets.filter((m) => m.team_id === team.id);
        const teamFairPrices = fairPrices.filter((fp) => fp.team_id === team.id);
        const simRunId = (0, fairPriceService_js_1.getLastSimRunId)();
        // Build live signals for this team
        const fairByType = new Map(teamFairPrices.map((fp) => [fp.market_type, fp]));
        const marketContexts = teamMarkets
            .map((m) => {
            const fp = fairByType.get(m.market_type);
            if (!fp || !m.yes_token_id || !simRunId)
                return null;
            return {
                teamId: m.team_id,
                teamName: team.canonical_name,
                marketType: m.market_type,
                yesTokenId: m.yes_token_id,
                noTokenId: m.no_token_id ?? null,
                tickSize: m.tick_size ?? 0.01,
                fair: fp.fair,
                mcStderr: fp.mc_stderr,
                simRunId,
            };
        })
            .filter((x) => x !== null);
        const now = Date.now();
        const liveSignals = (0, signalEngine_js_1.computeRawSignals)(marketContexts, {
            type: 'BASELINE',
            description: 'Team detail query',
            feedLagMs: null,
        }).map((raw) => {
            const s = (0, manualDecisionEngine_js_1.buildManualSignal)(raw);
            return (0, manualDecisionEngine_js_1.reGradeSignalAtAge)(s, now);
        });
        // Book snapshots for this team's tokens
        const books = teamMarkets.map((m) => ({
            marketType: m.market_type,
            yesBook: m.yes_token_id ? (0, bookStore_js_1.getBook)(m.yes_token_id) : null,
            noBook: m.no_token_id ? (0, bookStore_js_1.getBook)(m.no_token_id) : null,
        }));
        // Recent ledger rows
        const pool = (0, connection_js_1.getPool)();
        const [ledgerRows] = await pool.query(`SELECT subject_type, predicted_p, market_implied_p, emitted_at, resolved_at, outcome
       FROM prediction_ledger
       WHERE subject_id = ? ORDER BY emitted_at DESC LIMIT 10`, [team.id]);
        return {
            team: {
                id: team.id,
                canonicalName: team.canonical_name,
                groupCode: team.group_code,
                fifaRank: team.fifa_rank,
            },
            fairPrices: teamFairPrices,
            liveSignals,
            recentSignals: recentSignals.map((s) => ({
                id: s.id,
                createdAt: s.created_at,
                grade: s.grade,
                rawSignal: s.raw_signal,
                netEdge: s.net_edge,
                summary: s.summary,
                expiresAt: s.expires_at,
                invalidatedAt: s.invalidated_at,
            })),
            newsAdjustments: newsAdjustments.map((n) => ({
                id: n.id,
                description: n.description,
                goalsDelta: n.goals_delta,
                createdAt: n.created_at,
                expiresAt: n.expires_at,
            })),
            books: books.map((b) => ({
                marketType: b.marketType,
                yesBestBid: b.yesBook?.bestBid ?? null,
                yesBestAsk: b.yesBook?.bestAsk ?? null,
                yesBookAgeMs: b.yesBook ? now - b.yesBook.receivedTs : null,
            })),
            ledger: ledgerRows,
        };
    });
}
