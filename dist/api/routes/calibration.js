"use strict";
/**
 * GET /calibration — Brier/log-loss/reliability per subject type, model vs market, verdict.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.calibrationRoutes = calibrationRoutes;
const scoring_js_1 = require("../../calibration/scoring.js");
const calibrationMetricSchema = {
    type: 'object',
    nullable: true,
    properties: {
        brier: { type: 'number', nullable: true },
        logLoss: { type: 'number', nullable: true },
        marketBrier: { type: 'number', nullable: true },
        nResolved: { type: 'integer' },
        verdict: { type: 'string' },
    },
};
async function calibrationRoutes(app) {
    app.get('/calibration', {
        schema: {
            tags: ['calibration'],
            summary: 'Brier score, log-loss, and reliability calibration — model vs market',
            response: {
                200: {
                    type: 'object',
                    properties: {
                        winner: calibrationMetricSchema,
                        advance: calibrationMetricSchema,
                        all: calibrationMetricSchema,
                        generatedAt: { type: 'string', format: 'date-time' },
                    },
                },
            },
        },
    }, async () => {
        const [winner, advance, all] = await Promise.all([
            (0, scoring_js_1.computeCalibration)('WINNER'),
            (0, scoring_js_1.computeCalibration)('ADVANCE'),
            (0, scoring_js_1.computeCalibration)('ALL'),
        ]);
        return {
            winner,
            advance,
            all,
            generatedAt: new Date().toISOString(),
        };
    });
}
