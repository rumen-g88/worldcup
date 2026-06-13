"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.config = void 0;
require("dotenv/config");
const zod_1 = require("zod");
const num = (def) => zod_1.z.coerce.number().default(def);
const str = (def) => (def !== undefined ? zod_1.z.string().default(def) : zod_1.z.string());
const schema = zod_1.z.object({
    // Database
    DB_HOST: str('localhost'),
    DB_PORT: num(3306),
    DB_USER: str('root'),
    DB_PASSWORD: str(''),
    DB_NAME: str('worldcup'),
    // API-Football
    API_FOOTBALL_KEY: str(''),
    API_FOOTBALL_BASE_URL: str('https://v3.football.api-sports.io'),
    API_FOOTBALL_LEAGUE_ID: num(1),
    API_FOOTBALL_SEASON: num(2026),
    // Polymarket
    POLYMARKET_WS_URL: str('wss://ws-subscriptions-clob.polymarket.com/ws/market'),
    POLYMARKET_CLOB_URL: str('https://clob.polymarket.com'),
    POLYMARKET_GAMMA_URL: str('https://gamma-api.polymarket.com'),
    MAX_BOOK_AGE_MS: num(5000),
    // Signal model
    INTENDED_SIZE_USD: num(200),
    MAX_SLIPPAGE_TICKS: num(5),
    FEE_PER_SHARE: num(0),
    // Grade thresholds
    GRADE_A_NET_EDGE_WINNER: num(0.006),
    GRADE_A_NET_EDGE_ADVANCE: num(0.025),
    GRADE_A_RELATIVE_EDGE_WINNER: num(0.30),
    GRADE_A_CONFIDENCE: num(0.85),
    GRADE_A_BOOK_AGE_MS: num(3000),
    GRADE_A_FEED_LAG_MS: num(20000),
    GRADE_B_NET_EDGE_WINNER: num(0.004),
    GRADE_B_NET_EDGE_ADVANCE: num(0.015),
    GRADE_B_CONFIDENCE: num(0.75),
    // Model alarm
    MODEL_ALARM_GAP_THRESHOLD: num(0.06),
    MODEL_ALARM_WINDOW_MS: num(600000),
    // Signal expiration lifespans (seconds)
    LIFESPAN_GOAL: num(300),
    LIFESPAN_RED_CARD: num(600),
    LIFESPAN_EVENT_REVERSAL: num(300),
    LIFESPAN_FULL_TIME: num(1800),
    LIFESPAN_NEWS: num(3600),
    LIFESPAN_BASELINE: num(1800),
    LIFESPAN_UNKNOWN: num(300),
    // Monte Carlo
    N_SIMS: num(100000),
    // Polling cadence (ms)
    FOOTBALL_LIVE_POLL_MS: num(15000),
    FOOTBALL_LINEUP_POLL_MS: num(300000),
    FOOTBALL_STANDINGS_POLL_MS: num(600000),
    POLYMARKET_REST_WATCHDOG_MS: num(30000),
    // Trigger debounce (ms)
    SIM_DEBOUNCE_MS: num(2000),
    // Disagreement decomposition
    DECOMP_RATINGS_THRESHOLD: num(0.60),
    DECOMP_ANCHOR_DIVERGENCE: num(0.08),
    // Confidence
    ANCHOR_FACTOR_DIVERGED: num(0.6),
    // State multipliers for Layer 3 in-play model
    STATE_MAN_ADVANTAGE_OWN: num(1.45),
    STATE_MAN_ADVANTAGE_OPP: num(0.65),
    STATE_LEAD_1_OWN: num(0.85),
    STATE_TRAIL_1_OWN: num(1.15),
    STATE_LEAD_2_OWN: num(0.75),
    STATE_TRAIL_2_OWN: num(1.25),
    STATE_LATE_INTENSITY: num(1.2),
    // Expected stoppage time per half (added to effective remaining minutes in inPlay)
    STOPPAGE_1H_MIN: num(3),
    STOPPAGE_2H_MIN: num(7),
    // Penalty shootout adjustment
    PENALTY_KAPPA: num(0.03),
    // API
    PORT: num(3000),
    LOG_LEVEL: zod_1.z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),
});
const parsed = schema.safeParse(process.env);
if (!parsed.success) {
    console.error('Invalid configuration:', parsed.error.flatten().fieldErrors);
    process.exit(1);
}
exports.config = parsed.data;
