import type { ResultSetHeader } from 'mysql2';
import { getPool } from '../connection.js';
import type { L2Book } from '../../types/index.js';

export async function saveBookSnapshot(book: L2Book): Promise<number> {
  const pool = getPool();
  const [result] = await pool.execute<ResultSetHeader>(
    `INSERT INTO book_snapshots
       (token_id, taken_at, best_bid, best_ask, bid_depth_json, ask_depth_json, book_age_ms)
     VALUES (?, NOW(3), ?, ?, ?, ?, ?)`,
    [
      book.tokenId,
      book.bestBid,
      book.bestAsk,
      JSON.stringify(book.bids.slice(0, 10)),
      JSON.stringify(book.asks.slice(0, 10)),
      book.stale ? 99999 : Date.now() - book.receivedTs,
    ],
  );
  return result.insertId;
}
