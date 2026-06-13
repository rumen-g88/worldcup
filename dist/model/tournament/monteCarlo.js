"use strict";
/**
 * Layer 4 — Full-tournament Monte Carlo simulator.
 *
 * Each simulation:
 *   1. For each group: sample remaining fixture results (live matches use conditional matrices).
 *   2. Resolve group tables → top 2 + best-thirds.
 *   3. Allocate 32 R32 participants and run the knockout bracket.
 *   4. Tally per-team: advanced (R32), winner.
 *
 * N = config.N_SIMS (default 100k).
 * Invariant before DB write: WINNER fairs sum to 1.0 ± 0.005; ADVANCE fair ≥ WINNER fair.
 *
 * Performance target: 100k sims < 5s on a typical laptop.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.runMonteCarlo = runMonteCarlo;
exports.checkInvariants = checkInvariants;
const dixonColes_js_1 = require("../match/dixonColes.js");
const groupResolver_js_1 = require("./groupResolver.js");
const knockout_js_1 = require("./knockout.js");
const simCache_js_1 = require("./simCache.js");
const fitRatings_js_1 = require("../ratings/fitRatings.js");
const format2026_js_1 = require("./format2026.js");
// ---------------------------------------------------------------------------
// Main simulation loop
// ---------------------------------------------------------------------------
function runMonteCarlo(input) {
    const t0 = performance.now();
    const { seed, nSims, groups, fixtures, rho, mu } = input;
    const rng = (0, fitRatings_js_1.createRng)(seed);
    // Clear knockout CDF cache so it's rebuilt with current ratings for this run
    (0, knockout_js_1.clearKnockoutCache)();
    // Pre-build fixture matrices and CDFs once; avoid per-sim cache lookups in hot loop
    const fixtureCdfs = new Map();
    for (const fix of fixtures) {
        if (fix.actualHomeGoals !== null && fix.actualAwayGoals !== null) {
            fixtureCdfs.set(fix.fixtureId, null); // already played — no sampling needed
        }
        else {
            const mat = (0, simCache_js_1.getOrBuildMatrix)(fix.fixtureInput);
            fixtureCdfs.set(fix.fixtureId, (0, dixonColes_js_1.buildCdf)(mat));
        }
    }
    // Accumulators
    const winCount = new Map();
    const advanceCount = new Map();
    for (const teams of groups.values()) {
        for (const t of teams) {
            winCount.set(t.teamId, 0);
            advanceCount.set(t.teamId, 0);
        }
    }
    // Group fixture lookup: groupCode → list of fixtures
    const fixturesByGroup = new Map();
    for (const fix of fixtures) {
        const list = fixturesByGroup.get(fix.groupCode) ?? [];
        list.push(fix);
        fixturesByGroup.set(fix.groupCode, list);
    }
    for (let sim = 0; sim < nSims; sim++) {
        const groupResults = new Map();
        // ---- Group stage ----
        for (const gCode of format2026_js_1.GROUPS) {
            const groupFixtures = fixturesByGroup.get(gCode) ?? [];
            const results = [];
            for (const fix of groupFixtures) {
                const cdf = fixtureCdfs.get(fix.fixtureId);
                if (cdf === null || (fix.actualHomeGoals !== null && fix.actualAwayGoals !== null)) {
                    // Match already played — use actual result
                    results.push({
                        homeTeamId: fix.homeTeamId,
                        awayTeamId: fix.awayTeamId,
                        homeGoals: fix.actualHomeGoals,
                        awayGoals: fix.actualAwayGoals,
                    });
                }
                else if (cdf) {
                    // Sample using pre-built CDF (binary search — O(log 121))
                    const score = (0, dixonColes_js_1.sampleFromCdf)(cdf, rng());
                    results.push({
                        homeTeamId: fix.homeTeamId,
                        awayTeamId: fix.awayTeamId,
                        homeGoals: score.home,
                        awayGoals: score.away,
                    });
                }
            }
            groupResults.set(gCode, results);
        }
        // ---- Group resolution ----
        const r32Participants = [];
        const thirdsEntries = [];
        for (const gCode of format2026_js_1.GROUPS) {
            const teamRows = groups.get(gCode) ?? [];
            const teamIds = teamRows.map((t) => t.teamId);
            const results = groupResults.get(gCode) ?? [];
            const resolved = (0, groupResolver_js_1.resolveGroup)(teamIds, gCode, results, rng);
            // First and second always advance
            const toKoTeam = (row) => {
                if (!row)
                    return null;
                const t = teamRows.find((x) => x.teamId === row.teamId);
                if (!t)
                    return null;
                return { teamId: t.teamId, attack: t.attack, defence: t.defence };
            };
            const first = toKoTeam(resolved.first);
            const second = toKoTeam(resolved.second);
            if (first)
                r32Participants.push(first);
            if (second)
                r32Participants.push(second);
            if (resolved.third)
                thirdsEntries.push({ ...resolved.third, groupCode: gCode });
        }
        // ---- Select best 8 thirds ----
        const best8Thirds = (0, groupResolver_js_1.selectBestThirds)(thirdsEntries, rng);
        const thirdsGroupCodes = best8Thirds.map((t) => t.groupCode);
        (0, format2026_js_1.allocateThirds)(thirdsGroupCodes); // TODO: use allocation map to order r32Participants correctly
        for (const third of best8Thirds) {
            const gCode = third.groupCode;
            const teamRows = groups.get(gCode) ?? [];
            const t = teamRows.find((x) => x.teamId === third.teamId);
            if (t)
                r32Participants.push({ teamId: t.teamId, attack: t.attack, defence: t.defence });
        }
        // Mark all R32 participants as "advanced"
        for (const p of r32Participants) {
            advanceCount.set(p.teamId, (advanceCount.get(p.teamId) ?? 0) + 1);
        }
        // ---- Knockout bracket ----
        // Use first 32 participants (winners first, then runners-up, then thirds)
        const bracket32 = r32Participants.slice(0, 32);
        while (bracket32.length < 32) {
            // Pad if needed (shouldn't happen with correct group data)
            bracket32.push(bracket32[0]);
        }
        const rounds = (0, knockout_js_1.simulateBracket)(bracket32, mu, rho, rng);
        // Round 6 = tournament winner
        for (const [teamId, round] of rounds) {
            if (round === 6) {
                winCount.set(teamId, (winCount.get(teamId) ?? 0) + 1);
            }
        }
    }
    // ---- Compute probabilities ----
    const winnerProb = new Map();
    const advanceProb = new Map();
    const mcStderr = new Map();
    for (const [teamId, count] of winCount) {
        const p = count / nSims;
        winnerProb.set(teamId, p);
        mcStderr.set(teamId, Math.sqrt(p * (1 - p) / nSims));
    }
    for (const [teamId, count] of advanceCount) {
        advanceProb.set(teamId, count / nSims);
    }
    return {
        winnerProb,
        advanceProb,
        mcStderr,
        nSims,
        durationMs: performance.now() - t0,
    };
}
function checkInvariants(output) {
    const violations = [];
    let winnerSum = 0;
    for (const [teamId, p] of output.winnerProb) {
        winnerSum += p;
        if (p < 0 || p > 1)
            violations.push(`teamId=${teamId} winner p out of [0,1]: ${p}`);
        const advP = output.advanceProb.get(teamId) ?? 0;
        if (advP < p - 1e-6) {
            violations.push(`teamId=${teamId} winner p (${p}) > advance p (${advP})`);
        }
    }
    const sumDiff = Math.abs(winnerSum - 1.0);
    if (sumDiff > 0.005) {
        violations.push(`winner probs sum to ${winnerSum.toFixed(5)}, expected 1.0 ± 0.005`);
    }
    return { passed: violations.length === 0, winnerSum, violations };
}
