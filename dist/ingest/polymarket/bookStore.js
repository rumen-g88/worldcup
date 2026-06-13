"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.calcDepthUsd = calcDepthUsd;
exports.parseEntries = parseEntries;
exports.applyBookSnapshot = applyBookSnapshot;
exports.applyPriceChange = applyPriceChange;
exports.getBook = getBook;
exports.getAllBooks = getAllBooks;
exports.markAllStale = markAllStale;
exports.getBookAgeMs = getBookAgeMs;
exports.isBookFresh = isBookFresh;
const config_js_1 = require("../../config.js");
const store = new Map();
// ---------------------------------------------------------------------------
// Depth helper
// Assumption: size = number of shares; each settles at $1 if YES wins.
// USD depth at a given price level = shares × rawPrice (cost to acquire those shares).
// This is isolated here so the assumption is easy to change if Polymarket's
// field semantics differ from our understanding.
// ---------------------------------------------------------------------------
function calcDepthUsd(entries, bestRawPrice) {
    return entries
        .filter((e) => e.price === bestRawPrice)
        .reduce((sum, e) => sum + e.size, 0) * bestRawPrice;
}
// ---------------------------------------------------------------------------
// Parse raw Polymarket WS book entries into sorted OrderBookEntry[]
// ---------------------------------------------------------------------------
function parseEntries(raw) {
    return raw
        .map((e) => ({ price: parseFloat(e.price), size: parseFloat(e.size) }))
        .filter((e) => !isNaN(e.price) && !isNaN(e.size) && e.size > 0);
}
// ---------------------------------------------------------------------------
// Build / update an L2Book from a full book snapshot message
// ---------------------------------------------------------------------------
function applyBookSnapshot(tokenId, rawBids, rawAsks, exchangeTs) {
    const receivedTs = Date.now();
    const bids = parseEntries(rawBids).sort((a, b) => b.price - a.price);
    const asks = parseEntries(rawAsks).sort((a, b) => a.price - b.price);
    // Best bid = highest bid price; best ask = lowest ask price.
    // Never assume bids[0] / asks[0] — sort explicitly above.
    const bestBidRaw = bids[0]?.price ?? null;
    const bestAskRaw = asks[0]?.price ?? null;
    const book = {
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
function applyPriceChange(tokenId, side, rawPrice, rawSize, exchangeTs) {
    const existing = store.get(tokenId);
    if (!existing)
        return null;
    const price = parseFloat(rawPrice);
    const size = parseFloat(rawSize);
    if (isNaN(price) || isNaN(size))
        return null;
    const receivedTs = Date.now();
    let bids = [...existing.bids];
    let asks = [...existing.asks];
    if (side === 'BUY') {
        // Update or remove bid level
        bids = bids.filter((e) => e.price !== price);
        if (size > 0)
            bids.push({ price, size });
        bids.sort((a, b) => b.price - a.price);
    }
    else {
        asks = asks.filter((e) => e.price !== price);
        if (size > 0)
            asks.push({ price, size });
        asks.sort((a, b) => a.price - b.price);
    }
    const bestBidRaw = bids[0]?.price ?? null;
    const bestAskRaw = asks[0]?.price ?? null;
    const updated = {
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
function getBook(tokenId) {
    return store.get(tokenId) ?? null;
}
function getAllBooks() {
    return store;
}
function markAllStale() {
    for (const [tokenId, book] of store) {
        store.set(tokenId, { ...book, stale: true });
    }
}
function getBookAgeMs(book) {
    return Date.now() - book.receivedTs;
}
function isBookFresh(book) {
    return !book.stale && getBookAgeMs(book) <= config_js_1.config.MAX_BOOK_AGE_MS;
}
