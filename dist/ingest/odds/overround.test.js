"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const vitest_1 = require("vitest");
const overround_js_1 = require("./overround.js");
(0, vitest_1.describe)('decToImplied', () => {
    (0, vitest_1.it)('converts 2.00 → 0.5', () => {
        (0, vitest_1.expect)((0, overround_js_1.decToImplied)(2.0)).toBeCloseTo(0.5);
    });
    (0, vitest_1.it)('throws for odds <= 1', () => {
        (0, vitest_1.expect)(() => (0, overround_js_1.decToImplied)(1.0)).toThrow();
        (0, vitest_1.expect)(() => (0, overround_js_1.decToImplied)(0.5)).toThrow();
    });
});
(0, vitest_1.describe)('stripProportional', () => {
    (0, vitest_1.it)('produces probs summing to 1.0', () => {
        const { pHome, pDraw, pAway } = (0, overround_js_1.stripProportional)(2.1, 3.4, 3.6);
        (0, vitest_1.expect)(pHome + pDraw + pAway).toBeCloseTo(1.0, 8);
    });
    (0, vitest_1.it)('handles fair odds (no margin) with identity result', () => {
        // 3-way equal: each at 3.0 → 1/3 each
        const { pHome, pDraw, pAway } = (0, overround_js_1.stripProportional)(3.0, 3.0, 3.0);
        (0, vitest_1.expect)(pHome).toBeCloseTo(1 / 3, 5);
        (0, vitest_1.expect)(pDraw).toBeCloseTo(1 / 3, 5);
        (0, vitest_1.expect)(pAway).toBeCloseTo(1 / 3, 5);
    });
    (0, vitest_1.it)('strips overround — result equals raw/sum for each outcome', () => {
        // 5% overround: raws are 0.42 + 0.315 + 0.315 = 1.05
        // proportional: pHome = 0.42 / 1.05 = 0.4 (LESS than raw 0.42)
        const homeDec = 1 / 0.42; // raw implied 0.42
        const drawDec = 1 / 0.315;
        const awayDec = 1 / 0.315;
        const { pHome, pDraw, pAway } = (0, overround_js_1.stripProportional)(homeDec, drawDec, awayDec);
        (0, vitest_1.expect)(pHome).toBeCloseTo(0.42 / 1.05, 8);
        (0, vitest_1.expect)(pDraw).toBeCloseTo(0.315 / 1.05, 8);
        (0, vitest_1.expect)(pAway).toBeCloseTo(0.315 / 1.05, 8);
    });
    (0, vitest_1.it)('handles heavily favoured team correctly', () => {
        // 1.05 home (very short), 15 draw, 20 away
        // raw sum ≈ 0.952 + 0.067 + 0.05 = 1.069 → pHome ≈ 0.891
        const { pHome, pDraw, pAway } = (0, overround_js_1.stripProportional)(1.05, 15.0, 20.0);
        (0, vitest_1.expect)(pHome + pDraw + pAway).toBeCloseTo(1.0, 6);
        (0, vitest_1.expect)(pHome).toBeGreaterThan(0.85);
    });
});
(0, vitest_1.describe)('stripPower', () => {
    (0, vitest_1.it)('produces probs summing to 1.0', () => {
        const { pHome, pDraw, pAway } = (0, overround_js_1.stripPower)(2.1, 3.4, 3.6);
        (0, vitest_1.expect)(pHome + pDraw + pAway).toBeCloseTo(1.0, 7);
    });
    (0, vitest_1.it)('no margin case returns original probs', () => {
        // Fair odds: each implied sums to exactly 1
        const { pHome, pDraw, pAway } = (0, overround_js_1.stripPower)(3.0, 3.0, 3.0);
        (0, vitest_1.expect)(pHome + pDraw + pAway).toBeCloseTo(1.0, 7);
        (0, vitest_1.expect)(pHome).toBeCloseTo(1 / 3, 5);
    });
    (0, vitest_1.it)('gives higher probability than proportional to the favourite (FLB correction)', () => {
        // Power method corrects the favourite-longshot bias: bookmakers add extra margin to longshots,
        // so de-margined true probs for favourites are HIGHER and longshots LOWER vs proportional.
        const homeDec = 1.20;
        const drawDec = 8.5;
        const awayDec = 11.0;
        const prop = (0, overround_js_1.stripProportional)(homeDec, drawDec, awayDec);
        const power = (0, overround_js_1.stripPower)(homeDec, drawDec, awayDec);
        (0, vitest_1.expect)(power.pHome).toBeGreaterThan(prop.pHome);
        (0, vitest_1.expect)(power.pAway).toBeLessThan(prop.pAway);
    });
    (0, vitest_1.it)('rejects invalid odds', () => {
        (0, vitest_1.expect)(() => (0, overround_js_1.stripPower)(1.0, 3.0, 3.0)).toThrow();
    });
});
(0, vitest_1.describe)('stripShin', () => {
    (0, vitest_1.it)('produces probs summing to 1.0', () => {
        const { pHome, pDraw, pAway } = (0, overround_js_1.stripShin)(2.1, 3.4, 3.6);
        (0, vitest_1.expect)(pHome + pDraw + pAway).toBeCloseTo(1.0, 7);
    });
    (0, vitest_1.it)('no margin case returns original probs', () => {
        const { pHome, pDraw, pAway } = (0, overround_js_1.stripShin)(3.0, 3.0, 3.0);
        (0, vitest_1.expect)(pHome + pDraw + pAway).toBeCloseTo(1.0, 7);
        (0, vitest_1.expect)(pHome).toBeCloseTo(1 / 3, 5);
    });
    (0, vitest_1.it)('gives higher probability to favourite, lower to longshot vs proportional (FLB correction)', () => {
        const homeDec = 1.20;
        const drawDec = 8.5;
        const awayDec = 11.0;
        const prop = (0, overround_js_1.stripProportional)(homeDec, drawDec, awayDec);
        const shin = (0, overround_js_1.stripShin)(homeDec, drawDec, awayDec);
        (0, vitest_1.expect)(shin.pHome).toBeGreaterThan(prop.pHome);
        (0, vitest_1.expect)(shin.pAway).toBeLessThan(prop.pAway);
    });
    (0, vitest_1.it)('result always sums to 1.0 across varied inputs', () => {
        const cases = [
            [1.5, 4.0, 7.0],
            [2.1, 3.4, 3.6],
            [1.05, 15.0, 20.0],
            [3.5, 3.5, 2.1],
        ];
        for (const [h, d, a] of cases) {
            const { pHome, pDraw, pAway } = (0, overround_js_1.stripShin)(h, d, a);
            (0, vitest_1.expect)(pHome + pDraw + pAway).toBeCloseTo(1.0, 6);
        }
    });
});
(0, vitest_1.describe)('stripMargin (default = power)', () => {
    (0, vitest_1.it)('matches stripPower result', () => {
        const a = (0, overround_js_1.stripMargin)(1.8, 3.5, 4.2);
        const b = (0, overround_js_1.stripPower)(1.8, 3.5, 4.2);
        (0, vitest_1.expect)(a.pHome).toBeCloseTo(b.pHome, 10);
        (0, vitest_1.expect)(a.pDraw).toBeCloseTo(b.pDraw, 10);
        (0, vitest_1.expect)(a.pAway).toBeCloseTo(b.pAway, 10);
    });
    (0, vitest_1.it)('result always sums to 1.0 across varied inputs', () => {
        const cases = [
            [1.5, 4.0, 7.0],
            [2.1, 3.4, 3.6],
            [1.05, 15.0, 20.0],
            [3.5, 3.5, 2.1],
        ];
        for (const [h, d, a] of cases) {
            const { pHome, pDraw, pAway } = (0, overround_js_1.stripMargin)(h, d, a);
            (0, vitest_1.expect)(pHome + pDraw + pAway).toBeCloseTo(1.0, 7);
        }
    });
});
