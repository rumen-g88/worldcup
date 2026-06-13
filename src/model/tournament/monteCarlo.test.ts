import { describe, it, expect } from 'vitest';
import { runMonteCarlo, checkInvariants } from './monteCarlo.js';
import { createRng } from '../ratings/fitRatings.js';
import type { McInput, SimTeam, SimFixture } from './monteCarlo.js';
import type { GroupCode } from './format2026.js';
import { buildScorelineMatrix } from '../match/dixonColes.js';
import type { FixtureInput } from '../tournament/simCache.js';
import { GROUPS } from './format2026.js';

// ---------------------------------------------------------------------------
// Build a synthetic MC input with 48 teams (equal ratings)
// ---------------------------------------------------------------------------

const MU = Math.log(1.2);
const RHO = -0.05;
const N_TEAMS = 48;
const N_GROUPS = 12;
const TEAMS_PER_GROUP = 4;

function buildSyntheticInput(seed: number, nSims = 1000): McInput {
  // Equal attack/defence for all teams → symmetric tournament
  const groups = new Map<GroupCode, SimTeam[]>();
  let teamId = 1;

  for (const gc of GROUPS) {
    const teamList: SimTeam[] = [];
    for (let t = 0; t < TEAMS_PER_GROUP; t++) {
      teamList.push({ teamId: teamId++, groupCode: gc, attack: 0, defence: 0 });
    }
    groups.set(gc, teamList);
  }

  // Build round-robin fixtures for each group (6 fixtures each = 72 total)
  const fixtures: SimFixture[] = [];
  let fixtureId = 1;

  for (const [gc, teamList] of groups) {
    for (let i = 0; i < teamList.length; i++) {
      for (let j = i + 1; j < teamList.length; j++) {
        const home = teamList[i]!;
        const away = teamList[j]!;
        const lambdaH = Math.exp(MU + home.attack - away.defence);
        const lambdaA = Math.exp(MU + away.attack - home.defence);

        const fixtureInput: FixtureInput = {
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

describe('runMonteCarlo — determinism', () => {
  it('same seed + inputs produces identical output', () => {
    const input = buildSyntheticInput(12345, 500);
    const out1 = runMonteCarlo(input);
    const out2 = runMonteCarlo({ ...input });

    // All win probabilities must match exactly
    for (const [teamId, p1] of out1.winnerProb) {
      expect(out2.winnerProb.get(teamId)).toBe(p1);
    }
  });

  it('different seed produces different output', () => {
    const out1 = runMonteCarlo(buildSyntheticInput(111, 500));
    const out2 = runMonteCarlo(buildSyntheticInput(999, 500));

    let anyDiff = false;
    for (const [teamId, p1] of out1.winnerProb) {
      if (p1 !== out2.winnerProb.get(teamId)) { anyDiff = true; break; }
    }
    expect(anyDiff).toBe(true);
  });
});

describe('runMonteCarlo — symmetric ratings sanity', () => {
  it('all teams have approximately equal winner probability when ratings are equal', () => {
    const out = runMonteCarlo(buildSyntheticInput(42, 5000));
    const expectedP = 1 / N_TEAMS; // ~0.02083 for 48 teams
    const mcErr = 2 * Math.sqrt(expectedP * (1 - expectedP) / 5000); // 2σ

    for (const [, p] of out.winnerProb) {
      expect(p).toBeGreaterThanOrEqual(0);
      expect(p).toBeGreaterThanOrEqual(expectedP - 4 * mcErr);
      expect(p).toBeLessThanOrEqual(expectedP + 4 * mcErr);
    }
  });

  it('advance probability >= winner probability for every team', () => {
    const out = runMonteCarlo(buildSyntheticInput(42, 2000));
    for (const [teamId, winP] of out.winnerProb) {
      const advP = out.advanceProb.get(teamId) ?? 0;
      expect(advP).toBeGreaterThanOrEqual(winP - 1e-9); // allow tiny float error
    }
  });
});

describe('checkInvariants', () => {
  it('passes for a valid symmetric simulation', () => {
    const out = runMonteCarlo(buildSyntheticInput(42, 5000));
    const inv = checkInvariants(out);
    expect(inv.passed).toBe(true);
    expect(inv.violations).toHaveLength(0);
    expect(Math.abs(inv.winnerSum - 1.0)).toBeLessThanOrEqual(0.005);
  });
});

describe('runMonteCarlo — performance', () => {
  it('100k sims complete in under 15s', () => {
    const input = buildSyntheticInput(777, 100_000);
    const t0 = performance.now();
    const out = runMonteCarlo(input);
    const elapsed = performance.now() - t0;
    expect(out.nSims).toBe(100_000);
    // Target is <5s on a fast machine; 15s gives headroom for CI/slow hosts
    expect(elapsed).toBeLessThan(15_000);
    console.log(`[perf] 100k sims: ${Math.round(elapsed)}ms`);
  }, 20_000); // vitest timeout
});
