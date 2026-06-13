"use strict";
/**
 * Calibration scoring — Brier score, log-loss, and reliability buckets.
 *
 * Operates on resolved prediction_ledger rows.
 *
 * The headline metric: model Brier vs market-implied Brier on the same rows.
 * "Has edge" means model Brier beats market Brier with ≥ 100 resolved rows.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.brierScore = brierScore;
exports.logLoss = logLoss;
exports.buildReliabilityBuckets = buildReliabilityBuckets;
exports.computeCalibration = computeCalibration;
const connection_js_1 = require("../db/connection.js");
// ---------------------------------------------------------------------------
// Brier score: (p - o)^2, lower is better
// ---------------------------------------------------------------------------
function brierScore(predictions, outcomes) {
    if (predictions.length === 0)
        return NaN;
    let sum = 0;
    for (let i = 0; i < predictions.length; i++) {
        const diff = (predictions[i] ?? 0) - (outcomes[i] ?? 0);
        sum += diff * diff;
    }
    return sum / predictions.length;
}
// ---------------------------------------------------------------------------
// Log-loss (binary cross-entropy), lower is better
// Clamps predictions to [1e-7, 1-1e-7] to avoid log(0).
// ---------------------------------------------------------------------------
function logLoss(predictions, outcomes) {
    if (predictions.length === 0)
        return NaN;
    const EPS = 1e-7;
    let sum = 0;
    for (let i = 0; i < predictions.length; i++) {
        const p = Math.max(EPS, Math.min(1 - EPS, predictions[i] ?? EPS));
        const o = outcomes[i] ?? 0;
        sum -= o * Math.log(p) + (1 - o) * Math.log(1 - p);
    }
    return sum / predictions.length;
}
// ---------------------------------------------------------------------------
// Reliability (calibration) buckets
// ---------------------------------------------------------------------------
function buildReliabilityBuckets(predictions, outcomes, nBuckets = 10) {
    const buckets = Array.from({ length: nBuckets }, (_, i) => ({
        lower: i / nBuckets,
        upper: (i + 1) / nBuckets,
        count: 0,
        predicted: 0,
        realized: 0,
    }));
    for (let i = 0; i < predictions.length; i++) {
        const p = predictions[i] ?? 0;
        const o = outcomes[i] ?? 0;
        const idx = Math.min(nBuckets - 1, Math.floor(p * nBuckets));
        const bucket = buckets[idx];
        bucket.count++;
        bucket.predicted += p;
        bucket.realized += o;
    }
    for (const bucket of buckets) {
        if (bucket.count > 0) {
            bucket.predicted /= bucket.count;
            bucket.realized /= bucket.count;
        }
    }
    return buckets;
}
async function computeCalibration(subjectType) {
    const pool = (0, connection_js_1.getPool)();
    const whereType = subjectType === 'ALL' ? '' : `AND subject_type = '${subjectType}'`;
    const [rows] = await pool.query(`SELECT predicted_p, market_implied_p, outcome
     FROM prediction_ledger
     WHERE resolved_at IS NOT NULL AND outcome IS NOT NULL ${whereType}`);
    const cast = rows.map((r) => ({
        predicted_p: Number(r.predicted_p),
        market_implied_p: r.market_implied_p !== null ? Number(r.market_implied_p) : null,
        outcome: Number(r.outcome),
    }));
    const nResolved = cast.length;
    if (nResolved < 10) {
        return {
            subjectType,
            nResolved,
            modelBrier: null,
            marketBrier: null,
            modelLogLoss: null,
            marketLogLoss: null,
            reliability: [],
            verdict: 'INSUFFICIENT_DATA',
        };
    }
    const modelPreds = cast.map((r) => r.predicted_p);
    const outcomes = cast.map((r) => r.outcome);
    const marketRows = cast.filter((r) => r.market_implied_p !== null);
    const marketPreds = marketRows.map((r) => r.market_implied_p);
    const marketOutcomes = marketRows.map((r) => r.outcome);
    const modelBrier = brierScore(modelPreds, outcomes);
    const modelLogLoss_ = logLoss(modelPreds, outcomes);
    const marketBrier = marketPreds.length >= 10 ? brierScore(marketPreds, marketOutcomes) : null;
    const marketLogLoss_ = marketPreds.length >= 10 ? logLoss(marketPreds, marketOutcomes) : null;
    const reliability = buildReliabilityBuckets(modelPreds, outcomes);
    let verdict = 'INSUFFICIENT_DATA';
    if (nResolved >= 100 && marketBrier !== null) {
        if (modelBrier < marketBrier - 1e-4)
            verdict = 'MODEL_BETTER';
        else if (marketBrier < modelBrier - 1e-4)
            verdict = 'MARKET_BETTER';
        else
            verdict = 'COMPARABLE';
    }
    return {
        subjectType,
        nResolved,
        modelBrier,
        marketBrier,
        modelLogLoss: modelLogLoss_,
        marketLogLoss: marketLogLoss_,
        reliability,
        verdict,
    };
}
