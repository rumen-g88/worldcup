"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.upsertTeam = upsertTeam;
exports.getAllTeams = getAllTeams;
exports.getTeamByCanonical = getTeamByCanonical;
exports.getTeamByApifootballId = getTeamByApifootballId;
exports.updateTeamGroupCode = updateTeamGroupCode;
exports.upsertAlias = upsertAlias;
exports.getAllAliases = getAllAliases;
exports.getAliasByPolymarketName = getAliasByPolymarketName;
exports.upsertMarket = upsertMarket;
exports.getActiveMarkets = getActiveMarkets;
exports.getMarketByTokenId = getMarketByTokenId;
exports.syncPolymarketTokens = syncPolymarketTokens;
const connection_js_1 = require("../connection.js");
// ---------------------------------------------------------------------------
// Teams
// ---------------------------------------------------------------------------
async function upsertTeam(canonicalName, groupCode, apifootballId, fifaRank) {
    const pool = (0, connection_js_1.getPool)();
    const [result] = await pool.execute(`INSERT INTO teams (canonical_name, group_code, apifootball_id, fifa_rank)
     VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       group_code     = VALUES(group_code),
       apifootball_id = COALESCE(VALUES(apifootball_id), apifootball_id),
       fifa_rank      = COALESCE(VALUES(fifa_rank), fifa_rank)`, [canonicalName, groupCode, apifootballId, fifaRank]);
    if (result.insertId > 0)
        return result.insertId;
    const [rows] = await pool.execute('SELECT id FROM teams WHERE canonical_name = ?', [canonicalName]);
    return rows[0].id;
}
async function getAllTeams() {
    const pool = (0, connection_js_1.getPool)();
    const [rows] = await pool.execute('SELECT * FROM teams ORDER BY canonical_name');
    return rows;
}
async function getTeamByCanonical(canonical) {
    const pool = (0, connection_js_1.getPool)();
    const [rows] = await pool.execute('SELECT * FROM teams WHERE canonical_name = ?', [canonical]);
    return rows[0] ?? null;
}
async function getTeamByApifootballId(id) {
    const pool = (0, connection_js_1.getPool)();
    const [rows] = await pool.execute('SELECT * FROM teams WHERE apifootball_id = ?', [id]);
    return rows[0] ?? null;
}
async function updateTeamGroupCode(apifootballId, groupCode) {
    const pool = (0, connection_js_1.getPool)();
    await pool.execute('UPDATE teams SET group_code = ? WHERE apifootball_id = ?', [groupCode, apifootballId]);
}
// ---------------------------------------------------------------------------
// Team aliases
// ---------------------------------------------------------------------------
async function upsertAlias(alias) {
    const pool = (0, connection_js_1.getPool)();
    await pool.execute(`INSERT INTO team_aliases (canonical, polymarket_name, apifootball_id, odds_provider_name)
     VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       polymarket_name    = COALESCE(VALUES(polymarket_name), polymarket_name),
       apifootball_id     = COALESCE(VALUES(apifootball_id), apifootball_id),
       odds_provider_name = COALESCE(VALUES(odds_provider_name), odds_provider_name)`, [alias.canonical, alias.polymarket_name, alias.apifootball_id, alias.odds_provider_name]);
}
async function getAllAliases() {
    const pool = (0, connection_js_1.getPool)();
    const [rows] = await pool.execute('SELECT * FROM team_aliases');
    return rows;
}
async function getAliasByPolymarketName(polymarketName) {
    const pool = (0, connection_js_1.getPool)();
    const [rows] = await pool.execute('SELECT * FROM team_aliases WHERE polymarket_name = ?', [polymarketName]);
    return rows[0] ?? null;
}
// ---------------------------------------------------------------------------
// Markets
// ---------------------------------------------------------------------------
async function upsertMarket(teamId, marketType, polymarketMarketId, conditionId, yesTokenId, noTokenId, tickSize) {
    const pool = (0, connection_js_1.getPool)();
    await pool.execute(`INSERT INTO markets
       (team_id, market_type, polymarket_market_id, condition_id, yes_token_id, no_token_id, tick_size, active)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1)
     ON DUPLICATE KEY UPDATE
       polymarket_market_id = VALUES(polymarket_market_id),
       condition_id         = VALUES(condition_id),
       yes_token_id         = VALUES(yes_token_id),
       no_token_id          = VALUES(no_token_id),
       tick_size            = VALUES(tick_size),
       active               = 1`, [teamId, marketType, polymarketMarketId, conditionId, yesTokenId, noTokenId, tickSize]);
}
async function getActiveMarkets(marketType) {
    const pool = (0, connection_js_1.getPool)();
    const where = marketType ? 'WHERE active = 1 AND market_type = ?' : 'WHERE active = 1';
    const args = marketType ? [marketType] : [];
    const [rows] = await pool.execute(`SELECT * FROM markets ${where}`, args);
    return rows;
}
async function getMarketByTokenId(tokenId) {
    const pool = (0, connection_js_1.getPool)();
    const [rows] = await pool.execute('SELECT * FROM markets WHERE yes_token_id = ? OR no_token_id = ? LIMIT 1', [tokenId, tokenId]);
    return rows[0] ?? null;
}
/** After Polymarket discovery, store tokens and link to teams. */
async function syncPolymarketTokens(tokens, marketId, conditionId, tickSize, marketType) {
    const unmapped = [];
    let synced = 0;
    for (const token of tokens) {
        const alias = await getAliasByPolymarketName(token.outcome);
        if (!alias) {
            unmapped.push(token.outcome);
            continue;
        }
        const team = await getTeamByCanonical(alias.canonical);
        if (!team) {
            unmapped.push(token.outcome);
            continue;
        }
        // For YES/NO pairs, we receive two tokens per market outcome for binary markets.
        // For WC Winner markets, each outcome is a separate binary market (YES = team wins).
        // Store yes_token_id only; no_token_id may need to be set separately.
        await upsertMarket(team.id, marketType, marketId, conditionId, token.token_id, '', tickSize);
        synced++;
    }
    return { synced, unmapped };
}
