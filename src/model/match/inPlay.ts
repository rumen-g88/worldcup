/**
 * Layer 3 — In-match conditional re-simulation.
 *
 * Given pre-match λs and current match state, computes remaining-time λs by applying
 * state multipliers (score, man advantage, late-game intensity) then returns a conditional
 * ScorelineMatrix for the final result.
 *
 * The output is the FINAL scoreline distribution (including already-scored goals).
 */

import { buildScorelineMatrix } from './dixonColes.js';
import type { ScorelineMatrix } from '../../types/index.js';
import { config } from '../../config.js';

export interface MatchState {
  minuteElapsed: number;   // 0–90+ (use 95 for added time in 2H)
  homeGoals: number;
  awayGoals: number;
  homeRedCards: number;
  awayRedCards: number;
  isExtraTime: boolean;
  /** Optionally provided from API-Football status (in case of suspended matches etc.) */
  statusShort?: string;
}

interface NewsAdjustmentInput {
  teamId: number;
  goalsDelta: number; // λ shift to apply to this team's attacking λ
}

const REGULATION_MINUTES = 90;
const ET_MINUTES = 30;

/**
 * Compute effective remaining match minutes, accounting for expected stoppage time.
 *
 * At minute 85 in regulation, the real expected remaining playing time is ~12 min
 * (5 regulation + 7 stoppage), not 5. Without this fix, the in-play model
 * severely underestimates late-game goal probability — the largest systematic bias.
 *
 * Effective total = REGULATION_MINUTES + STOPPAGE_1H_MIN + STOPPAGE_2H_MIN
 * (120 for ET; no extra stoppage modelled in ET).
 */
function computeEffectiveRemaining(minuteElapsed: number, isExtraTime: boolean): number {
  if (isExtraTime) {
    return Math.max(0, REGULATION_MINUTES + ET_MINUTES - minuteElapsed);
  }
  if (minuteElapsed >= REGULATION_MINUTES) {
    // Already in 2H stoppage; count down from end of expected stoppage window
    const stoppageUsed = minuteElapsed - REGULATION_MINUTES;
    return Math.max(0, config.STOPPAGE_2H_MIN - stoppageUsed);
  }
  if (minuteElapsed >= 45) {
    // 2H regulation: add expected 2H stoppage
    return (REGULATION_MINUTES - minuteElapsed) + config.STOPPAGE_2H_MIN;
  }
  // 1H: remaining 1H + 1H stoppage + full 2H + 2H stoppage
  return (45 - minuteElapsed) + config.STOPPAGE_1H_MIN + 45 + config.STOPPAGE_2H_MIN;
}

/**
 * Returns λ_remaining for home and away teams based on match state.
 *
 * Steps:
 *   1. timeRemainingFrac = effectiveRemaining / effectiveTotal (includes stoppage time)
 *   2. Apply score-state multipliers
 *   3. Apply man-advantage multipliers (per red card difference)
 *   4. Apply late-game intensity multiplier for minutes 75+ (incl. stoppage time)
 *   5. Apply news adjustments (goalsDelta shifts log-λ)
 */
