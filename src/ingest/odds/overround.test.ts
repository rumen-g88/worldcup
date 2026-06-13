import { describe, it, expect } from 'vitest';
import { stripProportional, stripPower, stripShin, stripMargin, decToImplied } from './overround.js';

describe('decToImplied', () => {
  it('converts 2.00 → 0.5', () => {
    expect(decToImplied(2.0)).toBeCloseTo(0.5);
  });

  it('throws for odds <= 1', () => {
    expect(() => decToImplied(1.0)).toThrow();
    expect(() => decToImplied(0.5)).toThrow();
  });
});

describe('stripProportional', () => {
  it('produces probs summing to 1.0', () => {
    const { pHome, pDraw, pAway } = stripProportional(2.1, 3.4, 3.6);
    expect(pHome + pDraw + pAway).toBeCloseTo(1.0, 8);
  });

  it('handles fair odds (no margin) with identity result', () => {
    // 3-way equal: each at 3.0 → 1/3 each
    const { pHome, pDraw, pAway } = stripProportional(3.0, 3.0, 3.0);
    expect(pHome).toBeCloseTo(1 / 3, 5);
    expect(pDraw).toBeCloseTo(1 / 3, 5);
    expect(pAway).toBeCloseTo(1 / 3, 5);
  });

  it('strips overround — result equals raw/sum for each outcome', () => {
    // 5% overround: raws are 0.42 + 0.315 + 0.315 = 1.05
    // proportional: pHome = 0.42 / 1.05 = 0.4 (LESS than raw 0.42)
    const homeDec = 1 / 0.42; // raw implied 0.42
    const drawDec = 1 / 0.315;
    const awayDec = 1 / 0.315;
    const { pHome, pDraw, pAway } = stripProportional(homeDec, drawDec, awayDec);
    expect(pHome).toBeCloseTo(0.42 / 1.05, 8);
    expect(pDraw).toBeCloseTo(0.315 / 1.05, 8);
    expect(pAway).toBeCloseTo(0.315 / 1.05, 8);
  });

  it('handles heavily favoured team correctly', () => {
    // 1.05 home (very short), 15 draw, 20 away
    // raw sum ≈ 0.952 + 0.067 + 0.05 = 1.069 → pHome ≈ 0.891
    const { pHome, pDraw, pAway } = stripProportional(1.05, 15.0, 20.0);
    expect(pHome + pDraw + pAway).toBeCloseTo(1.0, 6);
    expect(pHome).toBeGreaterThan(0.85);
  });
});

describe('stripPower', () => {
  it('produces probs summing to 1.0', () => {
    const { pHome, pDraw, pAway } = stripPower(2.1, 3.4, 3.6);
    expect(pHome + pDraw + pAway).toBeCloseTo(1.0, 7);
  });

  it('no margin case returns original probs', () => {
    // Fair odds: each implied sums to exactly 1
    const { pHome, pDraw, pAway } = stripPower(3.0, 3.0, 3.0);
    expect(pHome + pDraw + pAway).toBeCloseTo(1.0, 7);
    expect(pHome).toBeCloseTo(1 / 3, 5);
  });

  it('gives higher probability than proportional to the favourite (FLB correction)', () => {
    // Power method corrects the favourite-longshot bias: bookmakers add extra margin to longshots,
    // so de-margined true probs for favourites are HIGHER and longshots LOWER vs proportional.
    const homeDec = 1.20;
    const drawDec = 8.5;
    const awayDec = 11.0;
    const prop = stripProportional(homeDec, drawDec, awayDec);
    const power = stripPower(homeDec, drawDec, awayDec);

    expect(power.pHome).toBeGreaterThan(prop.pHome);
    expect(power.pAway).toBeLessThan(prop.pAway);
  });

  it('rejects invalid odds', () => {
    expect(() => stripPower(1.0, 3.0, 3.0)).toThrow();
  });
});

describe('stripShin', () => {
  it('produces probs summing to 1.0', () => {
    const { pHome, pDraw, pAway } = stripShin(2.1, 3.4, 3.6);
    expect(pHome + pDraw + pAway).toBeCloseTo(1.0, 7);
  });

  it('no margin case returns original probs', () => {
    const { pHome, pDraw, pAway } = stripShin(3.0, 3.0, 3.0);
    expect(pHome + pDraw + pAway).toBeCloseTo(1.0, 7);
    expect(pHome).toBeCloseTo(1 / 3, 5);
  });

  it('gives higher probability to favourite, lower to longshot vs proportional (FLB correction)', () => {
    const homeDec = 1.20;
    const drawDec = 8.5;
    const awayDec = 11.0;
    const prop = stripProportional(homeDec, drawDec, awayDec);
    const shin = stripShin(homeDec, drawDec, awayDec);

    expect(shin.pHome).toBeGreaterThan(prop.pHome);
    expect(shin.pAway).toBeLessThan(prop.pAway);
  });

  it('result always sums to 1.0 across varied inputs', () => {
    const cases = [
      [1.5, 4.0, 7.0],
      [2.1, 3.4, 3.6],
      [1.05, 15.0, 20.0],
      [3.5, 3.5, 2.1],
    ] as [number, number, number][];

    for (const [h, d, a] of cases) {
      const { pHome, pDraw, pAway } = stripShin(h, d, a);
      expect(pHome + pDraw + pAway).toBeCloseTo(1.0, 6);
    }
  });
});

describe('stripMargin (default = power)', () => {
  it('matches stripPower result', () => {
    const a = stripMargin(1.8, 3.5, 4.2);
    const b = stripPower(1.8, 3.5, 4.2);
    expect(a.pHome).toBeCloseTo(b.pHome, 10);
    expect(a.pDraw).toBeCloseTo(b.pDraw, 10);
    expect(a.pAway).toBeCloseTo(b.pAway, 10);
  });

  it('result always sums to 1.0 across varied inputs', () => {
    const cases = [
      [1.5, 4.0, 7.0],
      [2.1, 3.4, 3.6],
      [1.05, 15.0, 20.0],
      [3.5, 3.5, 2.1],
    ] as [number, number, number][];

    for (const [h, d, a] of cases) {
      const { pHome, pDraw, pAway } = stripMargin(h, d, a);
      expect(pHome + pDraw + pAway).toBeCloseTo(1.0, 7);
    }
  });
});
