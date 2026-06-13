"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const vitest_1 = require("vitest");
const inPlay_js_1 = require("./inPlay.js");
const dixonColes_js_1 = require("./dixonColes.js");
const HOME_ID = 1;
const AWAY_ID = 2;
const LAMBDA_H = 1.5;
const LAMBDA_A = 1.0;
const RHO = -0.05;
(0, vitest_1.describe)('computeRemainingLambdas — time fraction', () => {
    (0, vitest_1.it)('returns 0 remaining when match is over (past 2H stoppage)', () => {
        // With STOPPAGE_2H_MIN=7, minute 97 is the end of expected playing time.
        const state = {
            minuteElapsed: 97,
            homeGoals: 1,
            awayGoals: 0,
            homeRedCards: 0,
            awayRedCards: 0,
            isExtraTime: false,
        };
        const { lambdaHRem, lambdaARem } = (0, inPlay_js_1.computeRemainingLambdas)(LAMBDA_H, LAMBDA_A, state, HOME_ID, AWAY_ID);
        (0, vitest_1.expect)(lambdaHRem).toBe(0);
        (0, vitest_1.expect)(lambdaARem).toBe(0);
    });
    (0, vitest_1.it)('scales proportionally to remaining time (accounting for stoppage + late-game boost)', () => {
        const state = {
            minuteElapsed: 45,
            homeGoals: 0,
            awayGoals: 0,
            homeRedCards: 0,
            awayRedCards: 0,
            isExtraTime: false,
        };
        const { lambdaHRem } = (0, inPlay_js_1.computeRemainingLambdas)(LAMBDA_H, LAMBDA_A, state, HOME_ID, AWAY_ID);
        // At minute 45: effectiveTotal=100 (90+3+7), effectiveRemaining=52 (45+7).
        // timeRemainingFrac = 52/100 = 0.52
        // lateStart=75; minutesBeforeLate=30; remainingInLate=22; lateFrac=22/52
        // multiplier = 1 + (22/52)*0.2 ≈ 1.0846
        // lambdaHRem = 1.5 * 0.52 * 1.0846 ≈ 0.846
        (0, vitest_1.expect)(lambdaHRem).toBeCloseTo(0.846, 2);
    });
});
(0, vitest_1.describe)('computeRemainingLambdas — score state', () => {
    (0, vitest_1.it)('reduces lambda for leading team (1-goal lead)', () => {
        const leading = {
            minuteElapsed: 30,
            homeGoals: 1,
            awayGoals: 0,
            homeRedCards: 0,
            awayRedCards: 0,
            isExtraTime: false,
        };
        const trailing = {
            ...leading,
            homeGoals: 0,
            awayGoals: 1,
        };
        const { lambdaHRem: lambdaHLeading } = (0, inPlay_js_1.computeRemainingLambdas)(LAMBDA_H, LAMBDA_A, leading, HOME_ID, AWAY_ID);
        const { lambdaHRem: lambdaHTrailing } = (0, inPlay_js_1.computeRemainingLambdas)(LAMBDA_H, LAMBDA_A, trailing, HOME_ID, AWAY_ID);
        // Home leading → home attacks less; home trailing → home attacks more
        (0, vitest_1.expect)(lambdaHLeading).toBeLessThan(lambdaHTrailing);
    });
    (0, vitest_1.it)('applies larger multiplier for 2+ goal lead', () => {
        const lead1 = {
            minuteElapsed: 30,
            homeGoals: 1,
            awayGoals: 0,
            homeRedCards: 0,
            awayRedCards: 0,
            isExtraTime: false,
        };
        const lead2 = { ...lead1, homeGoals: 2 };
        const { lambdaHRem: h1 } = (0, inPlay_js_1.computeRemainingLambdas)(LAMBDA_H, LAMBDA_A, lead1, HOME_ID, AWAY_ID);
        const { lambdaHRem: h2 } = (0, inPlay_js_1.computeRemainingLambdas)(LAMBDA_H, LAMBDA_A, lead2, HOME_ID, AWAY_ID);
        // 2-goal lead is defended even more conservatively
        (0, vitest_1.expect)(h2).toBeLessThan(h1);
    });
});
(0, vitest_1.describe)('computeRemainingLambdas — man advantage', () => {
    (0, vitest_1.it)('increases home lambda when away has red card', () => {
        const stateNeutral = {
            minuteElapsed: 30,
            homeGoals: 0,
            awayGoals: 0,
            homeRedCards: 0,
            awayRedCards: 0,
            isExtraTime: false,
        };
        const stateManAdv = { ...stateNeutral, awayRedCards: 1 };
        const { lambdaHRem: neutral } = (0, inPlay_js_1.computeRemainingLambdas)(LAMBDA_H, LAMBDA_A, stateNeutral, HOME_ID, AWAY_ID);
        const { lambdaHRem: manAdv } = (0, inPlay_js_1.computeRemainingLambdas)(LAMBDA_H, LAMBDA_A, stateManAdv, HOME_ID, AWAY_ID);
        (0, vitest_1.expect)(manAdv).toBeGreaterThan(neutral);
    });
});
(0, vitest_1.describe)('buildConditionalMatrix — at full time', () => {
    (0, vitest_1.it)('produces delta distribution when match is over (past 2H stoppage)', () => {
        // Minute 97 = 90 + 7 stoppage → effectiveRemaining = 0 → final score locked in.
        const state = {
            minuteElapsed: 97,
            homeGoals: 2,
            awayGoals: 1,
            homeRedCards: 0,
            awayRedCards: 0,
            isExtraTime: false,
        };
        const mat = (0, inPlay_js_1.buildConditionalMatrix)(LAMBDA_H, LAMBDA_A, state, HOME_ID, AWAY_ID, RHO);
        (0, vitest_1.expect)(mat[2][1]).toBeCloseTo(1.0, 6);
        (0, vitest_1.expect)(mat[1][2]).toBeCloseTo(0.0, 6);
    });
    (0, vitest_1.it)('sums to 1.0', () => {
        const state = {
            minuteElapsed: 60,
            homeGoals: 1,
            awayGoals: 1,
            homeRedCards: 0,
            awayRedCards: 0,
            isExtraTime: false,
        };
        const mat = (0, inPlay_js_1.buildConditionalMatrix)(LAMBDA_H, LAMBDA_A, state, HOME_ID, AWAY_ID, RHO);
        let sum = 0;
        for (let h = 0; h <= 10; h++) {
            for (let a = 0; a <= 10; a++) {
                sum += mat[h][a];
            }
        }
        (0, vitest_1.expect)(sum).toBeCloseTo(1.0, 5);
    });
    (0, vitest_1.it)('team up 2-0 at minute 80 has home win probability > 0.95', () => {
        const state = {
            minuteElapsed: 80,
            homeGoals: 2,
            awayGoals: 0,
            homeRedCards: 0,
            awayRedCards: 0,
            isExtraTime: false,
        };
        const mat = (0, inPlay_js_1.buildConditionalMatrix)(LAMBDA_H, LAMBDA_A, state, HOME_ID, AWAY_ID, RHO);
        const { pHome } = (0, dixonColes_js_1.pWinDrawLoss)(mat);
        (0, vitest_1.expect)(pHome).toBeGreaterThan(0.95);
    });
});
