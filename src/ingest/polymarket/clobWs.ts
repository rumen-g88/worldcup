import WebSocket from 'ws';
import { config } from '../../config.js';
import { bus } from '../../bus/eventBus.js';
import { healthState } from '../../api/routes/health.js';
import {
  applyBookSnapshot,
  applyPriceChange,
  markAllStale,
  getBook,
  isBookFresh,
  getBookAgeMs,
} from './bookStore.js';
import { fetchAllBooksRest } from './clobRest.js';
import { saveBookSnapshot } from '../../db/repo/booksRepo.js';
import type { PolymarketWsMessage } from '../../types/index.js';

let ws: WebSocket | null = null;
let tokenIds: string[] = [];
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let watchdogTimer: ReturnType<typeof setTimeout> | null = null;

// ---------------------------------------------------------------------------
// WebSocket connection
// ---------------------------------------------------------------------------

function subscribe(): void {
  if (tokenIds.length === 0) return;
  ws?.send(
    JSON.stringify({
      type: 'market',
      assets_ids: tokenIds,
      custom_feature_enabled: true,
    }),
  );
}

function parseTs(raw: string | undefined): number | null {
  if (!raw) return null;
  const n = parseInt(raw, 10);
  return isNaN(n) ? null : n;
}

function handleMessage(raw: WebSocket.RawData): void {
  let messages: PolymarketWsMessage[];
  try {
    const parsed: unknown = JSON.parse(raw.toString());
    messages = Array.isArray(parsed) ? (parsed as PolymarketWsMessage[]) : [parsed as PolymarketWsMessage];
  } catch {
    return;
  }

  for (const msg of messages) {
    const type = msg.event_type ?? msg.type;
    const tokenId = msg.asset_id;
    if (!tokenId) continue;

    if (type === 'book' && msg.bids && msg.asks) {
      const book = applyBookSnapshot(tokenId, msg.bids, msg.asks, parseTs(msg.timestamp));
      healthState.lastPolymarketBookMs = Date.now();
      healthState.wsConnected = true;

      // Fire-and-forget DB write
      saveBookSnapshot(book).catch(() => undefined);

      bus.emit('bookUpdate', {
        tokenId,
        bestBid: book.bestBid ?? 0,
        bestAsk: book.bestAsk ?? 0,
        bookAgeMs: getBookAgeMs(book),
      });
    } else if (type === 'price_change' && msg.side && msg.price && msg.size) {
      const book = applyPriceChange(tokenId, msg.side, msg.price, msg.size, parseTs(msg.timestamp));
      if (book) {
        healthState.lastPolymarketBookMs = Date.now();
        bus.emit('bookUpdate', {
          tokenId,
          bestBid: book.bestBid ?? 0,
          bestAsk: book.bestAsk ?? 0,
          bookAgeMs: getBookAgeMs(book),
        });
      }
    }
  }
}

function connect(): void {
  if (ws) {
    ws.removeAllListeners();
    ws.terminate();
  }

  ws = new WebSocket(config.POLYMARKET_WS_URL);

  ws.on('open', () => {
    console.log('[clobWs] connected');
    healthState.wsConnected = true;
    subscribe();
    startWatchdog();
  });

  ws.on('message', handleMessage);

  ws.on('error', (err) => {
    console.warn('[clobWs] error:', err.message);
  });

  ws.on('close', () => {
    console.warn('[clobWs] disconnected — marking books stale, reconnecting in 3s');
    healthState.wsConnected = false;
    markAllStale();
    stopWatchdog();
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connect, 3000);
  });
}

// ---------------------------------------------------------------------------
// REST watchdog — every POLYMARKET_REST_WATCHDOG_MS
// Compares REST top-of-book to WS book; logs BOOK_DESYNC if they diverge
// ---------------------------------------------------------------------------

function startWatchdog(): void {
  stopWatchdog();
  watchdogTimer = setInterval(async () => {
    if (tokenIds.length === 0) return;

    // Fetch a few REST snapshots to compare
    const sample = tokenIds.slice(0, 5);
    const before = sample.map((id) => getBook(id)?.bestBid);

    await fetchAllBooksRest(sample);

    for (let i = 0; i < sample.length; i++) {
      const id = sample[i];
      if (!id) continue;
      const book = getBook(id);
      if (!book || !isBookFresh(book)) continue;
      const oldBid = before[i];
      const newBid = book.bestBid;
      if (oldBid !== undefined && newBid !== null && Math.abs((oldBid ?? 0) - newBid) > 0.01) {
        console.warn(`[clobWs] BOOK_DESYNC on ${id}: WS=${oldBid} REST=${newBid}`);
        healthState.bookDesyncs++;
      }
    }
  }, config.POLYMARKET_REST_WATCHDOG_MS);
}

function stopWatchdog(): void {
  if (watchdogTimer) {
    clearInterval(watchdogTimer);
    watchdogTimer = null;
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export function startPolymarketWs(trackedTokenIds: string[]): void {
  tokenIds = trackedTokenIds;
  console.log(`[clobWs] starting with ${tokenIds.length} token IDs`);
  connect();
}

export function addTokenIds(ids: string[]): void {
  const newIds = ids.filter((id) => !tokenIds.includes(id));
  if (newIds.length === 0) return;
  tokenIds = [...tokenIds, ...newIds];
  subscribe();
}

export function stopPolymarketWs(): void {
  stopWatchdog();
  if (ws) {
    ws.removeAllListeners();
    ws.close();
    ws = null;
  }
}
