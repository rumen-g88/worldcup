import { describe, it, expect } from 'vitest';
import {
  poissonProb,
  buildScorelineMatrix,
  pWinDrawLoss,
  sampleScoreline,
  sampleFromCdf,
  buildCdf,
  expectedGoals,
} from './dixonColes.js';
import { createRng } from '../ratings/fitRatings.js';

describe('poissonProb', () => {
  it('matches known values', () => {
    // Poisson(0, 1.5) = e^{-1.5} ≈ 0.2231
    expect(poissonProb(0, 1.5)).toBeCloseTo(Math.exp(-1.5), 5);
    // Poisson(2, 2.0) = e^{-2} * 4 / 2 = 2e^{-2} ≈ 0.2707
    expect(poissonProb(2, 2.0)).toBeCloseTo(2 * Math.exp(-2), 5);
  });

  it('returns 0 for impossible event with lambda <= 0', () => {
    expect(poissonProb(1, 0)).toBe(0);
  });
});

describe('buildScorelineMatrix', () => {
  it('produces a matrix with entries summing to 1.0', () => {
    const mat = buildScorelineMatrix(1.5, 1.2, -0.05);
    let sum = 0;
    for (let h = 0; h <= 10; h++) {
      for (let a = 0; a <= 10; a++) {
        sum += mat[h]![a]!;
      }
    }
    expect(sum).toBeCloseTo(1.0, 5);
  });

  it('all entries are non-negative', () => {
    const mat = buildScorelineMatrix(1.8, 1.3, -0.1);
    for (let h = 0; h <= 10; h++) {
      for (let a = 0; a <= 10; a++) {
        expect(mat[h]![a]!).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('clamps extreme rho values', () => {
    // Should not throw or produce negative entries
    expect(() => buildScorelineMatrix(1.5, 1.2, 0.5)).not.toThrow();
    expect(() => buildScorelineMatrix(1.5, 1.2, -0.9)).not.toThrow();
    const mat = buildScorelineMatrix(1.5, 1.2, -0.9);
    for (let h = 0; h <= 10; h++) {
      for (let a = 0; a <= 10; a++) {
        expect(mat[h]![a]!).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('symmetric lambdas produce ~equal W/D/L when lambdaH = lambdaA', () => {
    const mat = buildScorelineMatrix(1.5, 1.5, 0);
    const { pHome, pDraw, pAway } = pWinDrawLoss(mat);
    expect(pHome).toBeCloseTo(pAway, 3);
  });

  it('higher lambdaH → higher pHome', () => {
    const mat1 = buildScorelineMatrix(2.5, 0.8, -0.05);
    const mat2 = buildScorelineMatrix(0.8, 2.5, -0.05);
    const { pHome: p1 } = pWinDrawLoss(mat1);
    const { pHome: p2 } = pWinDrawLoss(mat2);
    expect(p1).toBeGreaterThan(p2);
  });

  it('probabilities sum to 1 after pWinDrawLoss', () => {
    const mat = buildScorelineMatrix(1.4, 1.1, -0.08);
    const { pHome, pDraw, pAway } = pWinDrawLoss(mat);
    expect(pHome + pDraw + pAway).toBeCloseTo(1.0, 8);
  });
});

describe('pWinDrawLoss', () => {
  it('draws are non-trivial (at least 10% for balanced match)', () => {
    const mat = buildScorelineMatrix(1.3, 1.3, -0.05);
    const { pDraw } = pWinDrawLoss(mat);
    expect(pDraw).toBeGreaterThan(0.1);
  });
});

describe('sampleScoreline', () => {
  it('produces integer scores in [0, 10]', () => {
    const mat = buildScorelineMatrix(1.5, 1.2, -0.05);
    for (let i = 0; i < 100; i++) {
      const { home, away } = sampleScoreline(mat, i / 100);
      expect(home).toBeGreaterThanOrEqual(0);
      expect(home).toBeLessThanOrEqual(10);
      expect(away).toBeGreaterThanOrEqual(0);
      expect(away).toBeLessThanOrEqual(10);
    }
  });

  it('is deterministic for the same input', () => {
    const mat = buildScorelineMatrix(1.5, 1.2, -0.05);
    const r1 = sampleScoreline(mat, 0.42);
    const r2 = sampleScoreline(mat, 0.42);
    expect(r1).toEqual(r2);
  });

  it('stat test: sample distribution approximates matrix (10k samples)', () => {
    const mat = buildScorelineMatrix(1.5, 1.5, 0);
    const { pHome: expectedPH } = pWinDrawLoss(mat);
    const rng = createRng(1234);
    let homeWins = 0;
    const N = 10000;
    for (let i = 0; i < N; i++) {
      const { home, away } = sampleScoreline(mat, rng());
      if (home > away) homeWins++;
    }
    expect(homeWins / N).toBeCloseTo(expectedPH, 1);
  });
});

describe('buildCdf + sampleFromCdf', () => {
  it('CDF ends at approximately 1.0', () => {
    const mat = buildScorelineMatrix(1.5, 1.2, -0.05);
    const cdf = buildCdf(mat);
    expect(cdf[120]).toBeCloseTo(1.0, 5);
  });

  it('gives same distribution as sampleScoreline', () => {
    const mat = buildScorelineMatrix(1.5, 1.5, 0);
    const cdf = buildCdf(mat);
    const { pHome: expectedPH } = pWinDrawLoss(mat);
    const rng = createRng(9999);
    let homeWins = 0;
    const N = 10000;
    for (let i = 0; i < N; i++) {
      const { home, away } = sampleFromCdf(cdf, rng());
      if (home > away) homeWins++;
    }
    expect(homeWins / N).toBeCloseTo(expectedPH, 1);
  });
});

describe('expectedGoals', () => {
  it('returns approximately lambdaH and lambdaA for small rho', () => {
    const lambdaH = 1.5;
    const lambdaA = 1.1;
    const mat = buildScorelineMatrix(lambdaH, lambdaA, 0);
    const { home, away } = expectedGoals(mat);
    expect(home).toBeCloseTo(lambdaH, 1);
    expect(away).toBeCloseTo(lambdaA, 1);
  });
});
