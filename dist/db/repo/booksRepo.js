"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.saveBookSnapshot = saveBookSnapshot;
const connection_js_1 = require("../connection.js");
async function saveBookSnapshot(book) {
    const pool = (0, connection_js_1.getPool)();
    const [result] = await pool.execute(`INSERT INTO book_snapshots
       (token_id, taken_at, best_bid, best_ask, bid_depth_json, ask_depth_json, book_age_ms)
     VALUES (?, NOW(3), ?, ?, ?, ?, ?)`, [
        book.tokenId,
        book.bestBid,
        book.bestAsk,
        JSON.stringify(book.bids.slice(0, 10)),
        JSON.stringify(book.asks.slice(0, 10)),
        book.stale ? 99999 : Date.now() - book.receivedTs,
    ]);
    return result.insertId;
}
