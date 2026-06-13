"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const vitest_1 = require("vitest");
const dixonColes_js_1 = require("./dixonColes.js");
const fitRatings_js_1 = require("../ratings/fitRatings.js");
(0, vitest_1.describe)('poissonProb', () => {
    (0, vitest_1.it)('matches known values', () => {
        // Poisson(0, 1.5) = e^{-1.5} ≈ 0.2231
        (0, vitest_1.expect)((0, dixonColes_js_1.poissonProb)(0, 1.5)).toBeCloseTo(Math.exp(-1.5), 5);
        // Poisson(2, 2.0) = e^{-2} * 4 / 2 = 2e^{-2} ≈ 0.2707
        (0, vitest_1.expect)((0, dixonColes_js_1.poissonProb)(2, 2.0)).toBeCloseTo(2 * Math.exp(-2), 5);
    });
    (0, vitest_1.it)('returns 0 for impossible event with lambda <= 0', () => {
        (0, vitest_1.expect)((0, dixonColes_js_1.poissonProb)(1, 0)).toBe(0);
    });
});
(0, vitest_1.describe)('buildScorelineMatrix', () => {
    (0, vitest_1.it)('produces a matrix with entries summing to 1.0', () => {
        const mat = (0, dixonColes_js_1.buildScorelineMatrix)(1.5, 1.2, -0.05);
        let sum = 0;
        for (let h = 0; h <= 10; h++) {
            for (let a = 0; a <= 10; a++) {
                sum += mat[h][a];
            }
        }
        (0, vitest_1.expect)(sum).toBeCloseTo(1.0, 5);
    });
    (0, vitest_1.it)('all entries are non-negative', () => {
        const mat = (0, dixonColes_js_1.buildScorelineMatrix)(1.8, 1.3, -0.1);
        for (let h = 0; h <= 10; h++) {
            for (let a = 0; a <= 10; a++) {
                (0, vitest_1.expect)(mat[h][a]).toBeGreaterThanOrEqual(0);
            }
        }
    });
    (0, vitest_1.it)('clamps extreme rho values', () => {
        // Should not throw or produce negative entries
        (0, vitest_1.expect)(() => (0, dixonColes_js_1.buildScorelineMatrix)(1.5, 1.2, 0.5)).not.toThrow();
        (0, vitest_1.expect)(() => (0, dixonColes_js_1.buildScorelineMatrix)(1.5, 1.2, -0.9)).not.toThrow();
        const mat = (0, dixonColes_js_1.buildScorelineMatrix)(1.5, 1.2, -0.9);
        for (let h = 0; h <= 10; h++) {
            for (let a = 0; a <= 10; a++) {
                (0, vitest_1.expect)(mat[h][a]).toBeGreaterThanOrEqual(0);
            }
        }
    });
    (0, vitest_1.it)('symmetric lambdas produce ~equal W/D/L when lambdaH = lambdaA', () => {
        const mat = (0, dixonColes_js_1.buildScorelineMatrix)(1.5, 1.5, 0);
        const { pHome, pDraw, pAway } = (0, dixonColes_js_1.pWinDrawLoss)(mat);
        (0, vitest_1.expect)(pHome).toBeCloseTo(pAway, 3);
    });
    (0, vitest_1.it)('higher lambdaH → higher pHome', () => {
        const mat1 = (0, dixonColes_js_1.buildScorelineMatrix)(2.5, 0.8, -0.05);
        const mat2 = (0, dixonColes_js_1.buildScorelineMatrix)(0.8, 2.5, -0.05);
        const { pHome: p1 } = (0, dixonColes_js_1.pWinDrawLoss)(mat1);
        const { pHome: p2 } = (0, dixonColes_js_1.pWinDrawLoss)(mat2);
        (0, vitest_1.expect)(p1).toBeGreaterThan(p2);
    });
    (0, vitest_1.it)('probabilities sum to 1 after pWinDrawLoss', () => {
        const mat = (0, dixonColes_js_1.buildScorelineMatrix)(1.4, 1.1, -0.08);
        const { pHome, pDraw, pAway } = (0, dixonColes_js_1.pWinDrawLoss)(mat);
        (0, vitest_1.expect)(pHome + pDraw + pAway).toBeCloseTo(1.0, 8);
    });
});
(0, vitest_1.describe)('pWinDrawLoss', () => {
    (0, vitest_1.it)('draws are non-trivial (at least 10% for balanced match)', () => {
        const mat = (0, dixonColes_js_1.buildScorelineMatrix)(1.3, 1.3, -0.05);
        const { pDraw } = (0, dixonColes_js_1.pWinDrawLoss)(mat);
        (0, vitest_1.expect)(pDraw).toBeGreaterThan(0.1);
    });
});
(0, vitest_1.describe)('sampleScoreline', () => {
    (0, vitest_1.it)('produces integer scores in [0, 10]', () => {
        const mat = (0, dixonColes_js_1.buildScorelineMatrix)(1.5, 1.2, -0.05);
        for (let i = 0; i < 100; i++) {
            const { home, away } = (0, dixonColes_js_1.sampleScoreline)(mat, i / 100);
            (0, vitest_1.expect)(home).toBeGreaterThanOrEqual(0);
            (0, vitest_1.expect)(home).toBeLessThanOrEqual(10);
            (0, vitest_1.expect)(away).toBeGreaterThanOrEqual(0);
            (0, vitest_1.expect)(away).toBeLessThanOrEqual(10);
        }
    });
    (0, vitest_1.it)('is deterministic for the same input', () => {
        const mat = (0, dixonColes_js_1.buildScorelineMatrix)(1.5, 1.2, -0.05);
        const r1 = (0, dixonColes_js_1.sampleScoreline)(mat, 0.42);
        const r2 = (0, dixonColes_js_1.sampleScoreline)(mat, 0.42);
        (0, vitest_1.expect)(r1).toEqual(r2);
    });
    (0, vitest_1.it)('stat test: sample distribution approximates matrix (10k samples)', () => {
        const mat = (0, dixonColes_js_1.buildScorelineMatrix)(1.5, 1.5, 0);
        const { pHome: expectedPH } = (0, dixonColes_js_1.pWinDrawLoss)(mat);
        const rng = (0, fitRatings_js_1.createRng)(1234);
        let homeWins = 0;
        const N = 10000;
        for (let i = 0; i < N; i++) {
            const { home, away } = (0, dixonColes_js_1.sampleScoreline)(mat, rng());
            if (home > away)
                homeWins++;
        }
        (0, vitest_1.expect)(homeWins / N).toBeCloseTo(expectedPH, 1);
    });
});
(0, vitest_1.describe)('buildCdf + sampleFromCdf', () => {
    (0, vitest_1.it)('CDF ends at approximately 1.0', () => {
        const mat = (0, dixonColes_js_1.buildScorelineMatrix)(1.5, 1.2, -0.05);
        const cdf = (0, dixonColes_js_1.buildCdf)(mat);
        (0, vitest_1.expect)(cdf[120]).toBeCloseTo(1.0, 5);
    });
    (0, vitest_1.it)('gives same distribution as sampleScoreline', () => {
        const mat = (0, dixonColes_js_1.buildScorelineMatrix)(1.5, 1.5, 0);
        const cdf = (0, dixonColes_js_1.buildCdf)(mat);
        const { pHome: expectedPH } = (0, dixonColes_js_1.pWinDrawLoss)(mat);
        const rng = (0, fitRatings_js_1.createRng)(9999);
        let homeWins = 0;
        const N = 10000;
        for (let i = 0; i < N; i++) {
            const { home, away } = (0, dixonColes_js_1.sampleFromCdf)(cdf, rng());
            if (home > away)
                homeWins++;
        }
        (0, vitest_1.expect)(homeWins / N).toBeCloseTo(expectedPH, 1);
    });
});
(0, vitest_1.describe)('expectedGoals', () => {
    (0, vitest_1.it)('returns approximately lambdaH and lambdaA for small rho', () => {
        const lambdaH = 1.5;
        const lambdaA = 1.1;
        const mat = (0, dixonColes_js_1.buildScorelineMatrix)(lambdaH, lambdaA, 0);
        const { home, away } = (0, dixonColes_js_1.expectedGoals)(mat);
        (0, vitest_1.expect)(home).toBeCloseTo(lambdaH, 1);
        (0, vitest_1.expect)(away).toBeCloseTo(lambdaA, 1);
    });
});
