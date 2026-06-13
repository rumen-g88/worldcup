/**
 * Manual decision engine — converts a raw signal into a graded, summarised,
 * human-readable ManualSignal with checklist, exit guidance, invalidation rules,
 * and expiration timestamp.
 *
 * Hard constraints (never violate):
 *   - NO order execution, NO dollar amounts, NO automated stops.
 *   - Sizing guidance is text-only ("≤ 1% of bankroll").
 *   - Every signal carries the standard warning string.
 */

import type {
  ManualSignal,
  SignalGrade,
  RawSignal,
  MarketType,
  TriggerType,
  DisagreementSource,
} from '../types/index.js';
import { SIGNAL_WARNING } from '../types/index.js';
import { config } from '../config.js';
import type { RawSignalResult } from './signalEngine.js';
import { classifyDisagreement, estimateRatingsGapFraction } from './decomposition.js';

// ---------------------------------------------------------------------------
// Grade determination
// ---------------------------------------------------------------------------

function computeGrade(
  signal: RawSignal,
  marketType: MarketType,
  netEdge: number | null,
  fair: number,
  confidence: number,
  bookAgeMs: number,
  feedLagMs: number | null,
  disagreementSource: DisagreementSource,
  triggerType: TriggerType,
  signalAgeSeconds: number,
  modelAlarm: boolean,
  anchorDivergence: boolean,
  fillable: boolean,
): SignalGrade {
  // NO_TRADE or model alarm → D always
  if (signal === 'NO_TRADE' || modelAlarm) return 'D';

  // Not fillable → D
  if (!fillable) return 'D';

  // Ratings-driven disagreement → auto D (model error, not edge)
  if (disagreementSource === 'RATINGS') return 'D';

  // Trigger-age downgrades for in-match events
  if (triggerType === 'GOAL' || triggerType === 'RED_CARD') {
    if (signalAgeSeconds > 240) return 'C';
  }

  // EVENT_REVERSAL always starts at C
  if (triggerType === 'EVENT_REVERSAL') return 'C';

  const ne = netEdge ?? 0;
  const aNetEdge = marketType === 'WINNER' ? config.GRADE_A_NET_EDGE_WINNER : config.GRADE_A_NET_EDGE_ADVANCE;
  const bNetEdge = marketType === 'WINNER' ? config.GRADE_B_NET_EDGE_WINNER : config.GRADE_B_NET_EDGE_ADVANCE;
  const aRelative = marketType === 'WINNER' ? config.GRADE_A_RELATIVE_EDGE_WINNER : 0; // not used for ADVANCE

  const meetsAEdge = ne >= aNetEdge &&
    (marketType !== 'WINNER' || ne >= aRelative * Math.max(fair, 0.001));
  const meetsBEdge = ne >= bNetEdge;

  // Grade A conditions
  if (
    meetsAEdge &&
    confidence >= config.GRADE_A_CONFIDENCE &&
    bookAgeMs <= config.GRADE_A_BOOK_AGE_MS &&
    (feedLagMs === null || feedLagMs <= config.GRADE_A_FEED_LAG_MS) &&
    disagreementSource === 'STRUCTURE' &&
    !anchorDivergence &&
    (triggerType !== 'GOAL' && triggerType !== 'RED_CARD' || signalAgeSeconds <= 120)
  ) {
    return 'A';
  }

  // Grade B conditions
  if (
    meetsBEdge &&
    confidence >= config.GRADE_B_CONFIDENCE &&
    (disagreementSource === 'STRUCTURE' || disagreementSource === 'IN_MATCH') &&
    (triggerType !== 'GOAL' && triggerType !== 'RED_CARD' || signalAgeSeconds <= 240)
  ) {
    return 'B';
  }

  // Grade C: positive netEdge with weaker conditions, or anchor divergence, or mixed
  if (ne > 0 || anchorDivergence || disagreementSource === 'MIXED') return 'C';

  return 'D';
}

// ---------------------------------------------------------------------------
// Expiration
// ---------------------------------------------------------------------------

const LIFESPAN_MAP: Record<TriggerType, number | null> = {
  GOAL: config.LIFESPAN_GOAL,
  RED_CARD: config.LIFESPAN_RED_CARD,
  EVENT_REVERSAL: config.LIFESPAN_EVENT_REVERSAL,
  HALFTIME: null,
  FULL_TIME: config.LIFESPAN_FULL_TIME,
  NEWS: config.LIFESPAN_NEWS,
  BASELINE: config.LIFESPAN_BASELINE,
  UNKNOWN: config.LIFESPAN_UNKNOWN,
};

function computeExpiresAt(triggerType: TriggerType, createdAt: Date): Date | null {
  const lifespanSec = LIFESPAN_MAP[triggerType];
  if (lifespanSec === null) return null;
  return new Date(createdAt.getTime() + lifespanSec * 1000);
}

// ---------------------------------------------------------------------------
// Suggested action text
// ---------------------------------------------------------------------------

