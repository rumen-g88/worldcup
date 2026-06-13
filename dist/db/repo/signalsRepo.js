"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.saveSignal = saveSignal;
exports.getActiveSignals = getActiveSignals;
exports.getSignalsForTeam = getSignalsForTeam;
exports.invalidateSignalsByTeamAndTrigger = invalidateSignalsByTeamAndTrigger;
exports.invalidateSignalById = invalidateSignalById;
exports.invalidateExpiredSignals = invalidateExpiredSignals;
exports.saveNewsAdjustment = saveNewsAdjustment;
exports.getActiveNewsAdjustments = getActiveNewsAdjustments;
const connection_js_1 = require("../connection.js");
// ---------------------------------------------------------------------------
// Save a ManualSignal to the signals table
// ---------------------------------------------------------------------------
async function saveSignal(teamId, simRunId, signal, triggerEventId = null, bookSnapshotId = null) {
    const pool = (0, connection_js_1.getPool)();
    const [result] = await pool.execute(`INSERT INTO signals (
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
     )`, [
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
    ]);
    return result.insertId;
}
// ---------------------------------------------------------------------------
// Get active signals (not expired, not invalidated)
// ---------------------------------------------------------------------------
async function getActiveSignals(grades, includeExpired = false) {
    const pool = (0, connection_js_1.getPool)();
    const conditions = ['invalidated_at IS NULL'];
    const params = [];
    if (!includeExpired) {
        conditions.push('(expires_at IS NULL OR expires_at > NOW())');
    }
    if (grades && grades.length > 0) {
        conditions.push(`grade IN (${grades.map(() => '?').join(',')})`);
        params.push(...grades);
    }
    const [rows] = await pool.query(`SELECT * FROM signals WHERE ${conditions.join(' AND ')} ORDER BY created_at DESC`, params);
    return rows.map(castSignalRow);
}
// ---------------------------------------------------------------------------
// Get signals for a team
// ---------------------------------------------------------------------------
async function getSignalsForTeam(teamId, limit = 20) {
    const pool = (0, connection_js_1.getPool)();
    const [rows] = await pool.query(`SELECT * FROM signals WHERE team_id = ? ORDER BY created_at DESC LIMIT ?`, [teamId, limit]);
    return rows.map(castSignalRow);
}
// ---------------------------------------------------------------------------
// Invalidate signals matching a condition
// ---------------------------------------------------------------------------
async function invalidateSignalsByTeamAndTrigger(teamId, reason) {
    const pool = (0, connection_js_1.getPool)();
    const [result] = await pool.execute(`UPDATE signals
     SET invalidated_at = NOW(), invalidated_reason = ?
     WHERE team_id = ? AND invalidated_at IS NULL AND (expires_at IS NULL OR expires_at > NOW())`, [reason, teamId]);
    return result.affectedRows;
}
async function invalidateSignalById(id, reason) {
    const pool = (0, connection_js_1.getPool)();
    await pool.execute(`UPDATE signals SET invalidated_at = NOW(), invalidated_reason = ? WHERE id = ?`, [reason, id]);
}
async function invalidateExpiredSignals() {
    const pool = (0, connection_js_1.getPool)();
    const [result] = await pool.execute(`UPDATE signals
     SET invalidated_at = NOW(), invalidated_reason = 'EXPIRED'
     WHERE expires_at IS NOT NULL AND expires_at <= NOW() AND invalidated_at IS NULL`);
    return result.affectedRows;
}
// ---------------------------------------------------------------------------
// News adjustments
// ---------------------------------------------------------------------------
async function saveNewsAdjustment(teamId, description, goalsDelta, expiresAt, createdBy = 'manual') {
    if (Math.abs(goalsDelta) > 0.5) {
        throw new Error(`goalsDelta ${goalsDelta} exceeds hard cap of ±0.5`);
    }
    const pool = (0, connection_js_1.getPool)();
    const [result] = await pool.execute(`INSERT INTO news_adjustments (team_id, description, goals_delta, expires_at, created_by)
     VALUES (?, ?, ?, ?, ?)`, [teamId, description, goalsDelta, expiresAt, createdBy]);
    return result.insertId;
}
async function getActiveNewsAdjustments(teamId) {
    const pool = (0, connection_js_1.getPool)();
    const where = teamId !== undefined
        ? 'WHERE team_id = ? AND (expires_at IS NULL OR expires_at > NOW())'
        : 'WHERE expires_at IS NULL OR expires_at > NOW()';
    const params = teamId !== undefined ? [teamId] : [];
    const [rows] = await pool.query(`SELECT * FROM news_adjustments ${where} ORDER BY created_at DESC`, params);
    return rows.map((r) => ({ ...r, goals_delta: Number(r.goals_delta) }));
}
// ---------------------------------------------------------------------------
// Cast helpers
// ---------------------------------------------------------------------------
function castSignalRow(r) {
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
