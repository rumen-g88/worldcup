import { apifbClient } from '../apiFootball/client.js';
import { stripMargin } from './overround.js';
import { saveOddsSnapshot } from '../../db/repo/oddsRepo.js';
import type { OddsProvider } from './oddsProvider.js';
import type { MatchOdds } from '../../types/index.js';
import { config } from '../../config.js';

// API-Football odds bookmaker preference (use first match-winner market found)
const PREFERRED_BOOKMAKERS = ['Bet365', 'William Hill', 'Pinnacle', 'Betfair'];
const MATCH_WINNER_BET_NAME = 'Match Winner';

interface ApifbOddsBookmaker {
  bookmaker: { id: number; name: string };
  bets: Array<{
    name: string;
    values: Array<{ value: string; odd: string }>;
  }>;
}

interface ApifbOddsResponse {
  fixture: { id: number };
  bookmakers: ApifbOddsBookmaker[];
}

function extractMatchWinner(
  bookmakers: ApifbOddsBookmaker[],
): { homeDec: number; drawDec: number; awayDec: number; bookmakerName: string } | null {
  // Try preferred bookmakers first, then any
  const sorted = [
    ...bookmakers.filter((b) => PREFERRED_BOOKMAKERS.includes(b.bookmaker.name)),
    ...bookmakers.filter((b) => !PREFERRED_BOOKMAKERS.includes(b.bookmaker.name)),
  ];

  for (const bm of sorted) {
    const bet = bm.bets.find((b) => b.name === MATCH_WINNER_BET_NAME);
    if (!bet) continue;

    const homeVal = bet.values.find((v) => v.value === 'Home');
    const drawVal = bet.values.find((v) => v.value === 'Draw');
    const awayVal = bet.values.find((v) => v.value === 'Away');

    if (!homeVal || !drawVal || !awayVal) continue;

    const homeDec = parseFloat(homeVal.odd);
    const drawDec = parseFloat(drawVal.odd);
    const awayDec = parseFloat(awayVal.odd);

    if (homeDec > 1 && drawDec > 1 && awayDec > 1) {
      return { homeDec, drawDec, awayDec, bookmakerName: bm.bookmaker.name };
    }
  }

  return null;
}

async function fetchOdds(fixtureId: number, isLive: boolean): Promise<MatchOdds | null> {
  try {
    const res = await apifbClient.get<{ response: ApifbOddsResponse[] }>('/odds', {
      params: { fixture: fixtureId, ...(isLive ? { live: 'all' } : {}) },
    });

    const data = res.data.response[0];
    if (!data) return null;

    const extracted = extractMatchWinner(data.bookmakers);
    if (!extracted) return null;

    const { homeDec, drawDec, awayDec, bookmakerName } = extracted;
    const { pHome, pDraw, pAway } = stripMargin(homeDec, drawDec, awayDec);

    const odds: MatchOdds = {
      fixtureId,
      provider: `apifootball:${bookmakerName}`,
      takenAt: new Date(),
      homeDec,
      drawDec,
      awayDec,
      pHome,
      pDraw,
      pAway,
      isLive,
    };

    await saveOddsSnapshot(odds, data);
    return odds;
  } catch (err) {
    console.warn(`[apiFootballOdds] fetch failed for fixture ${fixtureId}:`, (err as Error).message);
    return null;
  }
}

export const apiFootballOddsProvider: OddsProvider = {
  name: 'api-football',
  getPreMatchOdds: (fixtureId) => fetchOdds(fixtureId, false),
  getLiveOdds: (fixtureId) => fetchOdds(fixtureId, true),
};
