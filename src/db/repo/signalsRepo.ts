import type { RowDataPacket, ResultSetHeader } from 'mysql2';
import { getPool } from '../connection.js';
import type { ManualSignal } from '../../types/index.js';

export interface SignalRow {
  id: number;
  created_at: Date;
  team_id: number;
  market_type: string;
  raw_signal: string;
  market_leg: string | null;
  grade: string | null;
  fair: number | null;
  vwap_fill: number | null;
  net_edge: number | null;
  confidence: number | null;
  disagreement_source: string | null;
  trigger_type: string | null;
  trigger_event_id: number | null;
  book_snapshot_id: number | null;
  sim_run_id: number | null;
  expires_at: Date | null;
  invalidated_at: Date | null;
  invalidated_reason: string | null;
  summary: string | null;
  suggested_action: string | null;
  exit_target: number | null;
  stop_review_level: number | null;
  checklist_json: unknown;
  invalidation_rules_json: unknown;
  warning: string | null;
}

export interface NewsAdjustmentRow {
  id: number;
  created_at: Date;
  team_id: number;
  description: string | null;
  goals_delta: number;
  expires_at: Date | null;
  created_by: string;
}

// ---------------------------------------------------------------------------
// Save a ManualSignal to the signals table
// ---------------------------------------------------------------------------

export async function saveSignal(
  teamId: number,
  simRunId: number | null,
  signal: ManualSignal,
  triggerEventId: number | null = null,
  bookSnapshotId: number | null = null,
): Promise<number> {
  const pool = getPool();
  const [result] = await pool.execute<ResultSetHeader>(
    `INSERT INTO signals (
       created_at, team_id, market_type, raw_signal, market_leg, grade,
       fair, vwap_fill, net_edge, confidence, disagreement_source,
       trigger_type, trigger_event_id, book_snapshot_id, sim_run_id,
       expires_at, summary, suggested_action, exit_target, stop_review_level,
       checklist_json, invalidation_rules_json, warning
     ) VALUES (
       ?, ?, ?, ?, ?, ?,
       ?, ?, ?, ?, ?,
       ?, ?, ?, ?,
       ?, ?, ?, ?, ?,
       ?, ?, ?
     )`,
    [
      new Date(signal.createdAt),
      teamId,
      signal.marketType,
      signal.rawSignal,
      signal.marketLeg,
      signal.grade,
      signal.fair,
      signal.vwapFill,
      signal.netEdge,
      signal.confidence,
      signal.disagreementSource,
      signal.triggerType,
      triggerEventId,
      bookSnapshotId,
      simRunId,
      signal.expiresAt ? new Date(signal.expiresAt) : null,
      signal.signalSummary,
      signal.suggestedManualAction,
      signal.exitTarget,
      signal.stopReviewLevel,
      JSON.stringify(signal.manualChecklist),
      JSON.stringify(signal.invalidationRules),
      signal.warning,
    ],
  );
  return result.insertId;
}

// ---------------------------------------------------------------------------
// Get active signals (not expired, not invalidated)
// ---------------------------------------------------------------------------

export async function getActiveSignals(
  grades?: string[],
  includeExpired = false,
): Promise<SignalRow[]> {
  const pool = getPool();
  const conditions: string[] = ['invalidated_at IS NULL'];
  const params: unknown[] = [];

  if (!includeExpired) {
    conditions.push('(expires_at IS NULL OR expires_at > NOW())');
  }
  if (grades && grades.length > 0) {
    conditions.push(`grade IN (${grades.map(() => '?').join(',')})`);
    params.push(...grades);
  }

  const [rows] = await pool.query<(SignalRow & RowDataPacket)[]>(
    `SELECT * FROM signals WHERE ${conditions.join(' AND ')} ORDER BY created_at DESC`,
    params,
  );
  return rows.map(castSignalRow);
}

// ---------------------------------------------------------------------------
// Get signals for a team
// ---------------------------------------------------------------------------

