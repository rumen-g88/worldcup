/**
 * Daily ratings refit job.
 *
 * Fetches recent odds snapshots from the DB, builds FitInput rows,
 * runs fitTeamRatings, validates the MAE gate, and applies the result.
 *
 * Also runs immediately at boot if no ratings are loaded.
 * Can be triggered manually via POST /ratings/refit (not exposed to end-users).
 */

import cron from 'node-cron';
import type { RowDataPacket } from 'mysql2';
import { getPool } from '../db/connection.js';
import { fitTeamRatings } from '../model/ratings/fitRatings.js';
import type { FitInput } from '../model/ratings/fitRatings.js';
import { applyFitResult, getAllRatings } from '../model/ratings/ratingsStore.js';

// ---------------------------------------------------------------------------
// Build FitInput from the odds_snapshots table
// ---------------------------------------------------------------------------

interface OddsSnapshotRow {
  fixture_id: number;
  home_team_id: number | null;
  away_team_id: number | null;
  p_home: number;
  p_draw: number;
  p_away: number;
  is_live: number;
}

async function buildFitInputs(): Promise<{ inputs: FitInput[]; teamIds: number[] }> {
  const pool = getPool();
  const [rows] = await pool.query<(OddsSnapshotRow & RowDataPacket)[]>(
    `SELECT os.fixture_id,
            f.home_team_id,
            f.away_team_id,
            os.p_home,
            os.p_draw,
            os.p_away,
            os.is_live
     FROM odds_snapshots os
     JOIN fixtures f ON f.id = os.fixture_id
     WHERE os.p_home > 0 AND os.p_draw > 0 AND os.p_away > 0
       AND os.is_live = 0
       AND f.home_team_id IS NOT NULL
       AND f.away_team_id IS NOT NULL
     ORDER BY os.taken_at DESC`,
  );

  const seen = new Set<string>();
  const inputs: FitInput[] = [];
  const teamIdSet = new Set<number>();

  for (const row of rows) {
    if (!row.home_team_id || !row.away_team_id) continue;
    const key = `${row.home_team_id}-${row.away_team_id}`;
    if (seen.has(key)) continue; // use most-recent odds per fixture pair
    seen.add(key);

    inputs.push({
      homeTeamId: row.home_team_id,
      awayTeamId: row.away_team_id,
      pHome: Number(row.p_home),
      pDraw: Number(row.p_draw),
      pAway: Number(row.p_away),
      isNeutral: true, // WC matches are on neutral ground
    });
    teamIdSet.add(row.home_team_id);
    teamIdSet.add(row.away_team_id);
  }

  return { inputs, teamIds: [...teamIdSet] };
}

// ---------------------------------------------------------------------------
// Run the refit
// ---------------------------------------------------------------------------

export async function runRatingsFit(): Promise<void> {
  console.log('[ratingsRefitJob] starting fit...');

  const { inputs, teamIds } = await buildFitInputs();
  if (inputs.length < 10) {
    console.warn(`[ratingsRefitJob] insufficient data (${inputs.length} fixtures) — skipping fit`);
    return;
  }

  try {
    const result = fitTeamRatings(inputs, teamIds);

    if (!result.passed) {
      console.warn(
        `[ratingsRefitJob] RATINGS_FIT_DEGRADED — MAE gate failed (${result.maeCheck.toFixed(4)} > 0.02). Keeping previous ratings.`,
      );
      return;
    }

    await applyFitResult(result, true);
    console.log(
      `[ratingsRefitJob] fit complete. version=${result.modelVersion} loss=${result.fitLoss.toFixed(4)} ` +
      `nFixtures=${result.nFixtures} mae=${result.maeCheck.toFixed(4)}`,
    );
  } catch (err) {
    console.error('[ratingsRefitJob] fit error:', (err as Error).message);
  }
}

// ---------------------------------------------------------------------------
// Scheduler
// ---------------------------------------------------------------------------

let task: cron.ScheduledTask | null = null;

export function startRatingsRefitJob(): void {
  // Run daily at 03:00 UTC and after every completed matchday
  task = cron.schedule('0 3 * * *', () => {
    void runRatingsFit();
  });
  console.log('[ratingsRefitJob] scheduled — daily at 03:00 UTC');
}

export function stopRatingsRefitJob(): void {
  task?.stop();
  task = null;
}
