/**
 * Raw signal engine (Layer 5 → signal output).
 *
 * For every tracked market, compares the latest MC fair price to the
 * live executable book and emits BUY_YES / BUY_NO / SELL_HELD_YES / NO_TRADE
 * with all computed intermediates. Does NOT write to DB — that's manualDecisionEngine.
 *
 * Hard constraint: NO order execution, NO Polymarket trading API calls.
 */

import { computeNetEdge } from './netEdge.js';
import { getBook } from '../ingest/polymarket/bookStore.js';
import type { RawSignal, MarketType, TriggerType, DisagreementSource } from '../types/index.js';
import type { NetEdgeResult } from './netEdge.js';
import type { NoTradeReason } from './netEdge.js';
import { config } from '../config.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface MarketContext {
  teamId: number;
  teamName: string;
  marketType: MarketType;
  yesTokenId: string;
  noTokenId: string | null;
  tickSize: number;
  fair: number;
  mcStderr: number;
  simRunId: number;
}

export interface RawSignalResult {
  teamId: number;
  teamName: string;
  marketType: MarketType;
  rawSignal: RawSignal;
  marketLeg: string;
  fair: number;
  mcStderr: number;
  simRunId: number;
  vwapFill: number | null;
  netEdge: number | null;
  bookAgeMs: number;
  noTradeReasons: NoTradeReason[];
  netEdgeResult: NetEdgeResult;
  marketMid: number | null;
  triggerType: TriggerType;
  triggerDescription: string;
  feedLagMs: number | null;
  disagreementSource: DisagreementSource;
  confidence: number;
}

// ---------------------------------------------------------------------------
// Signal determination
// ---------------------------------------------------------------------------

function determineRawSignal(edgeResult: NetEdgeResult): { signal: RawSignal; leg: string; netEdge: number | null; vwapFill: number | null } {
  const { netEdgeBuyYes, netEdgeSellYes, netEdgeBuyNo, buyYes, sellHeldYes, buyNo } = edgeResult;

  // No-trade takes precedence if book is stale or unfillable
  if (edgeResult.noTradeReasons.includes('STALE_BOOK') ||
      edgeResult.noTradeReasons.includes('MODEL_ALARM')) {
    return { signal: 'NO_TRADE', leg: 'NO_TRADE', netEdge: null, vwapFill: null };
  }

  // Find the best positive net edge across all legs
  const candidates: Array<{ signal: RawSignal; leg: string; edge: number; vwapFill: number }> = [];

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
  const best = candidates[0]!;
  return { signal: best.signal, leg: best.leg, netEdge: best.edge, vwapFill: best.vwapFill };
}

// ---------------------------------------------------------------------------
// Confidence calculation
// ---------------------------------------------------------------------------

export function computeConfidence(params: {
  mcStderr: number;
  fair: number;
  bookAgeMs: number;
  feedLagMs: number | null;
  anchorDivergence: boolean;
}): number {
  const { mcStderr, fair, bookAgeMs, feedLagMs, anchorDivergence } = params;

  const stderrPenalty = 1 - mcStderr / Math.max(fair, 0.005);

  const bookFreshness = bookAgeMs < config.MAX_BOOK_AGE_MS
    ? 1 - bookAgeMs / config.MAX_BOOK_AGE_MS
    : 0;

  let feedFreshness = 1;
  if (feedLagMs !== null) {
    feedFreshness = feedLagMs < config.GRADE_A_FEED_LAG_MS
      ? 1 - feedLagMs / config.GRADE_A_FEED_LAG_MS
      : 0;
  }

  const freshnessFactor = Math.min(bookFreshness, feedFreshness);
  const anchorFactor = anchorDivergence ? config.ANCHOR_FACTOR_DIVERGED : 1;

  return Math.max(0, Math.min(1, stderrPenalty * freshnessFactor * anchorFactor));
}

// ---------------------------------------------------------------------------
// Book mid helper
// ---------------------------------------------------------------------------

function bookMid(yesTokenId: string): number | null {
  const book = getBook(yesTokenId);
  if (!book || book.bestBid === null || book.bestAsk === null) return null;
  return (book.bestBid + book.bestAsk) / 2;
}

// ---------------------------------------------------------------------------
// Main: compute raw signals for a list of markets
// ---------------------------------------------------------------------------

export function computeRawSignals(
  markets: MarketContext[],
  trigger: { type: TriggerType; description: string; feedLagMs: number | null },
  options: {
    modelAlarm?: boolean;
    anchorDivergenceSet?: Set<number>;  // set of teamIds with anchor divergence
  } = {},
): RawSignalResult[] {
  const results: RawSignalResult[] = [];
  const { modelAlarm = false, anchorDivergenceSet = new Set() } = options;

  for (const mkt of markets) {
    const yesBook = getBook(mkt.yesTokenId);
    const noBook = mkt.noTokenId ? getBook(mkt.noTokenId) : null;

    const edgeResult = computeNetEdge(yesBook, noBook, mkt.fair, mkt.tickSize);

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
    let disagreementSource: DisagreementSource = 'NONE';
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
