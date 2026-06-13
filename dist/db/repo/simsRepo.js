"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.saveSimRun = saveSimRun;
exports.getLatestSimRun = getLatestSimRun;
exports.getLatestFairPrices = getLatestFairPrices;
exports.getFairPricesByRunId = getFairPricesByRunId;
exports.getSimRunById = getSimRunById;
const connection_js_1 = require("../connection.js");
/** Atomically write one sim run + all fair price rows. Returns the sim_run id. */
async function saveSimRun(triggerType, triggerEventId, nSims, seed, durationMs, ratingsVersion, inputsHash, fairPrices) {
    const pool = (0, connection_js_1.getPool)();
    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();
        const [runResult] = await conn.execute(`INSERT INTO sim_runs (run_at, trigger_type, trigger_event_id, n_sims, seed, duration_ms, ratings_version, inputs_hash)
       VALUES (NOW(), ?, ?, ?, ?, ?, ?, ?)`, [triggerType, triggerEventId, nSims, seed, durationMs, ratingsVersion, inputsHash]);
        const simRunId = runResult.insertId;
        for (const fp of fairPrices) {
            await conn.execute(`INSERT INTO fair_prices (sim_run_id, team_id, market_type, fair, mc_stderr)
         VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE fair = VALUES(fair), mc_stderr = VALUES(mc_stderr)`, [simRunId, fp.teamId, fp.marketType, fp.fair, fp.mcStderr]);
        }
        await conn.commit();
        return simRunId;
    }
    catch (err) {
        await conn.rollback();
        throw err;
    }
    finally {
        conn.release();
    }
}
/** Get the latest sim run row. */
async function getLatestSimRun() {
    const pool = (0, connection_js_1.getPool)();
    const [rows] = await pool.query(`SELECT * FROM sim_runs ORDER BY run_at DESC LIMIT 1`);
    return rows[0] ?? null;
}
/** Get fair prices for the latest sim run. */
async function getLatestFairPrices() {
    const pool = (0, connection_js_1.getPool)();
    const [rows] = await pool.query(`SELECT fp.*
     FROM fair_prices fp
     INNER JOIN (SELECT MAX(id) AS max_id FROM sim_runs) s ON fp.sim_run_id = s.max_id`);
    return rows.map((r) => ({
        ...r,
        fair: Number(r.fair),
        mc_stderr: Number(r.mc_stderr),
    }));
}
/** Get all fair prices for a specific sim run. */
async function getFairPricesByRunId(simRunId) {
    const pool = (0, connection_js_1.getPool)();
    const [rows] = await pool.query(`SELECT * FROM fair_prices WHERE sim_run_id = ?`, [simRunId]);
    return rows.map((r) => ({ ...r, fair: Number(r.fair), mc_stderr: Number(r.mc_stderr) }));
}
/** Get a sim run by id. */
async function getSimRunById(id) {
    const pool = (0, connection_js_1.getPool)();
    const [rows] = await pool.query(`SELECT * FROM sim_runs WHERE id = ?`, [id]);
    return rows[0] ?? null;
}
