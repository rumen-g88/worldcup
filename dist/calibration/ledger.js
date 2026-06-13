"use strict";
/**
 * Prediction ledger — append-only immutable log of model predictions.
 *
 * On every sim run, appends rows for each team's WINNER and ADVANCE probabilities,
 * alongside the simultaneous market-implied probability (if available).
 *
 * Resolution is performed by a separate job when fixture/group/tournament results
 * are known.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.appendLedgerRows = appendLedgerRows;
exports.resolveLedgerRows = resolveLedgerRows;
const connection_js_1 = require("../db/connection.js");
/** Append ledger rows for a completed sim run. */
async function appendLedgerRows(simRunId, output) {
    const pool = (0, connection_js_1.getPool)();
    const rows = [];
    for (const [teamId, p] of output.winnerProb) {
        rows.push({ simRunId, subjectType: 'WINNER', teamId, predictedP: p, marketImpliedP: null });
    }
    for (const [teamId, p] of output.advanceProb) {
        rows.push({ simRunId, subjectType: 'ADVANCE', teamId, predictedP: p, marketImpliedP: null });
    }
    if (rows.length === 0)
        return;
    // Batch insert (append-only, no updates)
    const placeholders = rows.map(() => '(?, NOW(), ?, ?, ?, ?, NULL, NULL, NULL)').join(', ');
    const values = rows.flatMap((r) => [
        r.simRunId,
        r.subjectType,
        r.teamId,
        r.predictedP,
        r.marketImpliedP,
    ]);
    await pool.execute(`INSERT INTO prediction_ledger
       (sim_run_id, emitted_at, subject_type, subject_id, predicted_p, market_implied_p, resolved_at, outcome, anchor_implied_p)
     VALUES ${placeholders}`, values);
}
/** Mark ledger rows as resolved for a given team/subjectType. */
async function resolveLedgerRows(teamId, subjectType, outcome) {
    const pool = (0, connection_js_1.getPool)();
    await pool.execute(`UPDATE prediction_ledger
     SET resolved_at = NOW(), outcome = ?
     WHERE subject_id = ? AND subject_type = ? AND resolved_at IS NULL`, [outcome, teamId, subjectType]);
}