export async function getSignalsForTeam(
  teamId: number,
  limit = 20,
): Promise<SignalRow[]> {
  const pool = getPool();
  const [rows] = await pool.query<(SignalRow & RowDataPacket)[]>(
    `SELECT * FROM signals WHERE team_id = ? ORDER BY created_at DESC LIMIT ?`,
    [teamId, limit],
  );
  return rows.map(castSignalRow);
}

// ---------------------------------------------------------------------------
// Invalidate signals matching a condition
// ---------------------------------------------------------------------------

export async function invalidateSignalsByTeamAndTrigger(
  teamId: number,
  reason: string,
): Promise<number> {
  const pool = getPool();
  const [result] = await pool.execute<ResultSetHeader>(
    `UPDATE signals
     SET invalidated_at = NOW(), invalidated_reason = ?
     WHERE team_id = ? AND invalidated_at IS NULL AND (expires_at IS NULL OR expires_at > NOW())`,
    [reason, teamId],
  );
  return result.affectedRows;
}

export async function invalidateSignalById(id: number, reason: string): Promise<void> {
  const pool = getPool();
  await pool.execute(
    `UPDATE signals SET invalidated_at = NOW(), invalidated_reason = ? WHERE id = ?`,
    [reason, id],
  );
}

export async function invalidateExpiredSignals(): Promise<number> {
  const pool = getPool();
  const [result] = await pool.execute<ResultSetHeader>(
    `UPDATE signals
     SET invalidated_at = NOW(), invalidated_reason = 'EXPIRED'
     WHERE expires_at IS NOT NULL AND expires_at <= NOW() AND invalidated_at IS NULL`,
  );
  return result.affectedRows;
}

// ---------------------------------------------------------------------------
// News adjustments
// ---------------------------------------------------------------------------

export async function saveNewsAdjustment(
  teamId: number,
  description: string,
  goalsDelta: number,
  expiresAt: Date | null,
  createdBy = 'manual',
): Promise<number> {
  if (Math.abs(goalsDelta) > 0.5) {
    throw new Error(`goalsDelta ${goalsDelta} exceeds hard cap of ±0.5`);
  }
  const pool = getPool();
  const [result] = await pool.execute<ResultSetHeader>(
    `INSERT INTO news_adjustments (team_id, description, goals_delta, expires_at, created_by)
     VALUES (?, ?, ?, ?, ?)`,
    [teamId, description, goalsDelta, expiresAt, createdBy],
  );
  return result.insertId;
}

export async function getActiveNewsAdjustments(teamId?: number): Promise<NewsAdjustmentRow[]> {
  const pool = getPool();
  const where = teamId !== undefined
    ? 'WHERE team_id = ? AND (expires_at IS NULL OR expires_at > NOW())'
    : 'WHERE expires_at IS NULL OR expires_at > NOW()';
  const params = teamId !== undefined ? [teamId] : [];
  const [rows] = await pool.query<(NewsAdjustmentRow & RowDataPacket)[]>(
    `SELECT * FROM news_adjustments ${where} ORDER BY created_at DESC`,
    params,
  );
  return rows.map((r) => ({ ...r, goals_delta: Number(r.goals_delta) }));
}

// ---------------------------------------------------------------------------
// Cast helpers
// ---------------------------------------------------------------------------

function castSignalRow(r: SignalRow & RowDataPacket): SignalRow {
  return {
    ...r,
    fair: r.fair !== null ? Number(r.fair) : null,
    vwap_fill: r.vwap_fill !== null ? Number(r.vwap_fill) : null,
    net_edge: r.net_edge !== null ? Number(r.net_edge) : null,
    confidence: r.confidence !== null ? Number(r.confidence) : null,
    exit_target: r.exit_target !== null ? Number(r.exit_target) : null,
    stop_review_level: r.stop_review_level !== null ? Number(r.stop_review_level) : null,
  };
}
