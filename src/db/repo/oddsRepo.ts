import type { ResultSetHeader } from 'mysql2';
import { getPool } from '../connection.js';
import type { MatchOdds } from '../../types/index.js';

export async function saveOddsSnapshot(odds: MatchOdds, rawJson: unknown): Promise<void> {
  const pool = getPool();
  await pool.execute<ResultSetHeader>(
    `INSERT INTO odds_snapshots
       (fixture_id, provider, taken_at, home_dec, draw_dec, away_dec, p_home, p_draw, p_away, is_live, raw_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      odds.fixtureId,
      odds.provider,
      odds.takenAt,
      odds.homeDec,
      odds.drawDec,
      odds.awayDec,
      odds.pHome,
      odds.pDraw,
      odds.pAway,
      odds.isLive ? 1 : 0,
      JSON.stringify(rawJson),
    ],
  );
}
