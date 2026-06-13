import { describe, it, expect } from 'vitest';
import { calcVwap, computeNetEdge } from './netEdge.js';
import type { L2Book, OrderBookEntry } from '../types/index.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeBook(
  bids: OrderBookEntry[],
  asks: OrderBookEntry[],
  ageMs = 0,
): L2Book {
  const sortedBids = [...bids].sort((a, b) => b.price - a.price);
  const sortedAsks = [...asks].sort((a, b) => a.price - b.price);
  const receivedTs = Date.now() - ageMs;
  return {
    tokenId: 'test',
    bids: sortedBids,
    asks: sortedAsks,
    bestBid: sortedBids[0]?.price ?? null,
    bestAsk: sortedAsks[0]?.price ?? null,
    bidDepthUsd: 0,
    askDepthUsd: 0,
    lastUpdateTs: null,
    receivedTs,
    stale: false,
  };
}

// ---------------------------------------------------------------------------
// calcVwap — normal fill
// ---------------------------------------------------------------------------

describe('calcVwap', () => {
  it('fills exactly at single level if sufficient depth', () => {
    const book = makeBook(
      [],
      [{ price: 0.50, size: 1000 }], // 1000 shares @ 0.50 = $500 depth
    );
    const result = calcVwap(book, 'buy', 200, 0.01, 10);
    expect(result).not.toBeNull();
    expect(result!.vwapFill).toBeCloseTo(0.50, 6);
    expect(result!.usdTotal).toBeCloseTo(200, 6);
    expect(result!.fillable).toBe(true);
    expect(result!.slippageTicks).toBe(0);
  });

  it('computes correct VWAP across two levels', () => {
    // Level 1: 200 shares @ 0.50 = $100
    // Level 2: 200 shares @ 0.51 = $102
    // Total: 400 shares, $202 — fill $200 → partial level 2
    // Shares at level 2: 100/0.51 ≈ 196.08
    // Total shares: 200 + 100/0.51 = 396.08
    // VWAP = 200 / 396.08 ≈ 0.5049
    const book = makeBook(
      [],
      [
        { price: 0.50, size: 200 },
        { price: 0.51, size: 200 },
      ],
    );
    const result = calcVwap(book, 'buy', 200, 0.01, 10);
    expect(result).not.toBeNull();
    expect(result!.fillable).toBe(true);
    // VWAP should be between 0.50 and 0.51
    expect(result!.vwapFill).toBeGreaterThan(0.50);
    expect(result!.vwapFill).toBeLessThan(0.51);
    expect(result!.usdTotal).toBeCloseTo(200, 1);
  });

  it('marks unfillable when insufficient depth', () => {
    // Only $50 of depth — can't fill $200
    const book = makeBook([], [{ price: 0.50, size: 100 }]);
    const result = calcVwap(book, 'buy', 200, 0.01, 10);
    expect(result).not.toBeNull();
    expect(result!.fillable).toBe(false);
    expect(result!.noFillReason).toBe('INSUFFICIENT_DEPTH');
  });

  it('marks unfillable when slippage too wide', () => {
    // 5 ticks of slippage at 0.01 tick = 0.05
    const book = makeBook(
      [],
      [
        { price: 0.50, size: 10 }, // $5
        { price: 0.55, size: 5000 }, // fills remainder but high slippage
      ],
    );
    // With maxSlippageTicks=3: slippage = |0.55 - 0.50| / 0.01 = 5 > 3
    const result = calcVwap(book, 'buy', 200, 0.01, 3);
    expect(result).not.toBeNull();
    expect(result!.fillable).toBe(false);
    expect(result!.noFillReason).toBe('SPREAD_TOO_WIDE');
  });

  it('returns null for empty book', () => {
    const book = makeBook([], []);
    expect(calcVwap(book, 'buy', 200, 0.01, 10)).toBeNull();
  });

  it('walks bid side for sell', () => {
    const book = makeBook(
      [{ price: 0.60, size: 1000 }], // bids
      [],
    );
    const result = calcVwap(book, 'sell', 200, 0.01, 10);
    expect(result).not.toBeNull();
    expect(result!.vwapFill).toBeCloseTo(0.60, 6);
    expect(result!.fillable).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// computeNetEdge
// ---------------------------------------------------------------------------

describe('computeNetEdge', () => {
  it('returns STALE_BOOK and nulls when book is null', () => {
    const result = computeNetEdge(null, null, 0.6, 0.01);
    expect(result.noTradeReasons).toContain('STALE_BOOK');
    expect(result.netEdgeBuyYes).toBeNull();
    expect(result.netEdgeSellYes).toBeNull();
    expect(result.netEdgeBuyNo).toBeNull();
  });

  it('returns STALE_BOOK when book is too old', () => {
    const staleBook = makeBook(
      [{ price: 0.55, size: 1000 }],
      [{ price: 0.60, size: 1000 }],
      100_000, // 100 seconds old — well beyond MAX_BOOK_AGE_MS=5000
    );
    const result = computeNetEdge(staleBook, null, 0.70, 0.01);
    expect(result.noTradeReasons).toContain('STALE_BOOK');
  });

  it('computes positive netEdgeBuyYes when fair > vwapAsk', () => {
    // Fair = 0.75, bestAsk = 0.60, fee = 0 (default)
    // netEdgeBuyYes = 0.75 - 0.60 - 0 = 0.15
    const book = makeBook(
      [{ price: 0.55, size: 1000 }],
      [{ price: 0.60, size: 1000 }],
    );
    const result = computeNetEdge(book, null, 0.75, 0.01);
    expect(result.netEdgeBuyYes).not.toBeNull();
    expect(result.netEdgeBuyYes!).toBeGreaterThan(0.10);
  });

  it('computes positive netEdgeSellYes when vwapBid > fair', () => {
    // Fair = 0.45, bestBid = 0.60
    // netEdgeSellYes = 0.60 - 0.45 - 0 = 0.15
    const book = makeBook(
      [{ price: 0.60, size: 1000 }],
      [{ price: 0.65, size: 1000 }],
    );
    const result = computeNetEdge(book, null, 0.45, 0.01);
    expect(result.netEdgeSellYes).not.toBeNull();
    expect(result.netEdgeSellYes!).toBeGreaterThan(0.10);
  });

  it('computes netEdgeBuyNo from NO token book independently', () => {
    // fair (YES) = 0.60 → implied NO fair = 0.40
    // NO ask = 0.30 → netEdgeBuyNo = 0.40 - 0.30 - 0 = 0.10
    const yesBook = makeBook(
      [{ price: 0.55, size: 1000 }],
      [{ price: 0.65, size: 1000 }],
    );
    const noBook = makeBook(
      [{ price: 0.25, size: 1000 }],
      [{ price: 0.30, size: 1000 }],
    );
    const result = computeNetEdge(yesBook, noBook, 0.60, 0.01);
    expect(result.netEdgeBuyNo).not.toBeNull();
    expect(result.netEdgeBuyNo!).toBeCloseTo(0.10, 2);
  });

  it('marks NEAR_FAIR when all edges < 0.003', () => {
    // fair = 0.60, bestAsk ≈ 0.60, bestBid ≈ 0.60 → trivial edge
    const book = makeBook(
      [{ price: 0.598, size: 1000 }],
      [{ price: 0.602, size: 1000 }],
    );
    const result = computeNetEdge(book, null, 0.600, 0.01);
    expect(result.noTradeReasons).toContain('NEAR_FAIR');
  });

  it('does not use 1-YesMid as NO book price', () => {
    // If NO book is null, netEdgeBuyNo should be null (not derived from YES mid)
    const yesBook = makeBook(
      [{ price: 0.55, size: 1000 }],
      [{ price: 0.65, size: 1000 }],
    );
    const result = computeNetEdge(yesBook, null, 0.75, 0.01);
    expect(result.netEdgeBuyNo).toBeNull();
  });
});
