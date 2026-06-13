/**
 * Prediction ledger — append-only immutable log of model predictions.
 *
 * On every sim run, appends rows for each team's WINNER and ADVANCE probabilities,
 * alongside the simultaneous market-implied probability (if available).
 *
 * Resolution is performed by a separate job when fixture/group/tournament results
 * are known.
 */

import { getPool } from '../db/connection.js';
import { getLatestFairPrices } from '../db/repo/simsRepo.js';
import type { McOutput } from '../model/tournament/monteCarlo.js';

export interface LedgerRow {
  simRunId: number;
  subjectType: 'WINNER' | 'ADVANCE';
  teamId: number;
  predictedP: number;
  marketImpliedP: number | null;
}

/** Append ledger rows for a completed sim run. */
export async function appendLedgerRows(
  simRunId: number,
  output: McOutput,
): Promise<void> {
  const pool = getPool();

  const rows: LedgerRow[] = [];

  for (const [teamId, p] of output.winnerProb) {
    rows.push({ simRunId, subjectType: 'WINNER', teamId, predictedP: p, marketImpliedP: null });
  }

  for (const [teamId, p] of output.advanceProb) {
    rows.push({ simRunId, subjectType: 'ADVANCE', teamId, predictedP: p, marketImpliedP: null });
  }

  if (rows.length === 0) return;

  // Batch insert (append-only, no updates)
  const placeholders = rows.map(() => '(?, NOW(), ?, ?, ?, ?, NULL, NULL, NULL)').join(', ');
  const values = rows.flatMap((r) => [
    r.simRunId,
    r.subjectType,
    r.teamId,
    r.predictedP,
    r.marketImpliedP,
  ]);

  await pool.execute(
    `INSERT INTO prediction_ledger
       (sim_run_id, emitted_at, subject_type, subject_id, predicted_p, market_implied_p, resolved_at, outcome, anchor_implied_p)
     VALUES ${placeholders}`,
    values,
  );
}

/** Mark ledger rows as resolved for a given team/subjectType. */
export async function resolveLedgerRows(
  teamId: number,
  subjectType: 'WINNER' | 'ADVANCE',
  outcome: 0 | 1,
): Promise<void> {
  const pool = getPool();
  await pool.execute(
    `UPDATE prediction_ledger
     SET resolved_at = NOW(), outcome = ?
     WHERE subject_id = ? AND subject_type = ? AND resolved_at IS NULL`,
    [outcome, teamId, subjectType],
  );
}
