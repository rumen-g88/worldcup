"use strict";
/**
 * Disagreement source decomposition.
 *
 * Labels the driver of fair-vs-market gap as:
 *   STRUCTURE   — tournament path math (groups resolved differently, thirds allocation)
 *   IN_MATCH    — live match state (conditional lambdas diverge from live anchor odds)
 *   RATINGS     — team strength calibration drives >60% of the gap
 *   MIXED       — multiple sources each contributing meaningfully
 *   NONE        — gap is negligible
 *
 * This is an approximation heuristic documented in §8.5 of the plan.
 * All intermediates are returned so they can be logged with the signal.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.classifyDisagreement = classifyDisagreement;
exports.estimateRatingsGapFraction = estimateRatingsGapFraction;
const config_js_1 = require("../config.js");
function classifyDisagreement(input) {
    const { fair, marketMid, ratingsGapFraction, anchorDivergence } = input;
    const gap = Math.abs(fair - marketMid);
    const intermediates = {
        fair,
        marketMid,
        gap,
        ratingsGapFraction,
        anchorDivergence,
        DECOMP_RATINGS_THRESHOLD: config_js_1.config.DECOMP_RATINGS_THRESHOLD,
    };
    if (gap < 0.005) {
        return { source: 'NONE', gap, ratingsGapFraction, anchorDivergence, intermediates };
    }
    const ratingsIsDriver = ratingsGapFraction > config_js_1.config.DECOMP_RATINGS_THRESHOLD;
    if (ratingsIsDriver) {
        intermediates['verdict'] = 'RATINGS: swapping fitted ratings toward market-implied removes >60% of the gap';
        return { source: 'RATINGS', gap, ratingsGapFraction, anchorDivergence, intermediates };
    }
    // Non-ratings residual: distinguish STRUCTURE vs IN_MATCH
    const structureFrac = 1 - ratingsGapFraction;
    const inMatchIsDriver = anchorDivergence;
    if (inMatchIsDriver && structureFrac > 0.4) {
        // Both live anchor divergence and structure contribute
        intermediates['verdict'] = 'MIXED: anchor divergence and tournament structure both contribute';
        return { source: 'MIXED', gap, ratingsGapFraction, anchorDivergence, intermediates };
    }
    if (inMatchIsDriver) {
        intermediates['verdict'] = 'IN_MATCH: driving fixture Layer-3 diverges from live anchor odds';
        return { source: 'IN_MATCH', gap, ratingsGapFraction, anchorDivergence, intermediates };
    }
    intermediates['verdict'] = 'STRUCTURE: gap driven by tournament path math';
    return { source: 'STRUCTURE', gap, ratingsGapFraction, anchorDivergence, intermediates };
}
function estimateRatingsGapFraction(input) {
    if (input.pHomeMarket === null || input.totalGap < 1e-6)
        return 0;
    const matchGap = Math.abs(input.pHomeModel - input.pHomeMarket);
    // Scale: if the match-level disagreement is comparable to the market gap, likely ratings-driven
    const fraction = Math.min(1, matchGap / Math.max(input.totalGap, 0.01));
    return fraction;
}
