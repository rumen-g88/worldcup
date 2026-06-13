"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.apiFootballOddsProvider = void 0;
const client_js_1 = require("../apiFootball/client.js");
const overround_js_1 = require("./overround.js");
const oddsRepo_js_1 = require("../../db/repo/oddsRepo.js");
// API-Football odds bookmaker preference (use first match-winner market found)
const PREFERRED_BOOKMAKERS = ['Bet365', 'William Hill', 'Pinnacle', 'Betfair'];
const MATCH_WINNER_BET_NAME = 'Match Winner';
function extractMatchWinner(bookmakers) {
    // Try preferred bookmakers first, then any
    const sorted = [
        ...bookmakers.filter((b) => PREFERRED_BOOKMAKERS.includes(b.bookmaker.name)),
        ...bookmakers.filter((b) => !PREFERRED_BOOKMAKERS.includes(b.bookmaker.name)),
    ];
    for (const bm of sorted) {
        const bet = bm.bets.find((b) => b.name === MATCH_WINNER_BET_NAME);
        if (!bet)
            continue;
        const homeVal = bet.values.find((v) => v.value === 'Home');
        const drawVal = bet.values.find((v) => v.value === 'Draw');
        const awayVal = bet.values.find((v) => v.value === 'Away');
        if (!homeVal || !drawVal || !awayVal)
            continue;
        const homeDec = parseFloat(homeVal.odd);
        const drawDec = parseFloat(drawVal.odd);
        const awayDec = parseFloat(awayVal.odd);
        if (homeDec > 1 && drawDec > 1 && awayDec > 1) {
            return { homeDec, drawDec, awayDec, bookmakerName: bm.bookmaker.name };
        }
    }
    return null;
}
async function fetchOdds(fixtureId, isLive) {
    try {
        const res = await client_js_1.apifbClient.get('/odds', {
            params: { fixture: fixtureId, ...(isLive ? { live: 'all' } : {}) },
        });
        const data = res.data.response[0];
        if (!data)
            return null;
        const extracted = extractMatchWinner(data.bookmakers);
        if (!extracted)
            return null;
        const { homeDec, drawDec, awayDec, bookmakerName } = extracted;
        const { pHome, pDraw, pAway } = (0, overround_js_1.stripMargin)(homeDec, drawDec, awayDec);
        const odds = {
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
        await (0, oddsRepo_js_1.saveOddsSnapshot)(odds, data);
        return odds;
    }
    catch (err) {
        console.warn(`[apiFootballOdds] fetch failed for fixture ${fixtureId}:`, err.message);
        return null;
    }
}
exports.apiFootballOddsProvider = {
    name: 'api-football',
    getPreMatchOdds: (fixtureId) => fetchOdds(fixtureId, false),
    getLiveOdds: (fixtureId) => fetchOdds(fixtureId, true),
};
