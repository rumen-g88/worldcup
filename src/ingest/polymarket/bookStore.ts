import type { L2Book, OrderBookEntry, PolymarketWsBookEntry } from '../../types/index.js';
import { config } from '../../config.js';

const store = new Map<string, L2Book>();

// ---------------------------------------------------------------------------
// Depth helper
// Assumption: size = number of shares; each settles at $1 if YES wins.
// USD depth at a given price level = shares × rawPrice (cost to acquire those shares).
// This is isolated here so the assumption is easy to change if Polymarket's
// field semantics differ from our understanding.
// ---------------------------------------------------------------------------
export function calcDepthUsd(entries: OrderBookEntry[], bestRawPrice: number): number {
  return entries
    .filter((e) => e.price === bestRawPrice)
    .reduce((sum, e) => sum + e.size, 0) * bestRawPrice;
}

// ---------------------------------------------------------------------------
// Parse raw Polymarket WS book entries into sorted OrderBookEntry[]
// ---------------------------------------------------------------------------
export function parseEntries(raw: PolymarketWsBookEntry[]): OrderBookEntry[] {
  return raw
    .map((e) => ({ price: parseFloat(e.price), size: parseFloat(e.size) }))
    .filter((e) => !isNaN(e.price) && !isNaN(e.size) && e.size > 0);
}

// ---------------------------------------------------------------------------
// Build / update an L2Book from a full book snapshot message
// ---------------------------------------------------------------------------
export function applyBookSnapshot(
  tokenId: string,
  rawBids: PolymarketWsBookEntry[],
  rawAsks: PolymarketWsBookEntry[],
  exchangeTs: number | null,
): L2Book {
  const receivedTs = Date.now();

  const bids = parseEntries(rawBids).sort((a, b) => b.price - a.price);
  const asks = parseEntries(rawAsks).sort((a, b) => a.price - b.price);

  // Best bid = highest bid price; best ask = lowest ask price.
  // Never assume bids[0] / asks[0] — sort explicitly above.
  const bestBidRaw = bids[0]?.price ?? null;
  const bestAskRaw = asks[0]?.price ?? null;

  const book: L2Book = {
    tokenId,
    bids,
    asks,
    bestBid: bestBidRaw !== null ? bestBidRaw : null,
    bestAsk: bestAskRaw !== null ? bestAskRaw : null,
    bidDepthUsd: bestBidRaw !== null ? calcDepthUsd(bids, bestBidRaw) : 0,
    askDepthUsd: bestAskRaw !== null ? calcDepthUsd(asks, bestAskRaw) : 0,
    lastUpdateTs: exchangeTs,
    receivedTs,
    stale: false,
  };

  store.set(tokenId, book);
  return book;
}

// ---------------------------------------------------------------------------
// Apply a price_change (update a single level on one side)
// ---------------------------------------------------------------------------
export function applyPriceChange(
  tokenId: string,
  side: 'BUY' | 'SELL',
  rawPrice: string,
  rawSize: string,
  exchangeTs: number | null,
): L2Book | null {
  const existing = store.get(tokenId);
  if (!existing) return null;

  const price = parseFloat(rawPrice);
  const size = parseFloat(rawSize);
  if (isNaN(price) || isNaN(size)) return null;

  const receivedTs = Date.now();

  let bids = [...existing.bids];
  let asks = [...existing.asks];

  if (side === 'BUY') {
    // Update or remove bid level
    bids = bids.filter((e) => e.price !== price);
    if (size > 0) bids.push({ price, size });
    bids.sort((a, b) => b.price - a.price);
  } else {
    asks = asks.filter((e) => e.price !== price);
    if (size > 0) asks.push({ price, size });
    asks.sort((a, b) => a.price - b.price);
  }

  const bestBidRaw = bids[0]?.price ?? null;
  const bestAskRaw = asks[0]?.price ?? null;

  const updated: L2Book = {
    tokenId,
    bids,
    asks,
    bestBid: bestBidRaw,
    bestAsk: bestAskRaw,
    bidDepthUsd: bestBidRaw !== null ? calcDepthUsd(bids, bestBidRaw) : 0,
    askDepthUsd: bestAskRaw !== null ? calcDepthUsd(asks, bestAskRaw) : 0,
    lastUpdateTs: exchangeTs ?? existing.lastUpdateTs,
    receivedTs,
    stale: false,
  };

  store.set(tokenId, updated);
  return updated;
}

// ---------------------------------------------------------------------------
// Accessors
// ---------------------------------------------------------------------------

export function getBook(tokenId: string): L2Book | null {
  return store.get(tokenId) ?? null;
}

export function getAllBooks(): Map<string, L2Book> {
  return store;
}

export function markAllStale(): void {
  for (const [tokenId, book] of store) {
    store.set(tokenId, { ...book, stale: true });
  }
}

export function getBookAgeMs(book: L2Book): number {
  return Date.now() - book.receivedTs;
}

export function isBookFresh(book: L2Book): boolean {
  return !book.stale && getBookAgeMs(book) <= config.MAX_BOOK_AGE_MS;
}
