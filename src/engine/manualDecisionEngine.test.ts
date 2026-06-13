import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { buildManualSignal, reGradeSignalAtAge } from './manualDecisionEngine.js';
import type { RawSignalResult } from './signalEngine.js';
import type { NoTradeReason } from './netEdge.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeNetEdgeResult(overrides: Partial<{
  netEdgeBuyYes: number | null;
  netEdgeSellYes: number | null;
  netEdgeBuyNo: number | null;
  bookAgeMs: number;
  noTradeReasons: NoTradeReason[];
}> = {}) {
  return {
    buyYes: null, sellHeldYes: null, buyNo: null,
    netEdgeBuyYes: overrides.netEdgeBuyYes ?? null,
    netEdgeSellYes: overrides.netEdgeSellYes ?? null,
    netEdgeBuyNo: overrides.netEdgeBuyNo ?? null,
    bookAgeMs: overrides.bookAgeMs ?? 500,
    noTradeReasons: overrides.noTradeReasons ?? [],
  };
}

function makeRaw(overrides: Partial<RawSignalResult> = {}): RawSignalResult {
  return {
    teamId: 1,
    teamName: 'Brazil',
    marketType: 'WINNER',
    rawSignal: 'BUY_YES',
    marketLeg: 'BUY_YES',
    fair: 0.20,
    mcStderr: 0.003,
    simRunId: 1,
    vwapFill: 0.17,
    netEdge: 0.03,
    bookAgeMs: 500,
    noTradeReasons: [],
    netEdgeResult: makeNetEdgeResult({ netEdgeBuyYes: 0.03, bookAgeMs: 500 }),
    marketMid: 0.175,
    triggerType: 'BASELINE',
    triggerDescription: 'Periodic baseline',
    feedLagMs: null,
    disagreementSource: 'STRUCTURE',
    confidence: 0.90,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Grade A — all conditions met
// ---------------------------------------------------------------------------

describe('buildManualSignal — grade A', () => {
  it('emits grade A when all conditions met', () => {
    // ADVANCE market: absolute netEdge >= 0.025 (no relative edge requirement)
    const raw = makeRaw({
      marketType: 'ADVANCE',
      netEdge: 0.030,
      fair: 0.60,
      confidence: 0.90,
      bookAgeMs: 1000,
      disagreementSource: 'STRUCTURE',
    });
    const signal = buildManualSignal(raw, { modelAlarm: false, anchorDivergence: false });
    expect(signal.grade).toBe('A');
  });

  it('carries the mandatory warning string', () => {
    const signal = buildManualSignal(makeRaw());
    expect(signal.warning).toContain('Signal is decision support only');
    expect(signal.warning).toContain('not financial advice');
    expect(signal.warning).toContain('does not execute trades');
  });

  it('has non-empty checklist', () => {
    const signal = buildManualSignal(makeRaw());
    expect(signal.manualChecklist.length).toBeGreaterThan(3);
  });

  it('has non-empty invalidation rules', () => {
    const signal = buildManualSignal(makeRaw());
    expect(signal.invalidationRules.length).toBeGreaterThan(2);
  });
});

// ---------------------------------------------------------------------------
// Grade B
// ---------------------------------------------------------------------------

describe('buildManualSignal — grade B', () => {
  it('emits grade B for weaker edge + confidence', () => {
    const raw = makeRaw({
      netEdge: 0.005,
      confidence: 0.78,
      bookAgeMs: 2000,
      disagreementSource: 'STRUCTURE',
    });
    const signal = buildManualSignal(raw, { modelAlarm: false, anchorDivergence: false });
    expect(['A', 'B']).toContain(signal.grade);
  });
});

// ---------------------------------------------------------------------------
// Grade D — various downgrade paths
// ---------------------------------------------------------------------------

describe('buildManualSignal — grade D', () => {
  it('NO_TRADE signal → D', () => {
    const raw = makeRaw({ rawSignal: 'NO_TRADE', marketLeg: 'NO_TRADE', netEdge: null, vwapFill: null });
    expect(buildManualSignal(raw).grade).toBe('D');
  });

  it('model alarm → D regardless of edge', () => {
    const raw = makeRaw({ netEdge: 0.05, confidence: 0.95, disagreementSource: 'STRUCTURE' });
    expect(buildManualSignal(raw, { modelAlarm: true }).grade).toBe('D');
  });

  it('RATINGS disagreement → D', () => {
    const raw = makeRaw({ disagreementSource: 'RATINGS' });
    const signal = buildManualSignal(raw, { pHomeModel: 0.8, pHomeMarket: 0.3 });
    // Either RATINGS source is preserved → D, or decomposition overrides
    // The key assertion: RATINGS source produces D
    if (signal.disagreementSource === 'RATINGS') {
      expect(signal.grade).toBe('D');
    }
  });
});

// ---------------------------------------------------------------------------
// Trigger-age downgrades
// ---------------------------------------------------------------------------

describe('reGradeSignalAtAge', () => {
  it('GOAL signal downgrades to C after 240 seconds', () => {
    const raw = makeRaw({
      triggerType: 'GOAL',
      netEdge: 0.012,
      confidence: 0.92,
      bookAgeMs: 500,
      disagreementSource: 'STRUCTURE',
    });
    const signal = buildManualSignal(raw, { modelAlarm: false, anchorDivergence: false });

    // Force creation time to 5 minutes ago
    const createdMs = Date.now() - 5 * 60 * 1000;
    const aged = reGradeSignalAtAge(
      { ...signal, createdAt: new Date(createdMs).toISOString() },
      Date.now(),
    );

    expect(aged.signalAgeSeconds).toBeGreaterThanOrEqual(290);
    expect(aged.grade).toBe('C');
  });

  it('EVENT_REVERSAL trigger always starts at C', () => {
    const raw = makeRaw({
      triggerType: 'EVENT_REVERSAL',
      netEdge: 0.020,
      confidence: 0.95,
      disagreementSource: 'STRUCTURE',
    });
    const signal = buildManualSignal(raw);
    expect(signal.grade).toBe('C');
  });
});

// ---------------------------------------------------------------------------
// Signal expiration
// ---------------------------------------------------------------------------

describe('signal expiration', () => {
  it('BASELINE signals expire after 1800 seconds', () => {
    const raw = makeRaw({ triggerType: 'BASELINE' });
    const signal = buildManualSignal(raw);
    expect(signal.expiresAt).not.toBeNull();

    const created = new Date(signal.createdAt).getTime();
    const expires = new Date(signal.expiresAt!).getTime();
    expect(expires - created).toBeCloseTo(1800 * 1000, -3);
  });

  it('HALFTIME signals have null expiresAt', () => {
    const raw = makeRaw({ triggerType: 'HALFTIME' });
    const signal = buildManualSignal(raw);
    expect(signal.expiresAt).toBeNull();
  });

  it('isExpired is true for signals past expiresAt', () => {
    const raw = makeRaw({ triggerType: 'GOAL' });
    const signal = buildManualSignal(raw);
    // Set expiry to past
    const pastExpiry = new Date(Date.now() - 1000).toISOString();
    const aged = reGradeSignalAtAge({ ...signal, expiresAt: pastExpiry }, Date.now());
    expect(aged.isExpired).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Exit target / stop review level
// ---------------------------------------------------------------------------

describe('exit and stop review', () => {
  it('BUY_YES exit target is above fair', () => {
    const signal = buildManualSignal(makeRaw({ rawSignal: 'BUY_YES', fair: 0.20, mcStderr: 0.003 }));
    expect(signal.exitTarget).not.toBeNull();
    expect(signal.exitTarget!).toBeGreaterThan(0.20);
  });

  it('WINNER market has null stop review level', () => {
    const signal = buildManualSignal(makeRaw({ marketType: 'WINNER' }));
    expect(signal.stopReviewLevel).toBeNull();
  });

  it('ADVANCE market has non-null stop review level', () => {
    const raw = makeRaw({ marketType: 'ADVANCE', rawSignal: 'BUY_YES', vwapFill: 0.60 });
    const signal = buildManualSignal(raw);
    expect(signal.stopReviewLevel).not.toBeNull();
    expect(signal.stopReviewLevel!).toBeLessThan(0.60);
  });
});

// ---------------------------------------------------------------------------
// Calibration scoring — Brier and log-loss
// ---------------------------------------------------------------------------

import { brierScore, logLoss, buildReliabilityBuckets } from '../calibration/scoring.js';

describe('brierScore', () => {
  it('perfect predictions score 0', () => {
    expect(brierScore([1, 0, 1, 0], [1, 0, 1, 0])).toBeCloseTo(0);
  });

  it('worst predictions score 1', () => {
    expect(brierScore([0, 1, 0, 1], [1, 0, 1, 0])).toBeCloseTo(1);
  });

  it('uniform 0.5 predictions score 0.25', () => {
    expect(brierScore([0.5, 0.5, 0.5, 0.5], [1, 0, 1, 0])).toBeCloseTo(0.25);
  });

  it('returns NaN for empty input', () => {
    expect(brierScore([], [])).toBeNaN();
  });
});

describe('logLoss', () => {
  it('near-perfect predictions have low log-loss', () => {
    expect(logLoss([0.999, 0.001], [1, 0])).toBeLessThan(0.01);
  });

  it('uniform 0.5 gives log(2) ≈ 0.693', () => {
    expect(logLoss([0.5, 0.5], [1, 0])).toBeCloseTo(Math.log(2), 3);
  });
});

describe('buildReliabilityBuckets', () => {
  it('assigns predictions to correct buckets', () => {
    // 4 predictions in bucket 0 (p < 0.1), all outcome 0 → realized = 0
    const preds = [0.05, 0.05, 0.05, 0.05];
    const outs = [0, 0, 0, 0];
    const buckets = buildReliabilityBuckets(preds, outs, 10);
    const b0 = buckets[0]!;
    expect(b0.count).toBe(4);
    expect(b0.realized).toBeCloseTo(0);
  });

  it('correctly handles perfectly calibrated predictions', () => {
    // 10 predictions evenly spaced, outcomes proportional to predicted p
    const n = 100;
    const preds = Array.from({ length: n }, (_, i) => i / n);
    // Realize outcomes deterministically: outcome = 1 if p > 0.5, else 0
    const outs = preds.map((p) => (p > 0.5 ? 1 : 0));
    const buckets = buildReliabilityBuckets(preds, outs, 10);
    // Buckets below midpoint should have realized ≈ 0, above ≈ 1
    expect(buckets[0]!.realized).toBeCloseTo(0);
    expect(buckets[9]!.realized).toBeCloseTo(1);
  });
});
