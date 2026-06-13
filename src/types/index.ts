// ---------------------------------------------------------------------------
// DB row types
// ---------------------------------------------------------------------------

export interface TeamRow {
  id: number;
  canonical_name: string;
  group_code: string | null;
  apifootball_id: number | null;
  fifa_rank: number | null;
}

export interface TeamAliasRow {
  canonical: string;
  polymarket_name: string | null;
  apifootball_id: number | null;
  odds_provider_name: string | null;
}

export interface MarketRow {
  id: number;
  polymarket_market_id: string | null;
  condition_id: string | null;
  market_type: 'WINNER' | 'ADVANCE';
  team_id: number;
  yes_token_id: string | null;
  no_token_id: string | null;
  tick_size: number | null;
  active: number;
}

export interface FixtureRow {
  id: number;
  apifootball_fixture_id: number;
  group_code: string | null;
  home_team_id: number | null;
  away_team_id: number | null;
  kickoff_utc: Date | null;
  status: string | null;
  home_goals: number;
  away_goals: number;
  stage: string | null;
}

export interface MatchEventRow {
  id: number;
  fixture_id: number;
  type: string;
  team_id: number | null;
  minute: number | null;
  provider_ts: Date | null;
  detected_ts: Date;
  feed_lag_ms: number | null;
  reversal_of: number | null;
  raw_json: unknown;
}

// ---------------------------------------------------------------------------
// Orderbook / Polymarket types
// ---------------------------------------------------------------------------

export interface OrderBookEntry {
  price: number; // raw 0-1
  size: number;  // shares
}

export interface L2Book {
  tokenId: string;
  bids: OrderBookEntry[]; // sorted desc by price
  asks: OrderBookEntry[]; // sorted asc by price
  bestBid: number | null;
  bestAsk: number | null;
  /** USD depth at best bid level. Calculation: size × raw price. Assumption: size = number of shares (each settles at $1 if YES wins). */
  bidDepthUsd: number;
  /** USD depth at best ask level. Same calculation assumption. */
  askDepthUsd: number;
  lastUpdateTs: number | null; // exchange timestamp (ms), null if not provided
  receivedTs: number;          // local Date.now() when message was received
  stale: boolean;
}

// Polymarket CLOB REST — market discovery payload shape (subset)
export interface PolymarketToken {
  token_id: string;
  outcome: string; // team name as Polymarket labels it
}

export interface PolymarketMarket {
  market_slug: string;
  question: string;
  condition_id: string;
  tokens: PolymarketToken[];
  minimum_tick_size: number;
  active: boolean;
  closed: boolean;
  market_type?: string;
}

// Polymarket CLOB WebSocket message types (market channel)
export type PolymarketWsMessageType =
  | 'book'
  | 'price_change'
  | 'last_trade_price'
  | 'tick_size_change';

export interface PolymarketWsBookEntry {
  price: string;
  size: string;
}

export interface PolymarketWsMessage {
  event_type?: PolymarketWsMessageType;
  type?: PolymarketWsMessageType;
  asset_id?: string;
  bids?: PolymarketWsBookEntry[];
  asks?: PolymarketWsBookEntry[];
  price?: string; // for price_change
  side?: 'BUY' | 'SELL';
  size?: string;
  timestamp?: string; // ISO string
}

// ---------------------------------------------------------------------------
// API-Football types
// ---------------------------------------------------------------------------

export interface ApifbFixtureStatus {
  long?: string;
  short: string;
  elapsed: number | null;
}

export interface ApifbFixture {
  fixture: {
    id: number;
    date: string;
    status: ApifbFixtureStatus;
  };
  league: { id: number; name: string; season: number };
  teams: {
    home: { id: number; name: string; logo: string };
    away: { id: number; name: string; logo: string };
  };
  goals: { home: number | null; away: number | null };
  score: {
    halftime: { home: number | null; away: number | null };
    fulltime: { home: number | null; away: number | null };
  };
}

export interface ApifbEvent {
  time: { elapsed: number; extra: number | null };
  team: { id: number; name: string };
  player: { id: number | null; name: string | null };
  assist: { id: number | null; name: string | null };
  type: string;   // 'Goal' | 'Card' | 'subst' | 'Var'
  detail: string; // 'Normal Goal' | 'Yellow Card' | 'Red Card' | 'Missed Penalty' | 'Goal cancelled' | ...
  comments?: string | null;
}

export interface ApifbFixtureWithEvents extends ApifbFixture {
  events: ApifbEvent[];
}

export interface ApifbStandingTeam {
  team: { id: number; name: string };
  rank: number;
  points: number;
  goalsDiff: number;
  group: string;
  form: string | null;
  status: string;
  all: { played: number; win: number; draw: number; lose: number; goals: { for: number; against: number } };
}

export interface ApifbLineupPlayer {
  player: { id: number; name: string; number: number; pos: string };
  startXI: boolean;
}

// ---------------------------------------------------------------------------
// Odds provider types
// ---------------------------------------------------------------------------

export interface MatchOdds {
  fixtureId: number;
  provider: string;
  takenAt: Date;
  homeDec: number;
  drawDec: number;
  awayDec: number;
  pHome: number;  // de-margined
  pDraw: number;
  pAway: number;
  isLive: boolean;
}

// ---------------------------------------------------------------------------
// Internal model / engine types
// ---------------------------------------------------------------------------

/** 11×11 matrix of P(homeGoals=h, awayGoals=a), h and a in [0..10] */
export type ScorelineMatrix = number[][];

export interface TeamRating {
  teamId: number;
  attack: number;
  defence: number;
  modelVersion: string;
  fittedAt: Date;
}

export interface SimResult {
  runId: number;
  runAt: Date;
  durationMs: number;
  seed: string;
  fairPrices: Map<number, { winner: number; advance: number; mcStderr: number }>;
}

// ---------------------------------------------------------------------------
// Signal types
// ---------------------------------------------------------------------------

export type RawSignal = 'BUY_YES' | 'BUY_NO' | 'SELL_HELD_YES' | 'NO_TRADE';
export type SignalGrade = 'A' | 'B' | 'C' | 'D';
export type MarketType = 'WINNER' | 'ADVANCE';
export type TriggerType =
  | 'GOAL'
  | 'RED_CARD'
  | 'EVENT_REVERSAL'
  | 'HALFTIME'
  | 'FULL_TIME'
  | 'NEWS'
  | 'BASELINE'
  | 'UNKNOWN';
export type DisagreementSource = 'STRUCTURE' | 'IN_MATCH' | 'RATINGS' | 'MIXED' | 'NONE';

export interface ManualSignal {
  team: string;
  marketType: MarketType;
  rawSignal: RawSignal;
  marketLeg: string;
  grade: SignalGrade;
  fair: number;
  vwapFill: number | null;
  netEdge: number | null;
  mcStderr: number;
  confidence: number;
  disagreementSource: DisagreementSource;
  suggestedManualAction: string;
  signalSummary: string;
  manualChecklist: string[];
  exitTarget: number | null;
  stopReviewLevel: number | null;
  invalidationRules: string[];
  triggerType: TriggerType;
  triggerDescription: string;
  bookAgeMs: number;
  feedLagMs: number | null;
  createdAt: string;
  expiresAt: string | null;
  signalAgeSeconds: number;
  isExpired: boolean;
  noTradeReasons: string[];
  warning: string;
}

export const SIGNAL_WARNING =
  'Signal is decision support only. It is not financial advice and does not execute trades. ' +
  'Verify orderbook, news, VAR status, and match state manually before trading.';
