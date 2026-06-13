import type { RowDataPacket, ResultSetHeader } from 'mysql2';
import { getPool } from '../connection.js';
import type { TeamRow, TeamAliasRow, MarketRow, PolymarketToken } from '../../types/index.js';

// ---------------------------------------------------------------------------
// Teams
// ---------------------------------------------------------------------------

export async function upsertTeam(
  canonicalName: string,
  groupCode: string | null,
  apifootballId: number | null,
  fifaRank: number | null,
): Promise<number> {
  const pool = getPool();
  const [result] = await pool.execute<ResultSetHeader>(
    `INSERT INTO teams (canonical_name, group_code, apifootball_id, fifa_rank)
     VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       group_code     = VALUES(group_code),
       apifootball_id = COALESCE(VALUES(apifootball_id), apifootball_id),
       fifa_rank      = COALESCE(VALUES(fifa_rank), fifa_rank)`,
    [canonicalName, groupCode, apifootballId, fifaRank],
  );
  if (result.insertId > 0) return result.insertId;
  const [rows] = await pool.execute<RowDataPacket[]>(
    'SELECT id FROM teams WHERE canonical_name = ?',
    [canonicalName],
  );
  return (rows[0] as { id: number }).id;
}

export async function getAllTeams(): Promise<TeamRow[]> {
  const pool = getPool();
  const [rows] = await pool.execute<RowDataPacket[]>('SELECT * FROM teams ORDER BY canonical_name');
  return rows as TeamRow[];
}

export async function getTeamByCanonical(canonical: string): Promise<TeamRow | null> {
  const pool = getPool();
  const [rows] = await pool.execute<RowDataPacket[]>(
    'SELECT * FROM teams WHERE canonical_name = ?',
    [canonical],
  );
  return (rows[0] as TeamRow | undefined) ?? null;
}

export async function getTeamByApifootballId(id: number): Promise<TeamRow | null> {
  const pool = getPool();
  const [rows] = await pool.execute<RowDataPacket[]>(
    'SELECT * FROM teams WHERE apifootball_id = ?',
    [id],
  );
  return (rows[0] as TeamRow | undefined) ?? null;
}

export async function updateTeamGroupCode(
  apifootballId: number,
  groupCode: string,
): Promise<void> {
  const pool = getPool();
  await pool.execute(
    'UPDATE teams SET group_code = ? WHERE apifootball_id = ?',
    [groupCode, apifootballId],
  );
}

// ---------------------------------------------------------------------------
// Team aliases
// ---------------------------------------------------------------------------

export async function upsertAlias(alias: TeamAliasRow): Promise<void> {
  const pool = getPool();
  await pool.execute(
    `INSERT INTO team_aliases (canonical, polymarket_name, apifootball_id, odds_provider_name)
     VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       polymarket_name    = COALESCE(VALUES(polymarket_name), polymarket_name),
       apifootball_id     = COALESCE(VALUES(apifootball_id), apifootball_id),
       odds_provider_name = COALESCE(VALUES(odds_provider_name), odds_provider_name)`,
    [alias.canonical, alias.polymarket_name, alias.apifootball_id, alias.odds_provider_name],
  );
}

export async function getAllAliases(): Promise<TeamAliasRow[]> {
  const pool = getPool();
  const [rows] = await pool.execute<RowDataPacket[]>('SELECT * FROM team_aliases');
  return rows as TeamAliasRow[];
}

export async function getAliasByPolymarketName(polymarketName: string): Promise<TeamAliasRow | null> {
  const pool = getPool();
  const [rows] = await pool.execute<RowDataPacket[]>(
    'SELECT * FROM team_aliases WHERE polymarket_name = ?',
    [polymarketName],
  );
  return (rows[0] as TeamAliasRow | undefined) ?? null;
}

// ---------------------------------------------------------------------------
// Markets
// ---------------------------------------------------------------------------

export async function upsertMarket(
  teamId: number,
  marketType: 'WINNER' | 'ADVANCE',
  polymarketMarketId: string,
  conditionId: string,
  yesTokenId: string,
  noTokenId: string,
  tickSize: number,
): Promise<void> {
  const pool = getPool();
  await pool.execute(
    `INSERT INTO markets
       (team_id, market_type, polymarket_market_id, condition_id, yes_token_id, no_token_id, tick_size, active)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1)
     ON DUPLICATE KEY UPDATE
       polymarket_market_id = VALUES(polymarket_market_id),
       condition_id         = VALUES(condition_id),
       yes_token_id         = VALUES(yes_token_id),
       no_token_id          = VALUES(no_token_id),
       tick_size            = VALUES(tick_size),
       active               = 1`,
    [teamId, marketType, polymarketMarketId, conditionId, yesTokenId, noTokenId, tickSize],
  );
}

export async function getActiveMarkets(marketType?: 'WINNER' | 'ADVANCE'): Promise<MarketRow[]> {
  const pool = getPool();
  const where = marketType ? 'WHERE active = 1 AND market_type = ?' : 'WHERE active = 1';
  const args = marketType ? [marketType] : [];
  const [rows] = await pool.execute<RowDataPacket[]>(`SELECT * FROM markets ${where}`, args);
  return rows as MarketRow[];
}

export async function getMarketByTokenId(tokenId: string): Promise<MarketRow | null> {
  const pool = getPool();
  const [rows] = await pool.execute<RowDataPacket[]>(
    'SELECT * FROM markets WHERE yes_token_id = ? OR no_token_id = ? LIMIT 1',
    [tokenId, tokenId],
  );
  return (rows[0] as MarketRow | undefined) ?? null;
}

/** After Polymarket discovery, store tokens and link to teams. */
export async function syncPolymarketTokens(
  tokens: PolymarketToken[],
  marketId: string,
  conditionId: string,
  tickSize: number,
  marketType: 'WINNER' | 'ADVANCE',
): Promise<{ synced: number; unmapped: string[] }> {
  const unmapped: string[] = [];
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
