/**
 * Calibration scoring — Brier score, log-loss, and reliability buckets.
 *
 * Operates on resolved prediction_ledger rows.
 *
 * The headline metric: model Brier vs market-implied Brier on the same rows.
 * "Has edge" means model Brier beats market Brier with ≥ 100 resolved rows.
 */

import type { RowDataPacket } from 'mysql2';
import { getPool } from '../db/connection.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type CalibrationVerdict = 'INSUFFICIENT_DATA' | 'MODEL_BETTER' | 'MARKET_BETTER' | 'COMPARABLE';

export interface ReliabilityBucket {
  lower: number;  // bucket lower bound (e.g. 0.0)
  upper: number;  // bucket upper bound (e.g. 0.1)
  count: number;
  predicted: number;  // mean predicted_p in bucket
  realized: number;   // fraction of outcomes = 1
}

export interface CalibrationResult {
  subjectType: 'WINNER' | 'ADVANCE' | 'ALL';
  nResolved: number;
  modelBrier: number | null;
  marketBrier: number | null;
  modelLogLoss: number | null;
  marketLogLoss: number | null;
  reliability: ReliabilityBucket[];
  verdict: CalibrationVerdict;
}

// ---------------------------------------------------------------------------
// Brier score: (p - o)^2, lower is better
// ---------------------------------------------------------------------------

export function brierScore(predictions: number[], outcomes: number[]): number {
  if (predictions.length === 0) return NaN;
  let sum = 0;
  for (let i = 0; i < predictions.length; i++) {
    const diff = (predictions[i] ?? 0) - (outcomes[i] ?? 0);
    sum += diff * diff;
  }
  return sum / predictions.length;
}

// ---------------------------------------------------------------------------
// Log-loss (binary cross-entropy), lower is better
// Clamps predictions to [1e-7, 1-1e-7] to avoid log(0).
// ---------------------------------------------------------------------------

export function logLoss(predictions: number[], outcomes: number[]): number {
  if (predictions.length === 0) return NaN;
  const EPS = 1e-7;
  let sum = 0;
  for (let i = 0; i < predictions.length; i++) {
    const p = Math.max(EPS, Math.min(1 - EPS, predictions[i] ?? EPS));
    const o = outcomes[i] ?? 0;
    sum -= o * Math.log(p) + (1 - o) * Math.log(1 - p);
  }
  return sum / predictions.length;
}

// ---------------------------------------------------------------------------
// Reliability (calibration) buckets
// ---------------------------------------------------------------------------

export function buildReliabilityBuckets(
  predictions: number[],
  outcomes: number[],
  nBuckets = 10,
): ReliabilityBucket[] {
  const buckets: ReliabilityBucket[] = Array.from({ length: nBuckets }, (_, i) => ({
    lower: i / nBuckets,
    upper: (i + 1) / nBuckets,
    count: 0,
    predicted: 0,
    realized: 0,
  }));

  for (let i = 0; i < predictions.length; i++) {
    const p = predictions[i] ?? 0;
    const o = outcomes[i] ?? 0;
    const idx = Math.min(nBuckets - 1, Math.floor(p * nBuckets));
    const bucket = buckets[idx]!;
    bucket.count++;
    bucket.predicted += p;
    bucket.realized += o;
  }

  for (const bucket of buckets) {
    if (bucket.count > 0) {
      bucket.predicted /= bucket.count;
      bucket.realized /= bucket.count;
    }
  }

  return buckets;
}

// ---------------------------------------------------------------------------
// Compute calibration from DB
// ---------------------------------------------------------------------------

interface LedgerDBRow {
  predicted_p: number;
  market_implied_p: number | null;
  outcome: number;
}

export async function computeCalibration(
  subjectType: 'WINNER' | 'ADVANCE' | 'ALL',
): Promise<CalibrationResult> {
  const pool = getPool();
  const whereType = subjectType === 'ALL' ? '' : `AND subject_type = '${subjectType}'`;

  const [rows] = await pool.query<(LedgerDBRow & RowDataPacket)[]>(
    `SELECT predicted_p, market_implied_p, outcome
     FROM prediction_ledger
     WHERE resolved_at IS NOT NULL AND outcome IS NOT NULL ${whereType}`,
  );

  const cast = rows.map((r) => ({
    predicted_p: Number(r.predicted_p),
    market_implied_p: r.market_implied_p !== null ? Number(r.market_implied_p) : null,
    outcome: Number(r.outcome),
  }));

  const nResolved = cast.length;

  if (nResolved < 10) {
    return {
      subjectType,
      nResolved,
      modelBrier: null,
      marketBrier: null,
      modelLogLoss: null,
      marketLogLoss: null,
      reliability: [],
      verdict: 'INSUFFICIENT_DATA',
    };
  }

  const modelPreds = cast.map((r) => r.predicted_p);
  const outcomes = cast.map((r) => r.outcome);

  const marketRows = cast.filter((r) => r.market_implied_p !== null);
  const marketPreds = marketRows.map((r) => r.market_implied_p!);
  const marketOutcomes = marketRows.map((r) => r.outcome);

  const modelBrier = brierScore(modelPreds, outcomes);
  const modelLogLoss_ = logLoss(modelPreds, outcomes);
  const marketBrier = marketPreds.length >= 10 ? brierScore(marketPreds, marketOutcomes) : null;
  const marketLogLoss_ = marketPreds.length >= 10 ? logLoss(marketPreds, marketOutcomes) : null;

  const reliability = buildReliabilityBuckets(modelPreds, outcomes);

  let verdict: CalibrationVerdict = 'INSUFFICIENT_DATA';
  if (nResolved >= 100 && marketBrier !== null) {
    if (modelBrier < marketBrier - 1e-4) verdict = 'MODEL_BETTER';
    else if (marketBrier < modelBrier - 1e-4) verdict = 'MARKET_BETTER';
    else verdict = 'COMPARABLE';
  }

  return {
    subjectType,
    nResolved,
    modelBrier,
    marketBrier,
    modelLogLoss: modelLogLoss_,
    marketLogLoss: marketLogLoss_,
    reliability,
    verdict,
  };
}
