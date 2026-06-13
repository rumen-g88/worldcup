import type { RowDataPacket, ResultSetHeader } from 'mysql2';
import { getPool } from '../connection.js';
import type { FixtureRow, MatchEventRow } from '../../types/index.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

export async function upsertFixture(
  apifootballFixtureId: number,
  groupCode: string | null,
  homeTeamId: number | null,
  awayTeamId: number | null,
  kickoffUtc: Date | null,
  status: string,
  homeGoals: number,
  awayGoals: number,
  stage: string | null,
): Promise<number> {
  const pool = getPool();
  const [result] = await pool.execute<ResultSetHeader>(
    `INSERT INTO fixtures
       (apifootball_fixture_id, group_code, home_team_id, away_team_id, kickoff_utc, status, home_goals, away_goals, stage)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       status     = VALUES(status),
       home_goals = VALUES(home_goals),
       away_goals = VALUES(away_goals),
       group_code = COALESCE(VALUES(group_code), group_code),
       stage      = COALESCE(VALUES(stage), stage)`,
    [apifootballFixtureId, groupCode, homeTeamId, awayTeamId, kickoffUtc, status, homeGoals, awayGoals, stage],
  );
  if (result.insertId > 0) return result.insertId;
  const [rows] = await pool.execute<RowDataPacket[]>(
    'SELECT id FROM fixtures WHERE apifootball_fixture_id = ?',
    [apifootballFixtureId],
  );
  return (rows[0] as { id: number }).id;
}

export async function getFixtureByApifootballId(apifootballId: number): Promise<FixtureRow | null> {
  const pool = getPool();
  const [rows] = await pool.execute<RowDataPacket[]>(
    'SELECT * FROM fixtures WHERE apifootball_fixture_id = ?',
    [apifootballId],
  );
  return (rows[0] as FixtureRow | undefined) ?? null;
}

export async function getLiveFixtures(): Promise<FixtureRow[]> {
  const pool = getPool();
  // Live statuses per API-Football: 1H, 2H, HT, ET, BT, P, INT, LIVE
  const [rows] = await pool.execute<RowDataPacket[]>(
    `SELECT * FROM fixtures WHERE status IN ('1H','2H','HT','ET','BT','P','INT','LIVE')`,
  );
  return rows as FixtureRow[];
}

export async function getAllActiveFixtures(): Promise<FixtureRow[]> {
  const pool = getPool();
  // Include NS (not started) and live statuses
  const [rows] = await pool.execute<RowDataPacket[]>(
    `SELECT * FROM fixtures WHERE status NOT IN ('FT','AET','PEN','CANC','ABD','AWD','WO','PST')`,
  );
  return rows as FixtureRow[];
}

// ---------------------------------------------------------------------------
// Match events
// ---------------------------------------------------------------------------

export async function insertMatchEvent(
  fixtureId: number,
  type: string,
  teamId: number | null,
  minute: number | null,
  providerTs: Date | null,
  detectedTs: Date,
  feedLagMs: number | null,
  reversalOf: number | null,
  rawJson: unknown,
): Promise<number> {
  const pool = getPool();
  const [result] = await pool.execute<ResultSetHeader>(
    `INSERT INTO match_events
       (fixture_id, type, team_id, minute, provider_ts, detected_ts, feed_lag_ms, reversal_of, raw_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [fixtureId, type, teamId, minute, providerTs, detectedTs, feedLagMs, reversalOf, JSON.stringify(rawJson)],
  );
  return result.insertId;
}

export async function getMatchEventsByFixture(fixtureId: number): Promise<MatchEventRow[]> {
  const pool = getPool();
  const [rows] = await pool.execute<RowDataPacket[]>(
    'SELECT * FROM match_events WHERE fixture_id = ? ORDER BY detected_ts ASC',
    [fixtureId],
  );
  return rows as MatchEventRow[];
}
