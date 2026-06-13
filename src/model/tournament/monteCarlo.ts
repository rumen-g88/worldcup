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

import { sampleFromCdf, buildCdf } from '../match/dixonColes.js';
import { resolveGroup, selectBestThirds } from './groupResolver.js';
import { simulateBracket, clearKnockoutCache } from './knockout.js';
import { getOrBuildMatrix, type FixtureInput } from './simCache.js';
import { createRng } from '../ratings/fitRatings.js';
import { allocateThirds, GROUPS } from './format2026.js';
import type { GroupCode } from './format2026.js';
import type { GroupMatchResult } from './groupResolver.js';
import type { KnockoutTeam } from './knockout.js';
import { getGlobalParams } from '../ratings/ratingsStore.js';

// ---------------------------------------------------------------------------
// Input types
// ---------------------------------------------------------------------------

export interface SimFixture {
  fixtureId: number;
  groupCode: GroupCode;
  homeTeamId: number;
  awayTeamId: number;
  /** null for unplayed matches */
  actualHomeGoals: number | null;
  actualAwayGoals: number | null;
  lambdaH: number;
  lambdaA: number;
  fixtureInput: FixtureInput;
}

export interface SimTeam {
  teamId: number;
  groupCode: GroupCode;
  attack: number;
  defence: number;
}

export interface McInput {
  seed: number;
  nSims: number;
  groups: Map<GroupCode, SimTeam[]>;
  fixtures: SimFixture[];
  rho: number;
  mu: number;
}

export interface McOutput {
  winnerProb: Map<number, number>;   // teamId → P(win tournament)
  advanceProb: Map<number, number>;  // teamId → P(reach R32)
  mcStderr: Map<number, number>;     // per-team stderr from winner distribution
  nSims: number;
  durationMs: number;
}

// ---------------------------------------------------------------------------
// Main simulation loop
// ---------------------------------------------------------------------------

export function runMonteCarlo(input: McInput): McOutput {
  const t0 = performance.now();
  const { seed, nSims, groups, fixtures, rho, mu } = input;
  const rng = createRng(seed);

  // Clear knockout CDF cache so it's rebuilt with current ratings for this run
  clearKnockoutCache();

  // Pre-build fixture matrices and CDFs once; avoid per-sim cache lookups in hot loop
  const fixtureCdfs = new Map<number, Float64Array | null>();
  for (const fix of fixtures) {
    if (fix.actualHomeGoals !== null && fix.actualAwayGoals !== null) {
      fixtureCdfs.set(fix.fixtureId, null); // already played — no sampling needed
    } else {
      const mat = getOrBuildMatrix(fix.fixtureInput);
      fixtureCdfs.set(fix.fixtureId, buildCdf(mat));
    }
  }

  // Accumulators
  const winCount = new Map<number, number>();
  const advanceCount = new Map<number, number>();
  for (const teams of groups.values()) {
    for (const t of teams) {
      winCount.set(t.teamId, 0);
      advanceCount.set(t.teamId, 0);
    }
  }

  // Group fixture lookup: groupCode → list of fixtures
  const fixturesByGroup = new Map<GroupCode, SimFixture[]>();
  for (const fix of fixtures) {
    const list = fixturesByGroup.get(fix.groupCode) ?? [];
    list.push(fix);
    fixturesByGroup.set(fix.groupCode, list);
  }

  for (let sim = 0; sim < nSims; sim++) {
    const groupResults = new Map<GroupCode, GroupMatchResult[]>();

    // ---- Group stage ----
    for (const gCode of GROUPS) {
      const groupFixtures = fixturesByGroup.get(gCode) ?? [];
      const results: GroupMatchResult[] = [];

      for (const fix of groupFixtures) {
        const cdf = fixtureCdfs.get(fix.fixtureId);
        if (cdf === null || (fix.actualHomeGoals !== null && fix.actualAwayGoals !== null)) {
          // Match already played — use actual result
          results.push({
            homeTeamId: fix.homeTeamId,
            awayTeamId: fix.awayTeamId,
            homeGoals: fix.actualHomeGoals!,
            awayGoals: fix.actualAwayGoals!,
          });
        } else if (cdf) {
          // Sample using pre-built CDF (binary search — O(log 121))
          const score = sampleFromCdf(cdf, rng());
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
    const r32Participants: KnockoutTeam[] = [];
    const thirdsEntries: ReturnType<typeof selectBestThirds>[0][] = [];

    for (const gCode of GROUPS) {
      const teamRows = groups.get(gCode) ?? [];
      const teamIds = teamRows.map((t) => t.teamId);
      const results = groupResults.get(gCode) ?? [];
      const resolved = resolveGroup(teamIds, gCode, results, rng);

      // First and second always advance
      const toKoTeam = (row: typeof resolved.first): KnockoutTeam | null => {
        if (!row) return null;
        const t = teamRows.find((x) => x.teamId === row.teamId);
        if (!t) return null;
        return { teamId: t.teamId, attack: t.attack, defence: t.defence };
      };

      const first = toKoTeam(resolved.first);
      const second = toKoTeam(resolved.second);
      if (first) r32Participants.push(first);
      if (second) r32Participants.push(second);

      if (resolved.third) thirdsEntries.push({ ...resolved.third, groupCode: gCode });
    }

    // ---- Select best 8 thirds ----
    const best8Thirds = selectBestThirds(thirdsEntries as Parameters<typeof selectBestThirds>[0], rng);
    const thirdsGroupCodes = best8Thirds.map((t) => t.groupCode as GroupCode);
    allocateThirds(thirdsGroupCodes); // TODO: use allocation map to order r32Participants correctly

    for (const third of best8Thirds) {
      const gCode = third.groupCode as GroupCode;
      const teamRows = groups.get(gCode) ?? [];
      const t = teamRows.find((x) => x.teamId === third.teamId)!;
      if (t) r32Participants.push({ teamId: t.teamId, attack: t.attack, defence: t.defence });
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
      bracket32.push(bracket32[0]!);
    }

    const rounds = simulateBracket(bracket32, mu, rho, rng);
    // Round 6 = tournament winner
    for (const [teamId, round] of rounds) {
      if (round === 6) {
        winCount.set(teamId, (winCount.get(teamId) ?? 0) + 1);
      }
    }
  }

  // ---- Compute probabilities ----
  const winnerProb = new Map<number, number>();
  const advanceProb = new Map<number, number>();
  const mcStderr = new Map<number, number>();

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

// ---------------------------------------------------------------------------
// Invariant check
// ---------------------------------------------------------------------------

export interface InvariantResult {
  passed: boolean;
  winnerSum: number;
  violations: string[];
}

export function checkInvariants(output: McOutput): InvariantResult {
  const violations: string[] = [];
  let winnerSum = 0;

  for (const [teamId, p] of output.winnerProb) {
    winnerSum += p;
    if (p < 0 || p > 1) violations.push(`teamId=${teamId} winner p out of [0,1]: ${p}`);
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
