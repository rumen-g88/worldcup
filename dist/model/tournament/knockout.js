"use strict";
/**
 * Knockout stage simulator.
 *
 * Each match:
 *   1. Draw scoreline from ScorelineMatrix (90-min result).
 *   2. If draw → extra time: re-simulate with λs scaled to 30/90 × remaining_frac.
 *   3. If still draw → penalty shootout: P(win) = 0.5 + κ(aH − aA), clamped to [0.35, 0.65].
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.clearKnockoutCache = clearKnockoutCache;
exports.simulateKnockoutMatch = simulateKnockoutMatch;
exports.simulateBracket = simulateBracket;
const dixonColes_js_1 = require("../match/dixonColes.js");
const config_js_1 = require("../../config.js");
// Module-level CDF cache keyed by "homeAttack:homeDef:awayAttack:awayDef:mu:rho"
// At most 48×48=2304 unique pairings; each entry ~1KB → ~2MB total.
const knockoutCdfCache = new Map();
const knockoutCdfCacheET = new Map();
function getKnockoutCdf(home, away, mu, rho) {
    const key = `${home.attack.toFixed(4)}:${home.defence.toFixed(4)}:${away.attack.toFixed(4)}:${away.defence.toFixed(4)}:${mu.toFixed(4)}:${rho.toFixed(4)}`;
    let cdf90 = knockoutCdfCache.get(key);
    let cdfET = knockoutCdfCacheET.get(key);
    if (!cdf90) {
        const lH = Math.exp(mu + home.attack - away.defence);
        const lA = Math.exp(mu + away.attack - home.defence);
        cdf90 = (0, dixonColes_js_1.buildCdf)((0, dixonColes_js_1.buildScorelineMatrix)(lH, lA, rho));
        cdfET = (0, dixonColes_js_1.buildCdf)((0, dixonColes_js_1.buildScorelineMatrix)(lH / 3, lA / 3, rho));
        knockoutCdfCache.set(key, cdf90);
        knockoutCdfCacheET.set(key, cdfET);
    }
    return { cdf90, cdfET: cdfET };
}
function clearKnockoutCache() {
    knockoutCdfCache.clear();
    knockoutCdfCacheET.clear();
}
/** Returns the winner's teamId. */
function simulateKnockoutMatch(home, away, mu, rho, rng) {
    // 90-minute match (neutral venue) — use pairing-keyed CDF cache
    const { cdf90, cdfET } = getKnockoutCdf(home, away, mu, rho);
    const score90 = (0, dixonColes_js_1.sampleFromCdf)(cdf90, rng());
    if (score90.home > score90.away)
        return home.teamId;
    if (score90.home < score90.away)
        return away.teamId;
    // Extra time: 30 min (λ × 1/3)
    const scoreET = (0, dixonColes_js_1.sampleFromCdf)(cdfET, rng());
    const totalHome = score90.home + scoreET.home;
    const totalAway = score90.away + scoreET.away;
    if (totalHome > totalAway)
        return home.teamId;
    if (totalHome < totalAway)
        return away.teamId;
    // Penalties: P(home win) = 0.5 + κ(aH − aA), clamped
    const pHomePen = Math.max(0.35, Math.min(0.65, 0.5 + config_js_1.config.PENALTY_KAPPA * (home.attack - away.attack)));
    return rng() < pHomePen ? home.teamId : away.teamId;
}
/**
 * Simulate a full knockout bracket from a list of R32 participants.
 *
 * participants: 32 teams in bracket order (index 0-31).
 *   Match 1: teams[0] vs teams[1], Match 2: teams[2] vs teams[3], ...
 *   Winners advance: [win(M1), win(M2), win(M3), win(M4), ...]
 *   R16: pairs of R32 winners from same half
 *   QF, SF, Final: same pairing rule
 *
 * Returns a map from teamId → furthest round reached (1=R32, 2=R16, 3=QF, 4=SF, 5=Final, 6=Winner)
 */
function simulateBracket(participants, mu, rho, rng) {
    const rounds = new Map();
    for (const p of participants)
        rounds.set(p.teamId, 1); // all made R32
    let current = [...participants];
    let roundNum = 1;
    while (current.length > 1) {
        roundNum++;
        const nextRound = [];
        for (let i = 0; i < current.length; i += 2) {
            const home = current[i];
            const away = current[i + 1];
            const winnerId = simulateKnockoutMatch(home, away, mu, rho, rng);
            const winner = winnerId === home.teamId ? home : away;
            nextRound.push(winner);
            // Mark winner's round (winner gets overwritten to higher round in next iteration)
            rounds.set(winnerId, roundNum);
        }
        current = nextRound;
    }
    if (current[0]) {
        // Final winner gets round 6
        rounds.set(current[0].teamId, 6);
    }
    return rounds;
}
