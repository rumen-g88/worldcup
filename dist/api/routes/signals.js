"use strict";
/**
 * GET /signals — serve active ManualSignals computed dynamically from latest sim + live books.
 *
 * The signals table is the audit log; fresh signals are computed on-the-fly so
 * grading reflects the current signal age (trigger-age downgrades).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.signalsRoutes = signalsRoutes;
const teamsRepo_js_1 = require("../../db/repo/teamsRepo.js");
const simsRepo_js_1 = require("../../db/repo/simsRepo.js");
const fairPriceService_js_1 = require("../../engine/fairPriceService.js");
const signalEngine_js_1 = require("../../engine/signalEngine.js");
const manualDecisionEngine_js_1 = require("../../engine/manualDecisionEngine.js");
async function signalsRoutes(app) {
    app.get('/signals', {
        schema: {
            tags: ['signals'],
            summary: 'Active manual trading signals graded A–D with checklists and exit guidance',
            description: [
                'Signals are computed dynamically from the latest MC sim run + live order books.',
                'The `signals` table is the audit log; this endpoint always reflects current signal age.',
                '',
                '**Every signal carries:** *Signal is decision support only. It is not financial advice.',
                'It does not execute trades. Verify orderbook, news, VAR status, and match state manually before trading.*',
            ].join('\n'),
            querystring: {
                type: 'object',
                properties: {
                    includeExpired: { type: 'string', description: 'Set to "true" to include expired signals' },
                    grade: { type: 'string', description: 'Comma-separated grade filter, e.g. "A,B"' },
                },
            },
            response: {
                200: {
                    type: 'object',
                    properties: {
                        signals: { type: 'array', items: { $ref: '#/components/schemas/ManualSignal' } },
                        meta: {
                            type: 'object',
                            properties: {
                                simRunId: { type: 'integer', nullable: true },
                                count: { type: 'integer' },
                                generatedAt: { type: 'string', format: 'date-time' },
                                message: { type: 'string' },
                            },
                        },
                    },
                },
            },
        },
    }, async (req) => {
        const includeExpired = req.query.includeExpired === 'true';
        const gradeFilter = req.query.grade
            ? new Set(req.query.grade.split(',').map((g) => g.trim().toUpperCase()))
            : null;
        const simRunId = (0, fairPriceService_js_1.getLastSimRunId)();
        if (simRunId === null) {
            return { signals: [], meta: { simRunId: null, message: 'No sim run available yet.' } };
        }
        const [markets, fairPrices, teams] = await Promise.all([
            (0, teamsRepo_js_1.getActiveMarkets)(),
            (0, simsRepo_js_1.getLatestFairPrices)(),
            (0, teamsRepo_js_1.getAllTeams)(),
        ]);
        const teamNameById = new Map(teams.map((t) => [t.id, t.canonical_name]));
        const fairByTeamType = new Map(fairPrices.map((fp) => [`${fp.team_id}:${fp.market_type}`, fp]));
        const marketContexts = markets
            .map((m) => {
            const fp = fairByTeamType.get(`${m.team_id}:${m.market_type}`);
            if (!fp || !m.yes_token_id)
                return null;
            return {
                teamId: m.team_id,
                teamName: teamNameById.get(m.team_id) ?? `team:${m.team_id}`,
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
        const rawSignals = (0, signalEngine_js_1.computeRawSignals)(marketContexts, {
            type: 'BASELINE',
            description: 'Periodic baseline re-evaluation',
            feedLagMs: null,
        });
        const signals = rawSignals
            .map((raw) => {
            const signal = (0, manualDecisionEngine_js_1.buildManualSignal)(raw);
            return (0, manualDecisionEngine_js_1.reGradeSignalAtAge)(signal, now);
        })
            .filter((s) => {
            if (!includeExpired && s.isExpired)
                return false;
            if (gradeFilter && !gradeFilter.has(s.grade))
                return false;
            return true;
        });
        return {
            signals,
            meta: { simRunId, count: signals.length, generatedAt: new Date().toISOString() },
        };
    });
}
