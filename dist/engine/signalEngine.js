"use strict";
/**
 * Raw signal engine (Layer 5 → signal output).
 *
 * For every tracked market, compares the latest MC fair price to the
 * live executable book and emits BUY_YES / BUY_NO / SELL_HELD_YES / NO_TRADE
 * with all computed intermediates. Does NOT write to DB — that's manualDecisionEngine.
 *
 * Hard constraint: NO order execution, NO Polymarket trading API calls.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.computeConfidence = computeConfidence;
exports.computeRawSignals = computeRawSignals;
const netEdge_js_1 = require("./netEdge.js");
const bookStore_js_1 = require("../ingest/polymarket/bookStore.js");
const config_js_1 = require("../config.js");
// ---------------------------------------------------------------------------
// Signal determination
// ---------------------------------------------------------------------------
function determineRawSignal(edgeResult) {
    const { netEdgeBuyYes, netEdgeSellYes, netEdgeBuyNo, buyYes, sellHeldYes, buyNo } = edgeResult;
    // No-trade takes precedence if book is stale or unfillable
    if (edgeResult.noTradeReasons.includes('STALE_BOOK') ||
        edgeResult.noTradeReasons.includes('MODEL_ALARM')) {
        return { signal: 'NO_TRADE', leg: 'NO_TRADE', netEdge: null, vwapFill: null };
    }
    // Find the best positive net edge across all legs
    const candidates = [];
    if (netEdgeBuyYes !== null && netEdgeBuyYes > 0 && buyYes?.fillable) {
        candidates.push({ signal: 'BUY_YES', leg: 'BUY_YES', edge: netEdgeBuyYes, vwapFill: buyYes.vwapFill });
    }
    if (netEdgeSellYes !== null && netEdgeSellYes > 0 && sellHeldYes?.fillable) {
        candidates.push({ signal: 'SELL_HELD_YES', leg: 'SELL_HELD_YES', edge: netEdgeSellYes, vwapFill: sellHeldYes.vwapFill });
    }
    if (netEdgeBuyNo !== null && netEdgeBuyNo > 0 && buyNo?.fillable) {
        candidates.push({ signal: 'BUY_NO', leg: 'BUY_NO', edge: netEdgeBuyNo, vwapFill: buyNo.vwapFill });
    }
    if (candidates.length === 0) {
        return { signal: 'NO_TRADE', leg: 'NO_TRADE', netEdge: null, vwapFill: null };
    }
    // Pick highest edge leg
    candidates.sort((a, b) => b.edge - a.edge);
    const best = candidates[0];
    return { signal: best.signal, leg: best.leg, netEdge: best.edge, vwapFill: best.vwapFill };
}
// ---------------------------------------------------------------------------
// Confidence calculation
// ---------------------------------------------------------------------------
function computeConfidence(params) {
    const { mcStderr, fair, bookAgeMs, feedLagMs, anchorDivergence } = params;
    const stderrPenalty = 1 - mcStderr / Math.max(fair, 0.005);
    const bookFreshness = bookAgeMs < config_js_1.config.MAX_BOOK_AGE_MS
        ? 1 - bookAgeMs / config_js_1.config.MAX_BOOK_AGE_MS
        : 0;
    let feedFreshness = 1;
    if (feedLagMs !== null) {
        feedFreshness = feedLagMs < config_js_1.config.GRADE_A_FEED_LAG_MS
            ? 1 - feedLagMs / config_js_1.config.GRADE_A_FEED_LAG_MS
            : 0;
    }
    const freshnessFactor = Math.min(bookFreshness, feedFreshness);
    const anchorFactor = anchorDivergence ? config_js_1.config.ANCHOR_FACTOR_DIVERGED : 1;
    return Math.max(0, Math.min(1, stderrPenalty * freshnessFactor * anchorFactor));
}
// ---------------------------------------------------------------------------
// Book mid helper
// ---------------------------------------------------------------------------
function bookMid(yesTokenId) {
    const book = (0, bookStore_js_1.getBook)(yesTokenId);
    if (!book || book.bestBid === null || book.bestAsk === null)
        return null;
    return (book.bestBid + book.bestAsk) / 2;
}
// ---------------------------------------------------------------------------
// Main: compute raw signals for a list of markets
// ---------------------------------------------------------------------------
function computeRawSignals(markets, trigger, options = {}) {
    const results = [];
    const { modelAlarm = false, anchorDivergenceSet = new Set() } = options;
    for (const mkt of markets) {
        const yesBook = (0, bookStore_js_1.getBook)(mkt.yesTokenId);
        const noBook = mkt.noTokenId ? (0, bookStore_js_1.getBook)(mkt.noTokenId) : null;
        const edgeResult = (0, netEdge_js_1.computeNetEdge)(yesBook, noBook, mkt.fair, mkt.tickSize);
        // Overlay model alarm
        if (modelAlarm && !edgeResult.noTradeReasons.includes('MODEL_ALARM')) {
            edgeResult.noTradeReasons.push('MODEL_ALARM');
        }
        const { signal, leg, netEdge, vwapFill } = determineRawSignal(edgeResult);
        const anchorDivergence = anchorDivergenceSet.has(mkt.teamId);
        const confidence = computeConfidence({
            mcStderr: mkt.mcStderr,
            fair: mkt.fair,
            bookAgeMs: edgeResult.bookAgeMs,
            feedLagMs: trigger.feedLagMs,
            anchorDivergence,
        });
        const mid = bookMid(mkt.yesTokenId);
        // Approximate disagreement source: without real-time ratings-swap computation
        // we use anchorDivergence as a heuristic.
        // Full decomposition is done in manualDecisionEngine when building the final signal.
        let disagreementSource = 'NONE';
        if (signal !== 'NO_TRADE' && mid !== null) {
            const gap = Math.abs(mkt.fair - mid);
            if (gap >= 0.005) {
                disagreementSource = anchorDivergence ? 'IN_MATCH' : 'STRUCTURE';
            }
        }
        results.push({
            teamId: mkt.teamId,
            teamName: mkt.teamName,
            marketType: mkt.marketType,
            rawSignal: signal,
            marketLeg: leg,
            fair: mkt.fair,
            mcStderr: mkt.mcStderr,
            simRunId: mkt.simRunId,
            vwapFill,
            netEdge,
            bookAgeMs: edgeResult.bookAgeMs,
            noTradeReasons: edgeResult.noTradeReasons,
            netEdgeResult: edgeResult,
            marketMid: mid,
            triggerType: trigger.type,
            triggerDescription: trigger.description,
            feedLagMs: trigger.feedLagMs,
            disagreementSource,
            confidence,
        });
    }
    return results;
}
