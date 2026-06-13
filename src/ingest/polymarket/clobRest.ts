import axios from 'axios';
import { config } from '../../config.js';
import type { PolymarketWsBookEntry } from '../../types/index.js';
import { applyBookSnapshot } from './bookStore.js';
import { getAliasByPolymarketName, upsertMarket } from '../../db/repo/teamsRepo.js';

const gammaClient = axios.create({ baseURL: config.POLYMARKET_GAMMA_URL, timeout: 10000 });
const clobClient = axios.create({ baseURL: config.POLYMARKET_CLOB_URL, timeout: 10000 });

// ---------------------------------------------------------------------------
// Actual Gamma API market shape (from live probe June 2026)
//   - Response is a plain array, NOT { data: [] }
//   - clobTokenIds is a JSON-encoded string: "[yesTokenId, noTokenId]"
//   - Markets are individual binary per team: "Will X win the 2026 FIFA World Cup?"
//   - Field names are camelCase (conditionId, orderPriceMinTickSize)
// ---------------------------------------------------------------------------

interface GammaMarket {
  conditionId: string;
  question: string;
  clobTokenIds: string;           // JSON-encoded array: "[yesId, noId]"
  active: boolean;
  closed: boolean;
  orderPriceMinTickSize: number;
  slug: string;
}

function parseClobTokenIds(raw: string): [string, string] | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length >= 2) {
      return [String(parsed[0]), String(parsed[1])];
    }
  } catch { /* fall through */ }
  return null;
}

// Extract team name from "Will X win the 2026 FIFA World Cup?"
// Also handles "Will X advance from Group Y?" etc. for ADVANCE markets
const WINNER_RE = /Will (.+?) win the 2026 FIFA World Cup/i;
const ADVANCE_RE = /Will (.+?) (?:advance|qualify|progress|make it out)/i;

function extractTeamName(question: string, type: 'WINNER' | 'ADVANCE'): string | null {
  const re = type === 'WINNER' ? WINNER_RE : ADVANCE_RE;
  const m = question.match(re);
  return m ? m[1]!.trim() : null;
}

// ---------------------------------------------------------------------------
// Fetch all markets from Gamma API with offset pagination
// ---------------------------------------------------------------------------

async function fetchGammaPage(offset: number, limit = 200): Promise<GammaMarket[]> {
  const res = await gammaClient.get<GammaMarket[] | { data: GammaMarket[] }>(
    '/markets',
    { params: { tag_slug: 'sports', active: 'true', limit, offset } },
  );
  // Handle both plain array and wrapped response defensively
  const raw = res.data;
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'object' && raw !== null && 'data' in raw && Array.isArray(raw.data)) {
    return raw.data;
  }
  return [];
}

// ---------------------------------------------------------------------------
// Main discovery + DB sync
// ---------------------------------------------------------------------------

export async function discoverWorldCupMarkets(): Promise<{
  synced: number;
  unmapped: string[];
}> {
  const allMarkets: GammaMarket[] = [];
  let offset = 0;
  const PAGE = 200;

  // Paginate until we get fewer results than PAGE (= last page)
  while (true) {
    const page = await fetchGammaPage(offset, PAGE);
    allMarkets.push(...page);
    if (page.length < PAGE) break;
    offset += PAGE;
    if (offset > 5000) break; // safety cap
  }

  // Filter to 2026 WC winner markets
  const wcMarkets = allMarkets.filter(
    (m) => !m.closed && WINNER_RE.test(m.question),
  );

  console.log(`[discovery] scanned ${allMarkets.length} sports markets; WC winner matches: ${wcMarkets.length}`);

  let synced = 0;
  const unmapped: string[] = [];

  for (const market of wcMarkets) {
    const teamName = extractTeamName(market.question, 'WINNER');
    if (!teamName) continue;

    const tokens = parseClobTokenIds(market.clobTokenIds);
    if (!tokens) {
      console.warn(`[discovery] could not parse clobTokenIds for "${market.question}"`);
      continue;
    }
    const [yesTokenId, noTokenId] = tokens;

    const alias = await getAliasByPolymarketName(teamName);
    if (!alias) {
      unmapped.push(teamName);
      continue;
    }

    // Fetch the team id from DB by canonical name
    const { getTeamByCanonical } = await import('../../db/repo/teamsRepo.js');
    const team = await getTeamByCanonical(alias.canonical);
    if (!team) {
      unmapped.push(teamName);
      continue;
    }

    await upsertMarket(
      team.id,
      'WINNER',
      market.conditionId,
      market.conditionId,
      yesTokenId,
      noTokenId,
      market.orderPriceMinTickSize ?? 0.01,
    );
    synced++;
  }

  if (unmapped.length > 0) {
    console.warn(`[discovery] unmapped team names (add polymarket_name to teamAliases.ts):`, unmapped);
  }

  console.log(`[discovery] total synced=${synced} unmapped=${unmapped.length}`);
  return { synced, unmapped };
}

// ---------------------------------------------------------------------------
// REST book snapshot (used as watchdog fallback)
// ---------------------------------------------------------------------------

interface ClobBookResponse {
  bids: PolymarketWsBookEntry[];
  asks: PolymarketWsBookEntry[];
}

export async function fetchBookSnapshot(tokenId: string): Promise<void> {
  try {
    const res = await clobClient.get<ClobBookResponse>('/book', { params: { token_id: tokenId } });
    const { bids, asks } = res.data;
    if (!bids || !asks) return;
    applyBookSnapshot(tokenId, bids, asks, null);
  } catch (err) {
    console.warn(`[clobRest] fetchBookSnapshot failed for ${tokenId}:`, (err as Error).message);
  }
}

export async function fetchAllBooksRest(tokenIds: string[]): Promise<void> {
  await Promise.allSettled(tokenIds.map(fetchBookSnapshot));
}
