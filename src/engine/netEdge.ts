/**
 * VWAP fill price and net edge calculation.
 *
 * Walks the relevant side of the L2 book to compute an executable fill price
 * for config.INTENDED_SIZE_USD. Net edge is the executable profit per share
 * AFTER fees: netEdge = |fair − vwapFill| − feePerShare.
 *
 * VWAP assumption: size = shares; USD cost at each level = price × shares.
 * This assumption is isolated here (same as calcDepthUsd in bookStore).
 */

import type { L2Book } from '../types/index.js';
import { config } from '../config.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type NoTradeReason =
  | 'NO_EDGE'
  | 'SPREAD_TOO_WIDE'
  | 'INSUFFICIENT_DEPTH'
  | 'STALE_BOOK'
  | 'STALE_MATCH_DATA'
  | 'MODEL_ALARM'
  | 'ANCHOR_DIVERGENCE'
  | 'NEAR_FAIR';

export interface VwapResult {
  vwapFill: number;
  sharesTotal: number;
  usdTotal: number;
  fillable: boolean;   // true if full intendedSizeUsd filled within slippage limit
  slippageTicks: number;
  noFillReason: NoTradeReason | null;
}

export interface NetEdgeResult {
  /** YES token buy side */
  buyYes: VwapResult | null;
  /** YES token sell side (held YES position) */
  sellHeldYes: VwapResult | null;
  /** NO token buy side (used to express a bear view without holding YES) */
  buyNo: VwapResult | null;

  /** net edge for each leg, null if not fillable */
  netEdgeBuyYes: number | null;
  netEdgeSellYes: number | null;
  netEdgeBuyNo: number | null;

  bookAgeMs: number;
  noTradeReasons: NoTradeReason[];
}

// ---------------------------------------------------------------------------
// Core VWAP walker
// ---------------------------------------------------------------------------

/**
 * Walk book levels to fill intendedSizeUsd.
 *
 * For 'buy': walk asks[] (sorted asc) — cheapest first.
 * For 'sell': walk bids[] (sorted desc) — highest bid first.
 *
 * Returns null if the book is empty.
 */
export function calcVwap(
  book: L2Book,
  side: 'buy' | 'sell',
  intendedSizeUsd: number = config.INTENDED_SIZE_USD,
  tickSize: number = 0.01,
  maxSlippageTicks: number = config.MAX_SLIPPAGE_TICKS,
): VwapResult | null {
  const levels = side === 'buy' ? book.asks : book.bids;
  const bestPrice = side === 'buy' ? book.bestAsk : book.bestBid;

  if (bestPrice === null || levels.length === 0) return null;

  let usdTotal = 0;
  let sharesTotal = 0;
  let maxPriceReached = bestPrice;

  for (const level of levels) {
    if (usdTotal >= intendedSizeUsd) break;
    const remainingUsd = intendedSizeUsd - usdTotal;
    const levelUsd = level.size * level.price;

    if (levelUsd <= remainingUsd) {
      sharesTotal += level.size;
      usdTotal += levelUsd;
    } else {
      const partialShares = remainingUsd / level.price;
      sharesTotal += partialShares;
      usdTotal += remainingUsd;
    }
    maxPriceReached = level.price;
  }

  const vwapFill = sharesTotal > 0 ? usdTotal / sharesTotal : bestPrice;
  const slippageTicks = tickSize > 0
    ? Math.abs(maxPriceReached - bestPrice) / tickSize
    : 0;
  const fullFilled = usdTotal >= intendedSizeUsd * 0.99;
  const withinSlippage = slippageTicks <= maxSlippageTicks;
  const fillable = fullFilled && withinSlippage;

  let noFillReason: NoTradeReason | null = null;
  if (!fullFilled) noFillReason = 'INSUFFICIENT_DEPTH';
  else if (!withinSlippage) noFillReason = 'SPREAD_TOO_WIDE';

  return { vwapFill, sharesTotal, usdTotal, fillable, slippageTicks, noFillReason };
}

// ---------------------------------------------------------------------------
// Net edge computation
// ---------------------------------------------------------------------------

export function computeNetEdge(
  yesBook: L2Book | null,
  noBook: L2Book | null,
  fair: number,
  tickSize: number = 0.01,
): NetEdgeResult {
  const noTradeReasons: NoTradeReason[] = [];
  const fee = config.FEE_PER_SHARE;

  // Book age
  const bookAgeMs = yesBook
    ? Date.now() - yesBook.receivedTs
    : Infinity;

  if (!yesBook || bookAgeMs > config.MAX_BOOK_AGE_MS) {
    noTradeReasons.push('STALE_BOOK');
    return {
      buyYes: null, sellHeldYes: null, buyNo: null,
      netEdgeBuyYes: null, netEdgeSellYes: null, netEdgeBuyNo: null,
      bookAgeMs,
      noTradeReasons,
    };
  }

  const spread = (yesBook.bestAsk ?? 1) - (yesBook.bestBid ?? 0);
  if (spread > 0.1) noTradeReasons.push('SPREAD_TOO_WIDE');

  const buyYes = calcVwap(yesBook, 'buy', config.INTENDED_SIZE_USD, tickSize);
  const sellHeldYes = calcVwap(yesBook, 'sell', config.INTENDED_SIZE_USD, tickSize);
  const buyNo = noBook ? calcVwap(noBook, 'buy', config.INTENDED_SIZE_USD, tickSize) : null;

  const netEdgeBuyYes = (buyYes?.fillable && buyYes.vwapFill != null)
    ? fair - buyYes.vwapFill - fee
    : null;
  const netEdgeSellYes = (sellHeldYes?.fillable && sellHeldYes.vwapFill != null)
    ? sellHeldYes.vwapFill - fair - fee
    : null;
  const netEdgeBuyNo = (buyNo?.fillable && buyNo.vwapFill != null)
    ? (1 - fair) - buyNo.vwapFill - fee
    : null;

  // Near-fair check: both edges < 0.003
  if (
    (netEdgeBuyYes === null || Math.abs(netEdgeBuyYes) < 0.003) &&
    (netEdgeSellYes === null || Math.abs(netEdgeSellYes) < 0.003) &&
    (netEdgeBuyNo === null || Math.abs(netEdgeBuyNo) < 0.003)
  ) {
    if (!noTradeReasons.includes('SPREAD_TOO_WIDE') && !noTradeReasons.includes('INSUFFICIENT_DEPTH')) {
      noTradeReasons.push('NEAR_FAIR');
    }
  }

  if (netEdgeBuyYes !== null && netEdgeBuyYes <= 0 &&
      netEdgeSellYes !== null && netEdgeSellYes <= 0 &&
      (netEdgeBuyNo === null || netEdgeBuyNo <= 0)) {
    if (!noTradeReasons.includes('NEAR_FAIR')) noTradeReasons.push('NO_EDGE');
  }

  return {
    buyYes, sellHeldYes, buyNo,
    netEdgeBuyYes, netEdgeSellYes, netEdgeBuyNo,
    bookAgeMs,
    noTradeReasons,
  };
}
