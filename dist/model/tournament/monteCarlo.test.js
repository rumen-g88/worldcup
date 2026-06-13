"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const vitest_1 = require("vitest");
const monteCarlo_js_1 = require("./monteCarlo.js");
const format2026_js_1 = require("./format2026.js");
// ---------------------------------------------------------------------------
// Build a synthetic MC input with 48 teams (equal ratings)
// ---------------------------------------------------------------------------
const MU = Math.log(1.2);
const RHO = -0.05;
const N_TEAMS = 48;
const N_GROUPS = 12;
const TEAMS_PER_GROUP = 4;
function buildSyntheticInput(seed, nSims = 1000) {
    // Equal attack/defence for all teams → symmetric tournament
    const groups = new Map();
    let teamId = 1;
    for (const gc of format2026_js_1.GROUPS) {
        const teamList = [];
        for (let t = 0; t < TEAMS_PER_GROUP; t++) {
            teamList.push({ teamId: teamId++, groupCode: gc, attack: 0, defence: 0 });
        }
        groups.set(gc, teamList);
    }
    // Build round-robin fixtures for each group (6 fixtures each = 72 total)
    const fixtures = [];
    let fixtureId = 1;
    for (const [gc, teamList] of groups) {
        for (let i = 0; i < teamList.length; i++) {
            for (let j = i + 1; j < teamList.length; j++) {
                const home = teamList[i];
                const away = teamList[j];
                const lambdaH = Math.exp(MU + home.attack - away.defence);
                const lambdaA = Math.exp(MU + away.attack - home.defence);
                const fixtureInput = {
                    fixtureId,
                    homeTeamId: home.teamId,
                    awayTeamId: away.teamId,
                    lambdaH,
                    lambdaA,
                    rho: RHO,
                    liveState: null,
                };
                fixtures.push({
                    fixtureId,
                    groupCode: gc,
                    homeTeamId: home.teamId,
                    awayTeamId: away.teamId,
                    actualHomeGoals: null,
                    actualAwayGoals: null,
                    lambdaH,
                    lambdaA,
                    fixtureInput,
                });
                fixtureId++;
            }
        }
    }
    return { seed, nSims, groups, fixtures, rho: RHO, mu: MU };
}
(0, vitest_1.describe)('runMonteCarlo — determinism', () => {
    (0, vitest_1.it)('same seed + inputs produces identical output', () => {
        const input = buildSyntheticInput(12345, 500);
        const out1 = (0, monteCarlo_js_1.runMonteCarlo)(input);
        const out2 = (0, monteCarlo_js_1.runMonteCarlo)({ ...input });
        // All win probabilities must match exactly
        for (const [teamId, p1] of out1.winnerProb) {
            (0, vitest_1.expect)(out2.winnerProb.get(teamId)).toBe(p1);
        }
    });
    (0, vitest_1.it)('different seed produces different output', () => {
        const out1 = (0, monteCarlo_js_1.runMonteCarlo)(buildSyntheticInput(111, 500));
        const out2 = (0, monteCarlo_js_1.runMonteCarlo)(buildSyntheticInput(999, 500));
        let anyDiff = false;
        for (const [teamId, p1] of out1.winnerProb) {
            if (p1 !== out2.winnerProb.get(teamId)) {
                anyDiff = true;
                break;
            }
        }
        (0, vitest_1.expect)(anyDiff).toBe(true);
    });
});
(0, vitest_1.describe)('runMonteCarlo — symmetric ratings sanity', () => {
    (0, vitest_1.it)('all teams have approximately equal winner probability when ratings are equal', () => {
        const out = (0, monteCarlo_js_1.runMonteCarlo)(buildSyntheticInput(42, 5000));
        const expectedP = 1 / N_TEAMS; // ~0.02083 for 48 teams
        const mcErr = 2 * Math.sqrt(expectedP * (1 - expectedP) / 5000); // 2σ
        for (const [, p] of out.winnerProb) {
            (0, vitest_1.expect)(p).toBeGreaterThanOrEqual(0);
            (0, vitest_1.expect)(p).toBeGreaterThanOrEqual(expectedP - 4 * mcErr);
            (0, vitest_1.expect)(p).toBeLessThanOrEqual(expectedP + 4 * mcErr);
        }
    });
    (0, vitest_1.it)('advance probability >= winner probability for every team', () => {
        const out = (0, monteCarlo_js_1.runMonteCarlo)(buildSyntheticInput(42, 2000));
        for (const [teamId, winP] of out.winnerProb) {
            const advP = out.advanceProb.get(teamId) ?? 0;
            (0, vitest_1.expect)(advP).toBeGreaterThanOrEqual(winP - 1e-9); // allow tiny float error
        }
    });
});
(0, vitest_1.describe)('checkInvariants', () => {
    (0, vitest_1.it)('passes for a valid symmetric simulation', () => {
        const out = (0, monteCarlo_js_1.runMonteCarlo)(buildSyntheticInput(42, 5000));
        const inv = (0, monteCarlo_js_1.checkInvariants)(out);
        (0, vitest_1.expect)(inv.passed).toBe(true);
        (0, vitest_1.expect)(inv.violations).toHaveLength(0);
        (0, vitest_1.expect)(Math.abs(inv.winnerSum - 1.0)).toBeLessThanOrEqual(0.005);
    });
});
(0, vitest_1.describe)('runMonteCarlo — performance', () => {
    (0, vitest_1.it)('100k sims complete in under 15s', () => {
        const input = buildSyntheticInput(777, 100_000);
        const t0 = performance.now();
        const out = (0, monteCarlo_js_1.runMonteCarlo)(input);
        const elapsed = performance.now() - t0;
        (0, vitest_1.expect)(out.nSims).toBe(100_000);
        // Target is <5s on a fast machine; 15s gives headroom for CI/slow hosts
        (0, vitest_1.expect)(elapsed).toBeLessThan(15_000);
        console.log(`[perf] 100k sims: ${Math.round(elapsed)}ms`);
    }, 20_000); // vitest timeout
});