function buildSuggestedAction(signal: RawSignal, grade: SignalGrade, marketType: MarketType, netEdge: number | null): string {
  if (signal === 'NO_TRADE') return 'No action. Monitor for improved conditions.';

  const sizeGuidance: Record<SignalGrade, string> = {
    A: 'Consider ≤ 1% of bankroll if all checklist items pass.',
    B: 'Consider ≤ 0.5% of bankroll if all checklist items pass.',
    C: 'Observe only / paper trade. Do not size real positions on a C-grade signal.',
    D: 'No action. Grade D signal.',
  };

  const legText: Record<RawSignal, string> = {
    BUY_YES: 'Buy YES token',
    BUY_NO: 'Buy NO token (bearish view)',
    SELL_HELD_YES: 'Sell held YES token',
    NO_TRADE: 'No action',
  };

  const edgeText = netEdge !== null ? ` (net edge: +${(netEdge * 100).toFixed(2)}¢/share after fees)` : '';
  return `${legText[signal]}${edgeText}. ${sizeGuidance[grade]}`;
}

// ---------------------------------------------------------------------------
// Summary text
// ---------------------------------------------------------------------------

function buildSummary(raw: RawSignalResult, grade: SignalGrade): string {
  const direction = raw.rawSignal === 'BUY_YES' ? 'UNDER-PRICED'
    : raw.rawSignal === 'BUY_NO' ? 'OVER-PRICED'
    : raw.rawSignal === 'SELL_HELD_YES' ? 'OVER-PRICED'
    : 'FAIR';

  const fairPct = (raw.fair * 100).toFixed(1);
  const midPct = raw.marketMid !== null ? `${(raw.marketMid * 100).toFixed(1)}%` : 'unknown';
  const stderrPct = (raw.mcStderr * 100).toFixed(2);
  const edgeText = raw.netEdge !== null
    ? ` Net executable edge: ${(raw.netEdge * 100).toFixed(2)}¢/share.`
    : '';

  return `[Grade ${grade}] ${raw.teamName} ${raw.marketType} appears ${direction}. ` +
    `Model fair: ${fairPct}% (±${stderrPct}%). Market mid: ${midPct}.${edgeText} ` +
    `Driver: ${raw.disagreementSource}. Trigger: ${raw.triggerDescription}.`;
}

// ---------------------------------------------------------------------------
// Checklist
// ---------------------------------------------------------------------------

const BASE_CHECKLIST: string[] = [
  'Confirm you are looking at the correct token (YES vs NO) for this team.',
  'Verify the orderbook is live and not stale (check last update timestamp).',
  'Check for any recent goals, cards, or VAR events in the match.',
  'Confirm no VAR review is currently in progress.',
  'Verify news: no undisclosed injury, suspension, or lineup change.',
  'Cross-check with a second odds source (Betfair, pinnacle) before acting.',
];

function buildChecklist(signal: RawSignal, trigger: TriggerType, grade: SignalGrade): string[] {
  const list = [...BASE_CHECKLIST];
  if (trigger === 'GOAL') {
    list.push('Confirm the goal has NOT been reversed by VAR since this signal was emitted.');
    list.push('Verify the goal scorer/minute matches API-Football data.');
  }
  if (trigger === 'RED_CARD') {
    list.push('Confirm the red card stands (no appeal overturned yet).');
  }
  if (trigger === 'EVENT_REVERSAL') {
    list.push('This signal was triggered by a VAR reversal. Verify the current official score.');
  }
  if (signal === 'BUY_NO') {
    list.push('Confirm NO token fill price — do not use 1 − YES mid as a proxy for the executable price.');
  }
  if (grade === 'A' || grade === 'B') {
    list.push('Check intended size is ≤ position limit for this market type.');
  }
  return list;
}

// ---------------------------------------------------------------------------
// Invalidation rules
// ---------------------------------------------------------------------------

function buildInvalidationRules(raw: RawSignalResult): string[] {
  const rules: string[] = [
    'Signal is invalidated immediately on EVENT_REVERSAL (VAR) of any goal/card that triggered it.',
    'Invalidated if modelAlarm activates (mean advance-market gap exceeds 6% for >10 min).',
    'Invalidated when signal expires (see expiresAt).',
  ];

  if (raw.triggerType === 'GOAL') {
    rules.push('Invalidated if the triggering goal is overturned by VAR.');
    rules.push('Invalidated if a new goal in the same match significantly changes group outcomes.');
  }
  if (raw.triggerType === 'RED_CARD') {
    rules.push('Invalidated if the red card is rescinded or the affected player returns.');
  }
  if (raw.marketType === 'ADVANCE') {
    rules.push('Invalidated if the group standings no longer support the modelled advance path.');
  }
  rules.push('Review and re-evaluate on any new match event, regardless of expiry status.');
  return rules;
}

// ---------------------------------------------------------------------------
// Exit / stop guidance
// ---------------------------------------------------------------------------

function computeExitTarget(signal: RawSignal, fair: number, mcStderr: number): number | null {
  if (signal === 'NO_TRADE') return null;
  if (signal === 'BUY_YES' || signal === 'BUY_NO') {
    // Take profit toward market: fair + 1×mcStderr
    return Math.min(1, fair + mcStderr);
  }
  // SELL_HELD_YES: fair − 1×mcStderr
  return Math.max(0, fair - mcStderr);
}

