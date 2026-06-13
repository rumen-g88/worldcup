import { describe, it, expect } from 'vitest';
import { computeRemainingLambdas, buildConditionalMatrix } from './inPlay.js';
import { pWinDrawLoss } from './dixonColes.js';
import type { MatchState } from './inPlay.js';

const HOME_ID = 1;
const AWAY_ID = 2;
const LAMBDA_H = 1.5;
const LAMBDA_A = 1.0;
const RHO = -0.05;

describe('computeRemainingLambdas — time fraction', () => {
  it('returns 0 remaining when match is over (past 2H stoppage)', () => {
    // With STOPPAGE_2H_MIN=7, minute 97 is the end of expected playing time.
    const state: MatchState = {
      minuteElapsed: 97,
      homeGoals: 1,
      awayGoals: 0,
      homeRedCards: 0,
      awayRedCards: 0,
      isExtraTime: false,
    };
    const { lambdaHRem, lambdaARem } = computeRemainingLambdas(LAMBDA_H, LAMBDA_A, state, HOME_ID, AWAY_ID);
    expect(lambdaHRem).toBe(0);
    expect(lambdaARem).toBe(0);
  });

  it('scales proportionally to remaining time (accounting for stoppage + late-game boost)', () => {
    const state: MatchState = {
      minuteElapsed: 45,
      homeGoals: 0,
      awayGoals: 0,
      homeRedCards: 0,
      awayRedCards: 0,
      isExtraTime: false,
    };
    const { lambdaHRem } = computeRemainingLambdas(LAMBDA_H, LAMBDA_A, state, HOME_ID, AWAY_ID);
    // At minute 45: effectiveTotal=100 (90+3+7), effectiveRemaining=52 (45+7).
    // timeRemainingFrac = 52/100 = 0.52
    // lateStart=75; minutesBeforeLate=30; remainingInLate=22; lateFrac=22/52
    // multiplier = 1 + (22/52)*0.2 ≈ 1.0846
    // lambdaHRem = 1.5 * 0.52 * 1.0846 ≈ 0.846
    expect(lambdaHRem).toBeCloseTo(0.846, 2);
  });
});

describe('computeRemainingLambdas — score state', () => {
  it('reduces lambda for leading team (1-goal lead)', () => {
    const leading: MatchState = {
      minuteElapsed: 30,
      homeGoals: 1,
      awayGoals: 0,
      homeRedCards: 0,
      awayRedCards: 0,
      isExtraTime: false,
    };
    const trailing: MatchState = {
      ...leading,
      homeGoals: 0,
      awayGoals: 1,
    };

    const { lambdaHRem: lambdaHLeading } = computeRemainingLambdas(LAMBDA_H, LAMBDA_A, leading, HOME_ID, AWAY_ID);
    const { lambdaHRem: lambdaHTrailing } = computeRemainingLambdas(LAMBDA_H, LAMBDA_A, trailing, HOME_ID, AWAY_ID);

    // Home leading → home attacks less; home trailing → home attacks more
    expect(lambdaHLeading).toBeLessThan(lambdaHTrailing);
  });

  it('applies larger multiplier for 2+ goal lead', () => {
    const lead1: MatchState = {
      minuteElapsed: 30,
      homeGoals: 1,
      awayGoals: 0,
      homeRedCards: 0,
      awayRedCards: 0,
      isExtraTime: false,
    };
    const lead2: MatchState = { ...lead1, homeGoals: 2 };

    const { lambdaHRem: h1 } = computeRemainingLambdas(LAMBDA_H, LAMBDA_A, lead1, HOME_ID, AWAY_ID);
    const { lambdaHRem: h2 } = computeRemainingLambdas(LAMBDA_H, LAMBDA_A, lead2, HOME_ID, AWAY_ID);

    // 2-goal lead is defended even more conservatively
    expect(h2).toBeLessThan(h1);
  });
});

describe('computeRemainingLambdas — man advantage', () => {
  it('increases home lambda when away has red card', () => {
    const stateNeutral: MatchState = {
      minuteElapsed: 30,
      homeGoals: 0,
      awayGoals: 0,
      homeRedCards: 0,
      awayRedCards: 0,
      isExtraTime: false,
    };
    const stateManAdv: MatchState = { ...stateNeutral, awayRedCards: 1 };

    const { lambdaHRem: neutral } = computeRemainingLambdas(LAMBDA_H, LAMBDA_A, stateNeutral, HOME_ID, AWAY_ID);
    const { lambdaHRem: manAdv } = computeRemainingLambdas(LAMBDA_H, LAMBDA_A, stateManAdv, HOME_ID, AWAY_ID);

    expect(manAdv).toBeGreaterThan(neutral);
  });
});

describe('buildConditionalMatrix — at full time', () => {
  it('produces delta distribution when match is over (past 2H stoppage)', () => {
    // Minute 97 = 90 + 7 stoppage → effectiveRemaining = 0 → final score locked in.
    const state: MatchState = {
      minuteElapsed: 97,
      homeGoals: 2,
      awayGoals: 1,
      homeRedCards: 0,
      awayRedCards: 0,
      isExtraTime: false,
    };
    const mat = buildConditionalMatrix(LAMBDA_H, LAMBDA_A, state, HOME_ID, AWAY_ID, RHO);
    expect(mat[2]![1]).toBeCloseTo(1.0, 6);
    expect(mat[1]![2]).toBeCloseTo(0.0, 6);
  });

  it('sums to 1.0', () => {
    const state: MatchState = {
      minuteElapsed: 60,
      homeGoals: 1,
      awayGoals: 1,
      homeRedCards: 0,
      awayRedCards: 0,
      isExtraTime: false,
    };
    const mat = buildConditionalMatrix(LAMBDA_H, LAMBDA_A, state, HOME_ID, AWAY_ID, RHO);
    let sum = 0;
    for (let h = 0; h <= 10; h++) {
      for (let a = 0; a <= 10; a++) {
        sum += mat[h]![a]!;
      }
    }
    expect(sum).toBeCloseTo(1.0, 5);
  });

  it('team up 2-0 at minute 80 has home win probability > 0.95', () => {
    const state: MatchState = {
      minuteElapsed: 80,
      homeGoals: 2,
      awayGoals: 0,
      homeRedCards: 0,
      awayRedCards: 0,
      isExtraTime: false,
    };
    const mat = buildConditionalMatrix(LAMBDA_H, LAMBDA_A, state, HOME_ID, AWAY_ID, RHO);
    const { pHome } = pWinDrawLoss(mat);
    expect(pHome).toBeGreaterThan(0.95);
  });
});
