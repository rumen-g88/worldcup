/**
 * Simulation cache — pre-computed ScorelineMatrix per fixture.
 *
 * Cache key: `{fixtureId}:{ratingsVersion}:{matchStateHash}`
 * Matrices are recomputed only when inputs change (ratings refit, live state update,
 * news adjustment change). The MC loop samples from cached matrices → no per-sim rebuild.
 */

import type { ScorelineMatrix } from '../../types/index.js';
import { buildScorelineMatrix } from '../match/dixonColes.js';
import { buildConditionalMatrix } from '../match/inPlay.js';
import type { MatchState } from '../match/inPlay.js';

export interface FixtureInput {
  fixtureId: number;
  homeTeamId: number;
  awayTeamId: number;
  lambdaH: number;
  lambdaA: number;
  rho: number;
  // If non-null, the match is live → use conditional matrix
  liveState: MatchState | null;
  newsAdjustments?: Array<{ teamId: number; goalsDelta: number }>;
}

interface CacheEntry {
  matrix: ScorelineMatrix;
  key: string;
}

function buildCacheKey(input: FixtureInput): string {
  const state = input.liveState;
  const newsKey = (input.newsAdjustments ?? [])
    .map((a) => `${a.teamId}:${a.goalsDelta.toFixed(3)}`)
    .sort()
    .join(',');

  const lH = input.lambdaH.toFixed(5);
  const lA = input.lambdaA.toFixed(5);
  const rho = input.rho.toFixed(5);

  if (!state) {
    return `${input.fixtureId}:pre:${lH}:${lA}:${rho}:${newsKey}`;
  }
  return `${input.fixtureId}:live:${lH}:${lA}:${rho}:${state.minuteElapsed}:${state.homeGoals}:${state.awayGoals}:${state.homeRedCards}:${state.awayRedCards}:${newsKey}`;
}

const cache = new Map<number, CacheEntry>();

export function getOrBuildMatrix(input: FixtureInput): ScorelineMatrix {
  const key = buildCacheKey(input);
  const cached = cache.get(input.fixtureId);

  if (cached && cached.key === key) return cached.matrix;

  const matrix = input.liveState
    ? buildConditionalMatrix(
        input.lambdaH,
        input.lambdaA,
        input.liveState,
        input.homeTeamId,
        input.awayTeamId,
        input.rho,
        input.newsAdjustments,
      )
    : buildScorelineMatrix(input.lambdaH, input.lambdaA, input.rho);

  cache.set(input.fixtureId, { matrix, key });
  return matrix;
}

/** Invalidate cache for a specific fixture (called after live update). */
export function invalidateFixture(fixtureId: number): void {
  cache.delete(fixtureId);
}

/** Invalidate all entries (called after ratings refit). */
export function invalidateAll(): void {
  cache.clear();
}

export function cacheSize(): number {
  return cache.size;
}
