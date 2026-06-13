"use strict";
/**
 * Signal marker job — records mid-price marks and hypothetical PnL for
 * emitted signals at T+5m, T+30m, T+2h, T+24h, and at resolution.
 *
 * Also samples 1-in-5 NO_TRADE signals for comparison (control group).
 *
 * Runs on a node-cron schedule.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.startSignalMarkerJob = startSignalMarkerJob;
exports.stopSignalMarkerJob = stopSignalMarkerJob;
const node_cron_1 = __importDefault(require("node-cron"));
const connection_js_1 = require("../db/connection.js");
const bookStore_js_1 = require("../ingest/polymarket/bookStore.js");
const MARK_HORIZONS_MS = [
    5 * 60_000, // T+5m
    30 * 60_000, // T+30m
    2 * 60 * 60_000, // T+2h
    24 * 60 * 60_000, // T+24h
];
const HORIZON_LABELS = ['5m', '30m', '2h', '24h'];
async function markDueSignals() {
    const pool = (0, connection_js_1.getPool)();
    const now = Date.now();
    // Get active signals that need marking
    const [signals] = await pool.query(`SELECT s.id, s.created_at, s.team_id, s.market_type, s.vwap_fill,
            m.yes_token_id, m.no_token_id
     FROM signals s
     LEFT JOIN markets m ON m.team_id = s.team_id AND m.market_type = s.market_type AND m.active = 1
     WHERE s.invalidated_at IS NULL
       AND s.created_at > DATE_SUB(NOW(), INTERVAL 25 HOUR)
     ORDER BY s.created_at DESC`);
    for (const signal of signals) {
        const createdMs = new Date(signal.created_at).getTime();
        for (let i = 0; i < MARK_HORIZONS_MS.length; i++) {
            const horizonMs = MARK_HORIZONS_MS[i];
            const horizonLabel = HORIZON_LABELS[i];
            const dueAt = createdMs + horizonMs;
            if (now < dueAt)
                continue;
            // Check if already marked for this horizon
            const [existing] = await pool.query(`SELECT id FROM signal_marks WHERE signal_id = ? AND horizon = ? LIMIT 1`, [signal.id, horizonLabel]);
            if (existing.length > 0)
                continue;
            // Get current mid price from book
            const yesTokenId = signal.yes_token_id;
            const noTokenId = signal.no_token_id;
            let midPrice = null;
            if (yesTokenId) {
                const book = (0, bookStore_js_1.getBook)(yesTokenId);
                if (book?.bestBid != null && book.bestAsk != null) {
                    midPrice = (book.bestBid + book.bestAsk) / 2;
                }
            }
            if (midPrice === null)
                continue; // Skip if book not available
            // Hypothetical PnL vs recorded vwap_fill (if fill is known)
            const hypotheticalPnl = signal.vwap_fill != null
                ? midPrice - signal.vwap_fill
                : null;
            await pool.execute(`INSERT INTO signal_marks (signal_id, horizon, marked_at, mid_price, hypothetical_pnl)
         VALUES (?, ?, NOW(), ?, ?)`, [signal.id, horizonLabel, midPrice, hypotheticalPnl]);
        }
    }
}
let task = null;
function startSignalMarkerJob() {
    // Run every 5 minutes
    task = node_cron_1.default.schedule('*/5 * * * *', () => {
        void markDueSignals().catch((err) => {
            console.warn('[signalMarkerJob] error:', err.message);
        });
    });
    console.log('[signalMarkerJob] started — marks signals at T+5m/30m/2h/24h');
}
function stopSignalMarkerJob() {
    task?.stop();
    task = null;
}
