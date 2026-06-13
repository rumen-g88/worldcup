"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.upsertFixture = upsertFixture;
exports.getFixtureByApifootballId = getFixtureByApifootballId;
exports.getLiveFixtures = getLiveFixtures;
exports.getAllActiveFixtures = getAllActiveFixtures;
exports.insertMatchEvent = insertMatchEvent;
exports.getMatchEventsByFixture = getMatchEventsByFixture;
const connection_js_1 = require("../connection.js");
// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------
async function upsertFixture(apifootballFixtureId, groupCode, homeTeamId, awayTeamId, kickoffUtc, status, homeGoals, awayGoals, stage) {
    const pool = (0, connection_js_1.getPool)();
    const [result] = await pool.execute(`INSERT INTO fixtures
       (apifootball_fixture_id, group_code, home_team_id, away_team_id, kickoff_utc, status, home_goals, away_goals, stage)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       status     = VALUES(status),
       home_goals = VALUES(home_goals),
       away_goals = VALUES(away_goals),
       group_code = COALESCE(VALUES(group_code), group_code),
       stage      = COALESCE(VALUES(stage), stage)`, [apifootballFixtureId, groupCode, homeTeamId, awayTeamId, kickoffUtc, status, homeGoals, awayGoals, stage]);
    if (result.insertId > 0)
        return result.insertId;
    const [rows] = await pool.execute('SELECT id FROM fixtures WHERE apifootball_fixture_id = ?', [apifootballFixtureId]);
    return rows[0].id;
}
async function getFixtureByApifootballId(apifootballId) {
    const pool = (0, connection_js_1.getPool)();
    const [rows] = await pool.execute('SELECT * FROM fixtures WHERE apifootball_fixture_id = ?', [apifootballId]);
    return rows[0] ?? null;
}
async function getLiveFixtures() {
    const pool = (0, connection_js_1.getPool)();
    // Live statuses per API-Football: 1H, 2H, HT, ET, BT, P, INT, LIVE
    const [rows] = await pool.execute(`SELECT * FROM fixtures WHERE status IN ('1H','2H','HT','ET','BT','P','INT','LIVE')`);
    return rows;
}
async function getAllActiveFixtures() {
    const pool = (0, connection_js_1.getPool)();
    // Include NS (not started) and live statuses
    const [rows] = await pool.execute(`SELECT * FROM fixtures WHERE status NOT IN ('FT','AET','PEN','CANC','ABD','AWD','WO','PST')`);
    return rows;
}
// ---------------------------------------------------------------------------
// Match events
// ---------------------------------------------------------------------------
async function insertMatchEvent(fixtureId, type, teamId, minute, providerTs, detectedTs, feedLagMs, reversalOf, rawJson) {
    const pool = (0, connection_js_1.getPool)();
    const [result] = await pool.execute(`INSERT INTO match_events
       (fixture_id, type, team_id, minute, provider_ts, detected_ts, feed_lag_ms, reversal_of, raw_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, [fixtureId, type, teamId, minute, providerTs, detectedTs, feedLagMs, reversalOf, JSON.stringify(rawJson)]);
    return result.insertId;
}
async function getMatchEventsByFixture(fixtureId) {
    const pool = (0, connection_js_1.getPool)();
    const [rows] = await pool.execute('SELECT * FROM match_events WHERE fixture_id = ? ORDER BY detected_ts ASC', [fixtureId]);
    return rows;
}
