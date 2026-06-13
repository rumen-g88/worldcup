"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.startPolymarketWs = startPolymarketWs;
exports.addTokenIds = addTokenIds;
exports.stopPolymarketWs = stopPolymarketWs;
const ws_1 = __importDefault(require("ws"));
const config_js_1 = require("../../config.js");
const eventBus_js_1 = require("../../bus/eventBus.js");
const health_js_1 = require("../../api/routes/health.js");
const bookStore_js_1 = require("./bookStore.js");
const clobRest_js_1 = require("./clobRest.js");
const booksRepo_js_1 = require("../../db/repo/booksRepo.js");
let ws = null;
let tokenIds = [];
let reconnectTimer = null;
let watchdogTimer = null;
// ---------------------------------------------------------------------------
// WebSocket connection
// ---------------------------------------------------------------------------
function subscribe() {
    if (tokenIds.length === 0)
        return;
    ws?.send(JSON.stringify({
        type: 'market',
        assets_ids: tokenIds,
        custom_feature_enabled: true,
    }));
}
function parseTs(raw) {
    if (!raw)
        return null;
    const n = parseInt(raw, 10);
    return isNaN(n) ? null : n;
}
function handleMessage(raw) {
    let messages;
    try {
        const parsed = JSON.parse(raw.toString());
        messages = Array.isArray(parsed) ? parsed : [parsed];
    }
    catch {
        return;
    }
    for (const msg of messages) {
        const type = msg.event_type ?? msg.type;
        const tokenId = msg.asset_id;
        if (!tokenId)
            continue;
        if (type === 'book' && msg.bids && msg.asks) {
            const book = (0, bookStore_js_1.applyBookSnapshot)(tokenId, msg.bids, msg.asks, parseTs(msg.timestamp));
            health_js_1.healthState.lastPolymarketBookMs = Date.now();
            health_js_1.healthState.wsConnected = true;
            // Fire-and-forget DB write
            (0, booksRepo_js_1.saveBookSnapshot)(book).catch(() => undefined);
            eventBus_js_1.bus.emit('bookUpdate', {
                tokenId,
                bestBid: book.bestBid ?? 0,
                bestAsk: book.bestAsk ?? 0,
                bookAgeMs: (0, bookStore_js_1.getBookAgeMs)(book),
            });
        }
        else if (type === 'price_change' && msg.side && msg.price && msg.size) {
            const book = (0, bookStore_js_1.applyPriceChange)(tokenId, msg.side, msg.price, msg.size, parseTs(msg.timestamp));
            if (book) {
                health_js_1.healthState.lastPolymarketBookMs = Date.now();
                eventBus_js_1.bus.emit('bookUpdate', {
                    tokenId,
                    bestBid: book.bestBid ?? 0,
                    bestAsk: book.bestAsk ?? 0,
                    bookAgeMs: (0, bookStore_js_1.getBookAgeMs)(book),
                });
            }
        }
    }
}
function connect() {
    if (ws) {
        ws.removeAllListeners();
        ws.terminate();
    }
    ws = new ws_1.default(config_js_1.config.POLYMARKET_WS_URL);
    ws.on('open', () => {
        console.log('[clobWs] connected');
        health_js_1.healthState.wsConnected = true;
        subscribe();
        startWatchdog();
    });
    ws.on('message', handleMessage);
    ws.on('error', (err) => {
        console.warn('[clobWs] error:', err.message);
    });
    ws.on('close', () => {
        console.warn('[clobWs] disconnected — marking books stale, reconnecting in 3s');
        health_js_1.healthState.wsConnected = false;
        (0, bookStore_js_1.markAllStale)();
        stopWatchdog();
        if (reconnectTimer)
            clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(connect, 3000);
    });
}
// ---------------------------------------------------------------------------
// REST watchdog — every POLYMARKET_REST_WATCHDOG_MS
// Compares REST top-of-book to WS book; logs BOOK_DESYNC if they diverge
// ---------------------------------------------------------------------------
function startWatchdog() {
    stopWatchdog();
    watchdogTimer = setInterval(async () => {
        if (tokenIds.length === 0)
            return;
        // Fetch a few REST snapshots to compare
        const sample = tokenIds.slice(0, 5);
        const before = sample.map((id) => (0, bookStore_js_1.getBook)(id)?.bestBid);
        await (0, clobRest_js_1.fetchAllBooksRest)(sample);
        for (let i = 0; i < sample.length; i++) {
            const id = sample[i];
            if (!id)
                continue;
            const book = (0, bookStore_js_1.getBook)(id);
            if (!book || !(0, bookStore_js_1.isBookFresh)(book))
                continue;
            const oldBid = before[i];
            const newBid = book.bestBid;
            if (oldBid !== undefined && newBid !== null && Math.abs((oldBid ?? 0) - newBid) > 0.01) {
                console.warn(`[clobWs] BOOK_DESYNC on ${id}: WS=${oldBid} REST=${newBid}`);
                health_js_1.healthState.bookDesyncs++;
            }
        }
    }, config_js_1.config.POLYMARKET_REST_WATCHDOG_MS);
}
function stopWatchdog() {
    if (watchdogTimer) {
        clearInterval(watchdogTimer);
        watchdogTimer = null;
    }
}
// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------
function startPolymarketWs(trackedTokenIds) {
    tokenIds = trackedTokenIds;
    console.log(`[clobWs] starting with ${tokenIds.length} token IDs`);
    connect();
}
function addTokenIds(ids) {
    const newIds = ids.filter((id) => !tokenIds.includes(id));
    if (newIds.length === 0)
        return;
    tokenIds = [...tokenIds, ...newIds];
    subscribe();
}
function stopPolymarketWs() {
    stopWatchdog();
    if (ws) {
        ws.removeAllListeners();
        ws.close();
        ws = null;
    }
}