export function computeRemainingLambdas(
  lambdaH: number,
  lambdaA: number,
  state: MatchState,
  homeTeamId: number,
  awayTeamId: number,
  newsAdjustments: NewsAdjustmentInput[] = [],
): { lambdaHRem: number; lambdaARem: number } {
  const effectiveTotal = state.isExtraTime
    ? REGULATION_MINUTES + ET_MINUTES
    : REGULATION_MINUTES + config.STOPPAGE_1H_MIN + config.STOPPAGE_2H_MIN;

  const effectiveRemaining = computeEffectiveRemaining(state.minuteElapsed, state.isExtraTime);
  const timeRemainingFrac = effectiveRemaining / effectiveTotal;

  if (timeRemainingFrac <= 0) {
    return { lambdaHRem: 0, lambdaARem: 0 };
  }

  let lH = lambdaH * timeRemainingFrac;
  let lA = lambdaA * timeRemainingFrac;

  // Score-state multipliers
  const scoreDiff = state.homeGoals - state.awayGoals;
  if (scoreDiff === 1) {
    lH *= config.STATE_LEAD_1_OWN;
    lA *= config.STATE_TRAIL_1_OWN;
  } else if (scoreDiff === -1) {
    lH *= config.STATE_TRAIL_1_OWN;
    lA *= config.STATE_LEAD_1_OWN;
  } else if (scoreDiff >= 2) {
    lH *= config.STATE_LEAD_2_OWN;
    lA *= config.STATE_TRAIL_2_OWN;
  } else if (scoreDiff <= -2) {
    lH *= config.STATE_TRAIL_2_OWN;
    lA *= config.STATE_LEAD_2_OWN;
  }

  // Man-advantage multipliers (per red card advantage)
  const manAdv = state.awayRedCards - state.homeRedCards; // +1 means home has man advantage
  if (manAdv > 0) {
    lH *= Math.pow(config.STATE_MAN_ADVANTAGE_OWN, manAdv);
    lA *= Math.pow(config.STATE_MAN_ADVANTAGE_OPP, manAdv);
  } else if (manAdv < 0) {
    lH *= Math.pow(config.STATE_MAN_ADVANTAGE_OPP, -manAdv);
    lA *= Math.pow(config.STATE_MAN_ADVANTAGE_OWN, -manAdv);
  }

  // Late-game intensity: applies from minute 75 through end of stoppage (×STATE_LATE_INTENSITY).
  // For earlier minutes, blend proportionally across the remaining window that falls in the late zone.
  const lateStart = 75;
  if (state.minuteElapsed >= lateStart && !state.isExtraTime) {
    lH *= config.STATE_LATE_INTENSITY;
    lA *= config.STATE_LATE_INTENSITY;
  } else if (state.minuteElapsed < lateStart && !state.isExtraTime) {
    // effectiveRemaining already accounts for stoppage; lateZone = everything from minute 75 onward
    const minutesBeforeLate = lateStart - state.minuteElapsed;
    const remainingInLate = Math.max(0, effectiveRemaining - minutesBeforeLate);
    const lateFrac = effectiveRemaining > 0 ? remainingInLate / effectiveRemaining : 0;
    lH *= 1 + lateFrac * (config.STATE_LATE_INTENSITY - 1);
    lA *= 1 + lateFrac * (config.STATE_LATE_INTENSITY - 1);
  }

  // News adjustments (goalsDelta is an additive λ shift)
  for (const adj of newsAdjustments) {
    if (adj.teamId === homeTeamId) lH = Math.max(0, lH + adj.goalsDelta);
    if (adj.teamId === awayTeamId) lA = Math.max(0, lA + adj.goalsDelta);
  }

  return { lambdaHRem: Math.max(0, lH), lambdaARem: Math.max(0, lA) };
}

/**
 * Build the FINAL conditional scoreline matrix.
 *
 * The conditional matrix represents P(final_home = h, final_away = a | current state).
 * It is constructed by convolving the existing score with the remaining-goals distribution:
 *
 *   P(finalHome = h, finalAway = a) = P(addHome = h - currentH, addAway = a - currentA)
 *
 * where addHome/addAway are drawn from remaining-time Poisson distributions.
 */
export function buildConditionalMatrix(
  lambdaH: number,
  lambdaA: number,
  state: MatchState,
  homeTeamId: number,
  awayTeamId: number,
  rho: number,
  newsAdjustments: NewsAdjustmentInput[] = [],
): ScorelineMatrix {
  const { lambdaHRem, lambdaARem } = computeRemainingLambdas(
    lambdaH, lambdaA, state, homeTeamId, awayTeamId, newsAdjustments,
  );

  if (lambdaHRem <= 0 && lambdaARem <= 0) {
    // Match effectively over — delta distribution on current score
    const N = 11;
    const mat: ScorelineMatrix = Array.from({ length: N }, () => new Array<number>(N).fill(0));
    const h = Math.min(state.homeGoals, 10);
    const a = Math.min(state.awayGoals, 10);
    mat[h]![a] = 1;
    return mat;
  }

  // Use rho only for short-odds early-game scenarios; for late-game, the correction is tiny.
  // For simplicity, apply rho to the remaining distribution as well.
  const remainingMat = buildScorelineMatrix(lambdaHRem, lambdaARem, rho);

  // Shift: final = current + remaining
  const N = 11;
  const mat: ScorelineMatrix = Array.from({ length: N }, () => new Array<number>(N).fill(0));
  let total = 0;

  for (let addH = 0; addH < N; addH++) {
    for (let addA = 0; addA < N; addA++) {
      const finalH = state.homeGoals + addH;
      const finalA = state.awayGoals + addA;
      if (finalH >= N || finalA >= N) continue;
      const p = remainingMat[addH]![addA]!;
      mat[finalH]![finalA]! += p;
      total += p;
    }
  }

  // Normalize (handles truncation of high scores)
  if (total > 0) {
    for (let h = 0; h < N; h++) {
      for (let a = 0; a < N; a++) {
        mat[h]![a]! /= total;
      }
    }
  }

  return mat;
}