function computeStopReviewLevel(signal: RawSignal, marketType: MarketType, fair: number, mcStderr: number, vwapFill: number | null): number | null {
  // WINNER markets: no price stop (price noise at longshot levels — review on events only)
  if (marketType === 'WINNER') return null;
  if (signal === 'NO_TRADE') return null;

  // ADVANCE markets: entry ± max(0.05, 3×mcStderr)
  const delta = Math.max(0.05, 3 * mcStderr);
  const entry = vwapFill ?? fair;

  if (signal === 'BUY_YES' || signal === 'BUY_NO') return Math.max(0, entry - delta);
  return Math.min(1, entry + delta);
}

// ---------------------------------------------------------------------------
// Main: build full ManualSignal
// ---------------------------------------------------------------------------

export function buildManualSignal(
  raw: RawSignalResult,
  options: {
    modelAlarm?: boolean;
    anchorDivergence?: boolean;
    pHomeModel?: number;
    pHomeMarket?: number | null;
  } = {},
): ManualSignal {
  const createdAt = new Date();
  const {
    modelAlarm = false,
    anchorDivergence = false,
    pHomeModel,
    pHomeMarket,
  } = options;

  // Compute fill metrics
  const fillable = raw.rawSignal !== 'NO_TRADE' && raw.vwapFill !== null && raw.netEdge !== null;

  // Refined disagreement source via decomposition
  let disagreementSource: DisagreementSource = raw.disagreementSource;
  if (raw.rawSignal !== 'NO_TRADE' && raw.marketMid !== null) {
    const totalGap = Math.abs(raw.fair - raw.marketMid);
    const ratingsGapFraction = (pHomeModel !== undefined && pHomeMarket !== undefined)
      ? estimateRatingsGapFraction({ pHomeModel: pHomeModel!, pHomeMarket: pHomeMarket ?? null, totalGap })
      : 0;

    const decomp = classifyDisagreement({
      fair: raw.fair,
      marketMid: raw.marketMid,
      ratingsGapFraction,
      anchorDivergence,
    });
    disagreementSource = decomp.source;
  }

  const signalAgeSeconds = 0; // at creation; callers should update when serving

  const grade = computeGrade(
    raw.rawSignal,
    raw.marketType,
    raw.netEdge,
    raw.fair,
    raw.confidence,
    raw.bookAgeMs,
    raw.feedLagMs,
    disagreementSource,
    raw.triggerType,
    signalAgeSeconds,
    modelAlarm,
    anchorDivergence,
    fillable,
  );

  const expiresAt = computeExpiresAt(raw.triggerType, createdAt);

  return {
    team: raw.teamName,
    marketType: raw.marketType,
    rawSignal: raw.rawSignal,
    marketLeg: raw.marketLeg,
    grade,
    fair: raw.fair,
    vwapFill: raw.vwapFill,
    netEdge: raw.netEdge,
    mcStderr: raw.mcStderr,
    confidence: raw.confidence,
    disagreementSource,
    suggestedManualAction: buildSuggestedAction(raw.rawSignal, grade, raw.marketType, raw.netEdge),
    signalSummary: buildSummary({ ...raw, disagreementSource }, grade),
    manualChecklist: buildChecklist(raw.rawSignal, raw.triggerType, grade),
    exitTarget: computeExitTarget(raw.rawSignal, raw.fair, raw.mcStderr),
    stopReviewLevel: computeStopReviewLevel(raw.rawSignal, raw.marketType, raw.fair, raw.mcStderr, raw.vwapFill),
    invalidationRules: buildInvalidationRules(raw),
    triggerType: raw.triggerType,
    triggerDescription: raw.triggerDescription,
    bookAgeMs: raw.bookAgeMs,
    feedLagMs: raw.feedLagMs,
    createdAt: createdAt.toISOString(),
    expiresAt: expiresAt?.toISOString() ?? null,
    signalAgeSeconds,
    isExpired: false,
    noTradeReasons: raw.noTradeReasons.map(String),
    warning: SIGNAL_WARNING,
  };
}

// ---------------------------------------------------------------------------
// Grade a signal at a point in time (for serving from DB)
// ---------------------------------------------------------------------------

export function reGradeSignalAtAge(
  signal: ManualSignal,
  nowMs: number,
): ManualSignal {
  const createdMs = new Date(signal.createdAt).getTime();
  const signalAgeSeconds = Math.floor((nowMs - createdMs) / 1000);
  const isExpired = signal.expiresAt !== null && nowMs > new Date(signal.expiresAt).getTime();

  const grade = computeGrade(
    signal.rawSignal,
    signal.marketType,
    signal.netEdge,
    signal.fair,
    signal.confidence,
    signal.bookAgeMs,
    signal.feedLagMs,
    signal.disagreementSource,
    signal.triggerType,
    signalAgeSeconds,
    signal.noTradeReasons.includes('MODEL_ALARM'),
    false, // anchorDivergence — not stored on ManualSignal, use D as conservative
    signal.vwapFill !== null,
  );

  return { ...signal, grade, signalAgeSeconds, isExpired };
}
