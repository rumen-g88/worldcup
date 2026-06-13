import { getPool } from '../connection.js';

export interface SimRunRow {
  id: number;
  run_at: Date;
  trigger_type: string | null;
  trigger_event_id: number | null;
  n_sims: number;
  seed: string | null;
  duration_ms: number | null;
  ratings_version: string | null;
  inputs_hash: string | null;
}

export interface FairPriceRow {
  id: number;
  sim_run_id: number;
  team_id: number;
  market_type: 'WINNER' | 'ADVANCE';
  fair: number;
  mc_stderr: number;
}

/** Atomically write one sim run + all fair price rows. Returns the sim_run id. */
export async function saveSimRun(
  triggerType: string,
  triggerEventId: number | null,
  nSims: number,
  seed: string,
  durationMs: number,
  ratingsVersion: string,
  inputsHash: string,
  fairPrices: Array<{ teamId: number; marketType: 'WINNER' | 'ADVANCE'; fair: number; mcStderr: number }>,
): Promise<number> {
  const pool = getPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [runResult] = await conn.execute<import('mysql2').ResultSetHeader>(
      `INSERT INTO sim_runs (run_at, trigger_type, trigger_event_id, n_sims, seed, duration_ms, ratings_version, inputs_hash)
       VALUES (NOW(), ?, ?, ?, ?, ?, ?, ?)`,
      [triggerType, triggerEventId, nSims, seed, durationMs, ratingsVersion, inputsHash],
    );
    const simRunId = runResult.insertId;

    for (const fp of fairPrices) {
      await conn.execute(
        `INSERT INTO fair_prices (sim_run_id, team_id, market_type, fair, mc_stderr)
         VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE fair = VALUES(fair), mc_stderr = VALUES(mc_stderr)`,
        [simRunId, fp.teamId, fp.marketType, fp.fair, fp.mcStderr],
      );
    }

    await conn.commit();
    return simRunId;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/** Get the latest sim run row. */
export async function getLatestSimRun(): Promise<SimRunRow | null> {
  const pool = getPool();
  const [rows] = await pool.query<(SimRunRow & import('mysql2').RowDataPacket)[]>(
    `SELECT * FROM sim_runs ORDER BY run_at DESC LIMIT 1`,
  );
  return rows[0] ?? null;
}

/** Get fair prices for the latest sim run. */
export async function getLatestFairPrices(): Promise<FairPriceRow[]> {
  const pool = getPool();
  const [rows] = await pool.query<(FairPriceRow & import('mysql2').RowDataPacket)[]>(
    `SELECT fp.*
     FROM fair_prices fp
     INNER JOIN (SELECT MAX(id) AS max_id FROM sim_runs) s ON fp.sim_run_id = s.max_id`,
  );
  return rows.map((r) => ({
    ...r,
    fair: Number(r.fair),
    mc_stderr: Number(r.mc_stderr),
  }));
}

/** Get all fair prices for a specific sim run. */
export async function getFairPricesByRunId(simRunId: number): Promise<FairPriceRow[]> {
  const pool = getPool();
  const [rows] = await pool.query<(FairPriceRow & import('mysql2').RowDataPacket)[]>(
    `SELECT * FROM fair_prices WHERE sim_run_id = ?`,
    [simRunId],
  );
  return rows.map((r) => ({ ...r, fair: Number(r.fair), mc_stderr: Number(r.mc_stderr) }));
}

/** Get a sim run by id. */
export async function getSimRunById(id: number): Promise<SimRunRow | null> {
  const pool = getPool();
  const [rows] = await pool.query<(SimRunRow & import('mysql2').RowDataPacket)[]>(
    `SELECT * FROM sim_runs WHERE id = ?`,
    [id],
  );
  return rows[0] ?? null;
}
