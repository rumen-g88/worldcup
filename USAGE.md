# World Cup Signal Engine — Technical Documentation

> **What this is:** A read-only signal server for Polymarket 2026 FIFA World Cup markets. It watches live API-Football match events and Polymarket order books, runs a full-tournament Monte Carlo probability model, and emits human-readable trading signal grades with checklists, exit guidance, and invalidation rules.
>
> **What it is not:** There is no order execution, no wallet integration, no automated trading of any kind. Every signal carries the mandatory disclaimer: *"Signal is decision support only. It is not financial advice and does not execute trades. Verify orderbook, news, VAR status, and match state manually before trading."*

---

## Table of Contents

1. [Quick Start](#1-quick-start)
2. [Architecture Overview](#2-architecture-overview)
3. [Boot Sequence](#3-boot-sequence)
4. [Data Ingestion](#4-data-ingestion)
5. [Pricing Model — Five Layers](#5-pricing-model--five-layers)
6. [Monte Carlo Pipeline](#6-monte-carlo-pipeline)
7. [Signal Pipeline](#7-signal-pipeline)
8. [REST API Reference](#8-rest-api-reference)
9. [Database Schema](#9-database-schema)
10. [Configuration Reference](#10-configuration-reference)
11. [Calibration System](#11-calibration-system)
12. [Operational Runbook](#12-operational-runbook)

---

## 1. Quick Start

### Prerequisites

| Requirement | Notes |
|---|---|
| Node.js ≥ 20 | |
| MySQL 8+ | Database must exist before first boot |
| API-Football Pro key | [api-sports.io](https://api-sports.io) — free tier (100 req/day) is not enough for live WC monitoring |
| Polymarket CLOB | No key required — public WebSocket + REST |

### Install and run

```bash
npm install
```

Create a `.env` file (see [§10 Configuration](#10-configuration-reference) for all options):

```env
DB_HOST=localhost
DB_PORT=3306
DB_USER=root
DB_PASSWORD=your_password
DB_NAME=worldcup
API_FOOTBALL_KEY=your_key
PORT=3050
```

Create the database:

```sql
CREATE DATABASE worldcup CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
```

Start the server:

```bash
npm run dev      # development (tsx hot-reload)
npm run build && node dist/index.js   # production
```

Run the test suite:

```bash
npm run test:run   # single pass (CI)
npm test           # watch mode
```

---

## 2. Architecture Overview

```
┌─────────────────────────────────────────────────────────────────┐
│                        EXTERNAL SOURCES                         │
│                                                                 │
│   API-Football (15s poll)          Polymarket CLOB (WebSocket)  │
│   ┌────────────────────┐           ┌────────────────────────┐   │
│   │  fixtures, events  │           │  L2 order books (live) │   │
│   │  standings, goals  │           │  book snapshots (REST) │   │
│   └────────┬───────────┘           └───────────┬────────────┘   │
└────────────┼─────────────────────────────────── ┼ ──────────────┘
             │                                    │
     ┌───────▼───────┐                   ┌────────▼────────┐
     │  eventDiff.ts │                   │   bookStore.ts  │
     │ (diff engine) │                   │  (in-memory L2) │
     └───────┬───────┘                   └────────┬────────┘
             │  MatchEvent                         │  BookUpdate
             └─────────────────┬──────────────────┘
                               │
                        ┌──────▼──────┐
                        │ eventBus.ts │  (typed pub/sub)
                        └──────┬──────┘
                               │
                 ┌─────────────▼─────────────┐
                 │    fairPriceService.ts     │
                 │  debounce 2s → buildMcInput│
                 └─────────────┬─────────────┘
                               │
                 ┌─────────────▼─────────────┐
                 │      monteCarlo.ts         │
                 │  100k full-tournament sims  │
                 └─────────────┬─────────────┘
                               │
                 ┌─────────────▼─────────────┐
                 │  sim_runs + fair_prices DB │
                 │  prediction_ledger write   │
                 └─────────────┬─────────────┘
                               │
              ┌────────────────┼───────────────────┐
              │                │                   │
     ┌────────▼──────┐  ┌──────▼──────┐  ┌────────▼──────┐
     │ GET /signals  │  │GET /fair-   │  │GET /team/:name│
     │ (live grades) │  │   prices    │  │  (full detail)│
     └───────────────┘  └─────────────┘  └───────────────┘
```

**Key principle:** Signals are never "stored and served" — the REST API computes them fresh on every request from the latest sim run + live order books. The `signals` table is an audit log only.

---

## 3. Boot Sequence

`index.ts` performs the following steps in order — if any step fails, the server does not start:

| Step | What happens |
|---|---|
| 1. Migrations | Runs numbered SQL files in `src/db/migrations/` against MySQL. Idempotent — already-applied migrations are skipped. |
| 2. Seed teams | Inserts/updates 48 WC teams + aliases from `src/seeds/teamAliases.ts`. Sets correct `apifootball_id`, `group_code`, and `polymarket_name`. In `NODE_ENV=production`, fails hard if any alias is missing. |
| 3. Polymarket discovery | Queries Gamma API for all active `"Will X win the 2026 FIFA World Cup?"` markets. Parses team names, matches to canonical via alias table, syncs `yes_token_id` / `no_token_id` into `markets` table. Logs unmapped names. |
| 4. Polymarket WebSocket | Subscribes to all active token IDs. If no token IDs found (no markets discovered), subscription is skipped with a warning. |
| 5. API-Football poller | Starts four independent polling loops (see [§4](#4-data-ingestion)). |
| 6. Ratings hydration | Loads latest `team_ratings` row per team from DB into memory. If no ratings exist, immediately runs a fit against available odds snapshots. |
| 7. Fair price service | Subscribes to the event bus. Starts the 60s/15m baseline timer. |
| 8. Background jobs | Signal marker job (T+5m/30m/2h/24h marks), ratings refit cron (daily 03:00 UTC). |
| 9. HTTP server | Fastify listens on `PORT` (default 3050). |

Graceful shutdown on `SIGINT` or `SIGTERM` stops all jobs and closes the DB pool.

---

## 4. Data Ingestion

### 4.1 API-Football — Four polling loops

| Loop | Interval | What it fetches |
|---|---|---|
| Loop 1 (live) | `FOOTBALL_LIVE_POLL_MS` (15s during live matches, 60s otherwise) | Live fixtures + goals/cards/VAR via `diffFixtureEvents()` |
| Loop 2 (standings) | `FOOTBALL_STANDINGS_POLL_MS` (10m) | Group standings → persists `group_code` for each team by `apifootball_id` |
| Loop 3 (lineups) | `FOOTBALL_LINEUP_POLL_MS` (5m) | Lineups for matches starting in the next 60 minutes |
| Loop 4 (fixture sync) | `FOOTBALL_STANDINGS_POLL_MS` (10m) + at boot | All group-stage fixtures for the next 20 days → ensures unplayed matches are in DB for MC |

#### How match events are detected (`eventDiff.ts`)

On every live poll, `diffFixtureEvents()` compares the current API-Football event list against the last-seen list stored in memory:

- A **new goal** that wasn't in the previous snapshot → `MatchEvent { type: 'GOAL', ... }` emitted on the bus.
- A **new card** → `MatchEvent { type: 'RED_CARD', ... }`.
- A **status change** (e.g., `1H → HT`, `2H → FT`) → corresponding event.
- An **event that previously existed and is now absent or changed** → `MatchEvent { type: 'EVENT_REVERSAL', reversalOfEventId: ... }`. This immediately caps any live signal referencing that event at Grade D.

Every event carries `feedLagMs = detectedTs − providerTs` (coarse estimate of data latency).

#### `processFixture` — how fixtures are stored

When a fixture is processed from the live endpoint, the server:
1. Looks up `homeTeam = getTeamByApifootballId(fixture.teams.home.id)` — matches by the `apifootball_id` seeded in `teamAliases.ts`.
2. Derives `groupCode` from the home (or away) team's `group_code`.
3. Calls `upsertFixture(...)` — updates status, score, and team references; `group_code` is set via `COALESCE` (won't overwrite a known code with null).

### 4.2 Polymarket — WebSocket + REST

#### Discovery (`clobRest.ts`)

Paginates the Gamma API (`/markets?tag_slug=sports&active=true`) and:
- Matches question text against `WINNER_RE = /Will (.+?) win the 2026 FIFA World Cup/i`.
- Extracts team name, looks up canonical via `team_aliases.polymarket_name`.
- Parses `clobTokenIds` (a JSON-encoded string `"[yesId, noId]"`) into `yes_token_id` and `no_token_id`.
- Upserts into `markets` table.

#### Live books (`clobWs.ts` + `bookStore.ts`)

The WebSocket connection subscribes to all token IDs. Two message types are handled:

| Message type | Action |
|---|---|
| `book` | Full L2 snapshot — replaces entire bid/ask arrays in `bookStore` |
| `price_change` | Delta update — adds or removes a single price level |

The in-memory `bookStore` holds per-token:
- `bids[]` sorted descending, `asks[]` sorted ascending
- `bestBid`, `bestAsk`, `bidDepthUsd`, `askDepthUsd`
- `lastUpdateTs` (exchange timestamp), `receivedTs` (local), `stale: boolean`

A REST watchdog (`POLYMARKET_REST_WATCHDOG_MS = 30s`) fetches fresh book snapshots and marks books stale if the last update was more than `MAX_BOOK_AGE_MS` (5000ms) ago. Stale books block all signal generation (Grade D).

---

## 5. Pricing Model — Five Layers

The probability model is layered. Each layer's output feeds the next.

### Layer 1 — Team strengths fitted to market odds (`fitRatings.ts`)

**Model:** Dixon-Coles style. Each team has `attack aᵢ` and `defence dᵢ`.

Expected goals in a match:
```
λ_home = exp(μ + homeAdv × (1 − isNeutral) + a_home − d_away)
λ_away = exp(μ + a_away − d_home)
```

All WC matches are neutral, so `homeAdv` contributes nothing (but the parameter is kept for international friendlies in the fitting data).

**Identifiability:** `Σa = Σd = 0` enforced after every gradient step.

**Optimizer:** Adam (β₁=0.9, β₂=0.999, lr=0.05) over 2000 steps. Numerical gradient via central differences. L2 regularization.

**Acceptance gate:** Fitted probabilities must reproduce de-margined odds within mean absolute error ≤ 0.02. If not, the fit is rejected and old ratings are kept. A `RATINGS_FIT_DEGRADED` warning is logged.

**Output:** `attack`, `defence` per team + global `μ`, `homeAdv`, `ρ`.

### Layer 2 — Scoreline probability matrix (`dixonColes.ts`)

Converts `(λ_H, λ_A, ρ)` into a full 11×11 matrix `P(home=h, away=a)` for `h, a ∈ [0..10]`.

**Dixon-Coles τ correction** adjusts low-scoring cells (0-0, 1-0, 0-1, 1-1) to account for correlation between team goal-scoring. The correction factor:
```
τ(h, a, ρ) = 1 + ρ × correction(h, a)
```

Helpers: `pWinDrawLoss()`, `sampleFromCdf(cdf, u)` (O(log 121) binary search via `buildCdf()`).

### Layer 3 — In-match conditional re-simulation (`inPlay.ts`)

When a match is in progress, expected remaining goals are adjusted by live state multipliers (all configurable):

| Situation | Effect |
|---|---|
| Own team has man advantage (opponent red card) | `own λ × 1.45`, `opp λ × 0.65` per man |
| Trailing by 1 goal | Own `λ × 1.15` |
| Leading by 1 goal | Own `λ × 0.85` |
| Trailing by 2+ goals | Own `λ × 1.25` |
| Leading by 2+ goals | Own `λ × 0.75` |
| Minutes 75–90 | All λ × 1.2 (late-game intensity) |

The remaining fraction of match time is applied: `λ_remaining = λ_full × timeRemainingFrac × multipliers`.

**Anchor check:** If the model's W/D/L probabilities diverge from live sharp odds by more than `DECOMP_ANCHOR_DIVERGENCE` (0.08), `anchorDivergence = true` is set on that fixture. This caps signal confidence and affects grade assignment downstream.

### Layer 4 — Full-tournament Monte Carlo (`monteCarlo.ts`)

See [§6 Monte Carlo Pipeline](#6-monte-carlo-pipeline) for details.

### Layer 5 — Net edge and signal grading (`signalEngine.ts`, `manualDecisionEngine.ts`)

See [§7 Signal Pipeline](#7-signal-pipeline) for details.

---

## 6. Monte Carlo Pipeline

### Inputs (`McInput`)

```typescript
{
  seed: number;                          // deterministic RNG seed
  nSims: number;                         // N_SIMS (default 100,000)
  groups: Map<GroupCode, SimTeam[]>;     // 12 groups × 4 teams, with attack/defence
  fixtures: SimFixture[];                // all group-stage fixtures
  rho: number;                           // Dixon-Coles ρ
  mu: number;                            // global intercept
}
```

`buildMcInput()` in `fairPriceService.ts` assembles this from:
- All teams from DB (skips any with `group_code = null`)
- All active fixtures with `lambdaH` / `lambdaA` from `getLambda()`
- Live match states from `liveMatchStates` (set by the poller on goal/card events)
- Active news adjustments from DB

If `groups.size === 0` (no group codes assigned yet), returns `null` and the sim is skipped.

### Simulation loop

For each of the `N_SIMS` iterations:

**1. Group phase**

For each of the 12 groups (A–L), for each unplayed fixture:
- If the match is **finished**: use actual `homeGoals` / `awayGoals`.
- If the match is **live**: use Layer-3 conditional matrix (`getOrBuildMatrix(fixtureInput)` with `liveState`).
- If the match is **not started**: use Layer-2 matrix from `lambdaH` / `lambdaA`.

Sample the final scoreline via `sampleFromCdf(cdf, rng())`.

**2. Group resolution (`groupResolver.ts`)**

After all group fixtures are decided, apply exact FIFA tiebreakers:

1. Points
2. Goal difference (overall)
3. Goals scored (overall)
4. Head-to-head points (among tied teams)
5. Head-to-head goal difference
6. Head-to-head goals scored
7. Fair play points
8. Drawing of lots (simulated as `rng() < 0.5`)

Top 2 per group advance automatically. Third-placed teams are collected for the best-thirds selection.

**3. Best-thirds selection (`groupResolver.ts → selectBestThirds`)**

8 of 12 third-placed teams advance. Ranked by: points → GD → goals scored → fair play → lots.

**4. R32 bracket allocation (`format2026.ts → allocateThirds`)**

32 teams are slotted into the R32 bracket according to the official 2026 FIFA format. Group winners are always slotA (higher seed).

**5. Knockout simulation (`knockout.ts → simulateBracket`)**

Single-elimination from R32 to Final. For each match:
- Sample 90-minute result from Layer-2 matrix.
- If draw → extra time (λ × ⅓ for 30 min effective time, re-simulated).
- If still level → penalty shootout: `P(win) = 0.5 + κ × (aᵢ − aⱼ)`, `κ = PENALTY_KAPPA` (0.03), clamped to [0.35, 0.65].

**6. Tallying**

- `advanceCount[teamId]++` if team reached R32.
- `winCount[teamId]++` if team won the tournament.

### Outputs (`McOutput`)

```typescript
{
  winnerProb: Map<number, number>;   // teamId → wins / nSims
  advanceProb: Map<number, number>;  // teamId → advanceCount / nSims
  mcStderr: Map<number, number>;     // sqrt(p × (1 − p) / nSims)
  nSims: number;
  durationMs: number;
}
```

### Invariant checks (`checkInvariants`)

Before writing to the DB, two invariants are validated:
1. `Σ winnerProb ≈ 1.0 ± 0.005` — all probabilities are coherent.
2. `advanceProb[t] ≥ winnerProb[t]` for all teams — you must advance to win.

If either fails, the sim result is **discarded** and `SIM_INVARIANT_FAILED` is logged. The DB retains the previous valid result.

### Simulation cache (`simCache.ts`)

Each fixture's scoreline matrix is cached keyed by `(lambdaH, lambdaA, rho, liveState hash, newsAdj hash)`. Only fixtures whose inputs changed since the last sim are rebuilt. This keeps 100k sims well under the 5s performance target (~3s typical).

---

## 7. Signal Pipeline

Signals are computed on demand when `GET /signals` is called. The pipeline is:

```
Latest fair prices (DB)
    +
Live order books (bookStore)
         │
         ▼
  computeRawSignals()      ← signalEngine.ts
         │
         ▼
  computeNetEdge()         ← netEdge.ts
         │
         ▼
  buildManualSignal()      ← manualDecisionEngine.ts
         │
         ▼
  reGradeSignalAtAge()     ← manualDecisionEngine.ts
         │
         ▼
  ManualSignal[]  →  GET /signals response
```

### Step 1 — VWAP fill price (`netEdge.ts → calcVwap`)

For a notional size of `INTENDED_SIZE_USD` ($200), the server walks the relevant book side and computes a volume-weighted average fill price.

Rules:
- **BUY_YES**: walk the YES token's ask side.
- **SELL_HELD_YES**: walk the YES token's bid side.
- **BUY_NO**: walk the **NO token's ask side** directly — never computed as `1 − YES mid`.

If the book can't fill 99% of `INTENDED_SIZE_USD` within `MAX_SLIPPAGE_TICKS` (5) price levels, the fill is marked `fillable = false` and a `INSUFFICIENT_DEPTH` / `SPREAD_TOO_WIDE` no-trade reason is set.

### Step 2 — Net edge

```
netEdgeBuyYes  = fair − vwapAsk(YES) − feePerShare
netEdgeSellYes = vwapBid(YES) − fair − feePerShare
netEdgeBuyNo   = (1 − fair) − vwapAsk(NO) − feePerShare
```

`feePerShare` is currently 0 for Polymarket WC markets but is implemented for future use.

No-trade reasons attached to the result if net edges are too small: `NO_EDGE`, `NEAR_FAIR` (all |edges| < 0.003).

### Step 3 — Raw signal selection

The leg with the largest positive net edge is selected as the raw signal:
- `BUY_YES` — model says market under-priced, buy YES tokens.
- `SELL_HELD_YES` — model says market over-priced, sell held YES tokens.
- `BUY_NO` — same over-priced view, but via the NO token book.
- `NO_TRADE` — no positive net edge, or a blocking no-trade reason exists.

### Step 4 — Disagreement decomposition (`decomposition.ts`)

Classifies **why** the model's fair price differs from the market mid:

| Source | Meaning | Signal impact |
|---|---|---|
| `STRUCTURE` | Tournament path math (e.g., group draw effects, bracket positioning) | Eligible for Grade A |
| `IN_MATCH` | Live match state diverges from anchor odds | Capped at Grade B |
| `RATINGS` | Team strength model disagrees with sharp books (likely model error) | Forced to Grade D |
| `MIXED` | Both structure and anchor divergence | Capped at Grade C |
| `NONE` | Gap < 0.005 — too small to classify | No trade |

**Heuristic:** If swapping the model's ratings for market-implied ratings removes > `DECOMP_RATINGS_THRESHOLD` (60%) of the fair-vs-mid gap, the source is `RATINGS`.

### Step 5 — Confidence score

```
confidence = clamp01(
  (1 − mcStderr / max(fair, 0.005))   // MC precision penalty
  × freshnessFactor                    // linear decay with book age + feed lag
  × anchorFactor                       // 0.6 if anchorDivergence, else 1.0
)
```

`freshnessFactor = min(bookFreshness, feedFreshness)` where each decays linearly from 1 (fresh) to 0 (at configured max age).

### Step 6 — Grade assignment

| Grade | Conditions |
|---|---|
| **D** | `NO_TRADE`, model alarm, `RATINGS` source, not fillable, stale book, `EVENT_REVERSAL` trigger (after initial C) |
| **C** | `EVENT_REVERSAL` trigger always starts here. Positive edge but any weaker condition. `anchorDivergence`. `MIXED` source. |
| **B** | Fillable; `netEdge ≥ 0.004` (WINNER) / `0.015` (ADVANCE); `confidence ≥ 0.75`; source ∈ {STRUCTURE, IN_MATCH}. |
| **A** | All of: fillable; `netEdge ≥ 0.006` AND `≥ 0.30 × fair` (WINNER) or `≥ 0.025` (ADVANCE); `confidence ≥ 0.85`; `bookAgeMs ≤ 3000`; `feedLagMs ≤ 20000` for live triggers; source = `STRUCTURE`; no model alarm. |

**Trigger-age downgrades** (for GOAL and RED_CARD triggers only):

| Signal age | Grade cap |
|---|---|
| 0–120s | No cap |
| 120–240s | Capped at B |
| > 240s | Capped at C |

### Step 7 — Expiration

| Trigger | Lifespan |
|---|---|
| `GOAL` | 300s (5 min) |
| `RED_CARD` | 600s (10 min) |
| `EVENT_REVERSAL` | 300s |
| `HALFTIME` | `null` (until 2nd-half kickoff) |
| `FULL_TIME` | 1800s (30 min) |
| `NEWS` | 3600s (60 min) |
| `BASELINE` | 1800s |
| `UNKNOWN` | 300s |

### Step 8 — Exit and stop review levels

```
BUY_YES:   exitTarget = fair + 1 × mcStderr
SELL/BUY_NO: exitTarget = fair − 1 × mcStderr
```

`stopReviewLevel` is `null` for WINNER markets (price noise at low probabilities is too high for price-based stops). For ADVANCE markets: `entry ± max(0.05, 3 × mcStderr)`.

These are **informational text** only — the server never acts on them.

---

## 8. REST API Reference

All endpoints are read-only except `POST /news-adjustment`.

### `GET /health`

Liveness probe.

```jsonc
{
  "status": "ok",
  "startedAt": "2026-06-12T14:00:00.000Z",
  "wsConnected": true,
  "lastPolymarketBookAgeMs": 340,
  "lastFootballPollAgeMs": 8200,
  "lastSimRunAgeMs": 45000,
  "modelAlarm": false,
  "bookDesyncs": 0
}
```

`modelAlarm: true` means the mean absolute gap between model ADVANCE predictions and Polymarket markets has exceeded 6% for over 10 minutes. All new signals are capped at Grade D until it clears.

---

### `GET /fair-prices`

Latest Monte Carlo fair prices for all 48 teams (WINNER + ADVANCE).

```jsonc
{
  "simRun": {
    "id": 12,
    "runAt": "2026-06-12T14:01:23.000Z",
    "triggerType": "GOAL",
    "nSims": 100000,
    "durationMs": 2900,
    "ratingsVersion": "v1718197283412"
  },
  "fairPrices": [
    {
      "teamId": 2,
      "teamName": "France",
      "groupCode": "I",
      "marketType": "WINNER",
      "fair": 0.1423,
      "mcStderr": 0.0011,
      "marketMid": 0.118,
      "gap": 0.0243,
      "fairLow": 0.1412,
      "fairHigh": 0.1434
    }
  ],
  "generatedAt": "2026-06-12T14:01:24.000Z"
}
```

`gap = fair − marketMid`. Positive means model prices the team higher than the market.

---

### `GET /signals?grade=A,B&includeExpired=false`

Active trading signals computed live from the latest sim + live books.

**Query parameters:**
- `grade` — Comma-separated filter: `A`, `B`, `C`, `D`. Omit for all.
- `includeExpired` — `true` to include signals past `expiresAt`. Default `false`.

```jsonc
{
  "signals": [
    {
      "team": "Argentina",
      "marketType": "ADVANCE",
      "rawSignal": "BUY_YES",
      "grade": "B",
      "fair": 0.912,
      "vwapFill": 0.875,
      "netEdge": 0.037,
      "mcStderr": 0.003,
      "confidence": 0.81,
      "disagreementSource": "STRUCTURE",
      "triggerType": "GOAL",
      "triggerDescription": "Goal: Argentina 75'",
      "bookAgeMs": 420,
      "feedLagMs": 4300,
      "signalAgeSeconds": 47,
      "isExpired": false,
      "expiresAt": "2026-06-12T19:13:10.000Z",
      "suggestedManualAction": "Buy YES token (net edge: +3.70¢/share). Consider ≤ 0.5% of bankroll if all checklist items pass.",
      "signalSummary": "[Grade B] Argentina ADVANCE appears UNDER-PRICED. Model fair: 91.2% (±0.30%). Market mid: 87.5%. Net executable edge: 3.70¢/share. Driver: STRUCTURE. Trigger: Goal 75'.",
      "manualChecklist": [
        "Confirm you are looking at the correct token (YES vs NO) for this team.",
        "Verify the orderbook is live and not stale.",
        "Check for any recent goals, cards, or VAR events.",
        "Confirm no VAR review is currently in progress.",
        "Verify the signal has not expired."
      ],
      "exitTarget": 0.915,
      "stopReviewLevel": 0.825,
      "invalidationRules": [
        "Signal is invalidated immediately on EVENT_REVERSAL (VAR) of any goal/card that triggered it.",
        "New goal or red card resets the model — re-evaluate from the new signal.",
        "If modelAlarm activates, all open signals are downgraded to D."
      ],
      "noTradeReasons": [],
      "warning": "Signal is decision support only. It is not financial advice and does not execute trades. Verify orderbook, news, VAR status, and match state manually before trading."
    }
  ],
  "meta": {
    "simRunId": 12,
    "count": 1,
    "generatedAt": "2026-06-12T14:01:28.000Z"
  }
}
```

**Signal grade guide:**

| Grade | What it means | Suggested sizing |
|---|---|---|
| A | Strong edge, fresh book, STRUCTURE driver, all conditions met | ≤ 1% of bankroll |
| B | Positive edge, slightly weaker — old trigger, IN_MATCH driver | ≤ 0.5% of bankroll |
| C | Positive edge but uncertain — anchor divergence, MIXED, aged trigger | Observe / paper trade only |
| D | No trade — model alarm, RATINGS, stale book, not fillable, EVENT_REVERSAL | No action |

---

### `GET /team/:canonicalName`

Full detail for one team.

```bash
GET /team/France
GET /team/United%20States
GET /team/Bosnia-Herzegovina
```

Canonical names match `canonical_name` in the `teams` table. Use `/fair-prices` to see all valid names.

Response includes: fair prices, live signals, last 10 stored signals, active news adjustments, live order book snapshot, last 20 prediction ledger rows.

---

### `GET /calibration`

Model vs market Brier score and reliability buckets.

```jsonc
{
  "winner": {
    "subjectType": "WINNER",
    "nResolved": 12,
    "modelBrier": 0.0412,
    "marketBrier": 0.0441,
    "modelLogLoss": 0.312,
    "marketLogLoss": 0.334,
    "verdict": "INSUFFICIENT_DATA",
    "reliabilityBuckets": [
      { "bucketMid": 0.05, "count": 32, "predictedMean": 0.048, "realized": 0.031 }
    ]
  },
  "advance": { "..." },
  "all": { "..." },
  "generatedAt": "2026-06-12T14:01:30.000Z"
}
```

`verdict` values:
- `INSUFFICIENT_DATA` — fewer than 100 resolved rows (early tournament).
- `MODEL_BETTER` — model Brier < market Brier. Consider the model informative.
- `MARKET_BETTER` — market Brier < model Brier. Treat all signals with extra skepticism.
- `COMPARABLE` — similar accuracy.

**The system should be treated as in paper/observation mode until `verdict = MODEL_BETTER` on ADVANCE outcomes with ≥ 100 resolved rows.**

---

### `GET /sim-runs/:id`

Reproducibility endpoint — full inputs hash + all 96 fair prices for a specific sim run.

```bash
GET /sim-runs/42
```

Use `inputsHash` to verify that two runs used identical inputs.

---

### `POST /news-adjustment`

**The only mutating endpoint.** Injects a manual lambda shift for a team (injury, suspension, weather).

Request body:
```jsonc
{
  "team": "France",
  "description": "Mbappé ruled out with ankle injury",
  "goalsDelta": -0.15,
  "expiresAt": "2026-06-22T18:00:00Z"
}
```

Hard cap: `|goalsDelta| ≤ 0.5`. Larger values are rejected with 422.

`goalsDelta` is applied to the team's `λ` in Layer 3 for any upcoming fixture. Negative means the team is expected to score fewer goals.

The adjustment triggers an immediate NEWS sim (debounced). It appears in `GET /team/:name` under `newsAdjustments`.

To remove: set `expiresAt` to a past timestamp, or wait for natural expiry.

---

## 9. Database Schema

Four migration files, applied automatically at boot. Migrations are **never edited** after application — they are append-only.

### `001_core.sql`

```sql
teams (
  id              INT AUTO_INCREMENT PK,
  canonical_name  VARCHAR(100) UNIQUE,
  group_code      CHAR(1),
  apifootball_id  INT UNIQUE,
  fifa_rank       INT
)

team_aliases (
  canonical          VARCHAR(100) UNIQUE FK→teams.canonical_name,
  polymarket_name    VARCHAR(150),
  apifootball_id     INT,
  odds_provider_name VARCHAR(150)
)

markets (
  id                    INT AUTO_INCREMENT PK,
  polymarket_market_id  VARCHAR(255) UNIQUE,
  condition_id          VARCHAR(255),
  market_type           ENUM('WINNER','ADVANCE'),
  team_id               INT FK→teams,
  yes_token_id          VARCHAR(255) INDEXED,
  no_token_id           VARCHAR(255) INDEXED,
  tick_size             DECIMAL(10,4),
  active                TINYINT DEFAULT 1
)

fixtures (
  id                      INT AUTO_INCREMENT PK,
  apifootball_fixture_id  INT UNIQUE,
  group_code              CHAR(1),
  home_team_id            INT FK→teams,
  away_team_id            INT FK→teams,
  kickoff_utc             DATETIME,
  status                  VARCHAR(10),
  home_goals              INT,
  away_goals              INT,
  stage                   VARCHAR(50)
)

match_events (
  id              BIGINT AUTO_INCREMENT PK,
  fixture_id      INT FK→fixtures,
  type            VARCHAR(30),
  team_id         INT FK→teams,
  minute          INT,
  provider_ts     BIGINT,
  detected_ts     BIGINT,
  feed_lag_ms     INT,
  reversal_of     BIGINT FK→match_events (self),
  raw_json        TEXT,
  INDEX (fixture_id, type),
  INDEX (detected_ts)
)
```

### `002_odds_ratings.sql`

```sql
odds_snapshots (
  id          INT AUTO_INCREMENT PK,
  fixture_id  INT FK→fixtures,
  provider    VARCHAR(50),
  taken_at    DATETIME,
  home_dec    DECIMAL(8,4),
  draw_dec    DECIMAL(8,4),
  away_dec    DECIMAL(8,4),
  p_home      DECIMAL(8,6),
  p_draw      DECIMAL(8,6),
  p_away      DECIMAL(8,6),
  is_live     TINYINT DEFAULT 0,
  raw_json    TEXT
)

team_ratings (
  id             INT AUTO_INCREMENT PK,
  fitted_at      DATETIME,
  team_id        INT FK→teams,
  attack         DECIMAL(10,6),
  defence        DECIMAL(10,6),
  model_version  VARCHAR(50),
  fit_loss       DECIMAL(10,6),
  n_fixtures     INT,
  INDEX (team_id, fitted_at)
)
```

### `003_books_simulations.sql`

```sql
book_snapshots (
  id              INT AUTO_INCREMENT PK,
  token_id        VARCHAR(255),
  taken_at        DATETIME,
  best_bid        DECIMAL(10,6),
  best_ask        DECIMAL(10,6),
  bid_depth_json  TEXT,
  ask_depth_json  TEXT,
  book_age_ms     INT,
  INDEX (token_id, taken_at)
)

sim_runs (
  id                INT AUTO_INCREMENT PK,
  run_at            DATETIME,
  trigger_type      VARCHAR(30),
  trigger_event_id  BIGINT FK→match_events,
  n_sims            INT,
  seed              VARCHAR(20),
  duration_ms       INT,
  ratings_version   VARCHAR(50),
  inputs_hash       VARCHAR(32)
)

fair_prices (
  id           INT AUTO_INCREMENT PK,
  sim_run_id   INT FK→sim_runs,
  team_id      INT FK→teams,
  market_type  ENUM('WINNER','ADVANCE'),
  fair         DECIMAL(10,6),
  mc_stderr    DECIMAL(10,6),
  UNIQUE (sim_run_id, team_id, market_type)
)
```

### `004_signals_ledger.sql`

```sql
signals (
  id                     INT AUTO_INCREMENT PK,
  created_at             DATETIME,
  team_id                INT FK→teams,
  market_type            ENUM('WINNER','ADVANCE'),
  raw_signal             VARCHAR(20),
  market_leg             VARCHAR(20),
  grade                  CHAR(1),
  fair                   DECIMAL(10,6),
  vwap_fill              DECIMAL(10,6),
  net_edge               DECIMAL(10,6),
  confidence             DECIMAL(6,4),
  disagreement_source    VARCHAR(20),
  trigger_type           VARCHAR(20),
  trigger_event_id       BIGINT FK→match_events,
  book_snapshot_id       INT FK→book_snapshots,
  sim_run_id             INT FK→sim_runs,
  expires_at             DATETIME,
  invalidated_at         DATETIME,
  invalidated_reason     VARCHAR(100),
  summary                TEXT,
  suggested_action       TEXT,
  exit_target            DECIMAL(10,6),
  stop_review_level      DECIMAL(10,6),
  checklist_json         TEXT,
  invalidation_rules_json TEXT,
  warning                TEXT,
  INDEX (team_id, created_at),
  INDEX (grade),
  INDEX (expires_at)
)

prediction_ledger (
  id                INT AUTO_INCREMENT PK,
  emitted_at        DATETIME,
  sim_run_id        INT FK→sim_runs,
  subject_type      ENUM('WINNER','ADVANCE'),
  subject_id        INT,
  predicted_p       DECIMAL(10,6),
  market_implied_p  DECIMAL(10,6),
  anchor_implied_p  DECIMAL(10,6),
  resolved_at       DATETIME,
  outcome           TINYINT,
  INDEX (subject_type, subject_id),
  INDEX (emitted_at)
)

signal_marks (
  id               INT AUTO_INCREMENT PK,
  signal_id        INT FK→signals,
  horizon          VARCHAR(10),
  marked_at        DATETIME,
  mid_price        DECIMAL(10,6),
  hypothetical_pnl DECIMAL(10,6),
  UNIQUE (signal_id, horizon)
)

news_adjustments (
  id          INT AUTO_INCREMENT PK,
  created_at  DATETIME,
  team_id     INT FK→teams,
  description TEXT,
  goals_delta DECIMAL(5,3),
  expires_at  DATETIME,
  created_by  VARCHAR(50) DEFAULT 'manual',
  INDEX (team_id, expires_at)
)
```

---

## 10. Configuration Reference

All variables are in `.env`. Defaults shown — only **DB_\*** and **API_FOOTBALL_KEY** are required.

### Database
| Variable | Default | Description |
|---|---|---|
| `DB_HOST` | `localhost` | MySQL host |
| `DB_PORT` | `3306` | MySQL port |
| `DB_USER` | `root` | MySQL user |
| `DB_PASSWORD` | _(empty)_ | MySQL password |
| `DB_NAME` | `worldcup` | Schema name — must exist |

### API-Football
| Variable | Default | Description |
|---|---|---|
| `API_FOOTBALL_KEY` | _(required)_ | api-sports.io key |
| `API_FOOTBALL_BASE_URL` | `https://v3.football.api-sports.io` | |
| `API_FOOTBALL_LEAGUE_ID` | `1` | FIFA World Cup league ID |
| `API_FOOTBALL_SEASON` | `2026` | Season year |

### Polymarket
| Variable | Default | Description |
|---|---|---|
| `POLYMARKET_WS_URL` | `wss://ws-subscriptions-clob.polymarket.com/ws/market` | |
| `POLYMARKET_CLOB_URL` | `https://clob.polymarket.com` | |
| `POLYMARKET_GAMMA_URL` | `https://gamma-api.polymarket.com` | |
| `MAX_BOOK_AGE_MS` | `5000` | Books older than this → STALE_BOOK |

### Signal model
| Variable | Default | Description |
|---|---|---|
| `INTENDED_SIZE_USD` | `200` | VWAP walk size ($) |
| `MAX_SLIPPAGE_TICKS` | `5` | Maximum price levels for fill |
| `FEE_PER_SHARE` | `0` | Deducted from net edge |

### Grade thresholds
| Variable | Default | Description |
|---|---|---|
| `GRADE_A_NET_EDGE_WINNER` | `0.006` | Min absolute net edge for WINNER Grade A |
| `GRADE_A_NET_EDGE_ADVANCE` | `0.025` | Min absolute net edge for ADVANCE Grade A |
| `GRADE_A_RELATIVE_EDGE_WINNER` | `0.30` | Min edge as fraction of fair (WINNER Grade A) |
| `GRADE_A_CONFIDENCE` | `0.85` | Min confidence for Grade A |
| `GRADE_A_BOOK_AGE_MS` | `3000` | Max book age for Grade A |
| `GRADE_A_FEED_LAG_MS` | `20000` | Max feed lag for Grade A live triggers |
| `GRADE_B_NET_EDGE_WINNER` | `0.004` | Min net edge for WINNER Grade B |
| `GRADE_B_NET_EDGE_ADVANCE` | `0.015` | Min net edge for ADVANCE Grade B |
| `GRADE_B_CONFIDENCE` | `0.75` | Min confidence for Grade B |

### Model alarm
| Variable | Default | Description |
|---|---|---|
| `MODEL_ALARM_GAP_THRESHOLD` | `0.06` | Mean advance gap to trigger alarm |
| `MODEL_ALARM_WINDOW_MS` | `600000` | Alarm activates after gap persists this long |

### Signal lifespans (seconds)
| Variable | Default |
|---|---|
| `LIFESPAN_GOAL` | `300` |
| `LIFESPAN_RED_CARD` | `600` |
| `LIFESPAN_EVENT_REVERSAL` | `300` |
| `LIFESPAN_FULL_TIME` | `1800` |
| `LIFESPAN_NEWS` | `3600` |
| `LIFESPAN_BASELINE` | `1800` |
| `LIFESPAN_UNKNOWN` | `300` |

### Monte Carlo
| Variable | Default | Description |
|---|---|---|
| `N_SIMS` | `100000` | Simulations per run (~3s on a laptop) |

### Polling cadence (ms)
| Variable | Default | Description |
|---|---|---|
| `FOOTBALL_LIVE_POLL_MS` | `15000` | Live fixture poll interval |
| `FOOTBALL_LINEUP_POLL_MS` | `300000` | Lineup poll interval |
| `FOOTBALL_STANDINGS_POLL_MS` | `600000` | Standings + fixture sync interval |
| `POLYMARKET_REST_WATCHDOG_MS` | `30000` | Book watchdog interval |
| `SIM_DEBOUNCE_MS` | `2000` | Coalesce triggers within this window |

### Layer 3 in-play multipliers
| Variable | Default | Description |
|---|---|---|
| `STATE_MAN_ADVANTAGE_OWN` | `1.45` | Own λ multiplier per man advantage |
| `STATE_MAN_ADVANTAGE_OPP` | `0.65` | Opponent λ multiplier per man down |
| `STATE_LEAD_1_OWN` | `0.85` | Own λ when leading by 1 |
| `STATE_TRAIL_1_OWN` | `1.15` | Own λ when trailing by 1 |
| `STATE_LEAD_2_OWN` | `0.75` | Own λ when leading by 2+ |
| `STATE_TRAIL_2_OWN` | `1.25` | Own λ when trailing by 2+ |
| `STATE_LATE_INTENSITY` | `1.2` | All λ × this for minutes 75–90 |
| `PENALTY_KAPPA` | `0.03` | Ratings-based penalty edge (clamped 0.35–0.65) |

### Decomposition
| Variable | Default | Description |
|---|---|---|
| `DECOMP_RATINGS_THRESHOLD` | `0.60` | Ratings gap fraction to classify as RATINGS |
| `DECOMP_ANCHOR_DIVERGENCE` | `0.08` | Max W/D/L gap vs anchor before anchorDivergence=true |
| `ANCHOR_FACTOR_DIVERGED` | `0.6` | Confidence multiplier when anchor diverges |

### API
| Variable | Default |
|---|---|
| `PORT` | `3000` |
| `LOG_LEVEL` | `info` |

---

## 11. Calibration System

The calibration system measures whether the model adds value over the market itself.

### Prediction ledger

On every sim run, `appendLedgerRows()` writes two rows per team (WINNER + ADVANCE) into `prediction_ledger`:

| Field | Source |
|---|---|
| `predicted_p` | Model fair price (from MC output) |
| `market_implied_p` | Polymarket mid price at time of sim |
| `anchor_implied_p` | Sharp odds mid (if available) |
| `resolved_at`, `outcome` | Set later when result is known |

This table is **append-only**. Outcomes are resolved by a background job when fixtures finish and tournament rounds complete.

### Brier score

```
Brier = mean((predicted_p − outcome)²)
```

Lower is better. A perfect model scores 0. The market-implied Brier on the same rows measures whether the model beats simply using the market price as your prediction.

### Log-loss

```
LogLoss = mean(−outcome × log(predicted_p) − (1 − outcome) × log(1 − predicted_p))
```

Predictions clamped to [1e-7, 1−1e-7] to avoid log(0).

### Reliability diagram

Predictions are bucketed into 10 deciles [0–0.1), [0.1–0.2), ..., [0.9–1.0). Each bucket shows:
- `count` — number of predictions in this bucket
- `predictedMean` — average predicted probability
- `realized` — actual fraction that resolved to outcome=1

A well-calibrated model produces a roughly diagonal reliability curve.

### Verdict logic

Requires ≥ 100 resolved rows for a meaningful verdict. Until then, `INSUFFICIENT_DATA` is returned. This will remain throughout the group stage for most subject types.

---

## 12. Operational Runbook

### No signals appearing at `/signals`

1. Check `GET /health`:
   - `wsConnected: false` → Polymarket WebSocket is down. The server will reconnect automatically with exponential backoff.
   - `lastSimRunAgeMs` > 120000 → Fair price service is not running or the sim is failing. Check logs for `SIM_INVARIANT_FAILED`.
   - `modelAlarm: true` → All signals are Grade D. See below.
   - `lastPolymarketBookAgeMs` > 5000 → Books are stale. Signals are blocked until books freshen.

2. Check `GET /fair-prices` — if `simRun` is missing, the MC has never completed successfully. Check logs for `no group_code assigned` (groups not populated yet) or `no teams/fixtures loaded`.

### `modelAlarm: true`

The mean absolute difference between model ADVANCE fair prices and Polymarket mids has exceeded `MODEL_ALARM_GAP_THRESHOLD` (6%) for over `MODEL_ALARM_WINDOW_MS` (10 minutes).

Possible causes:
- Tournament match just ended, model hasn't refit yet — wait for the next sim cycle.
- Ratings are stale — force a refit by restarting the server.
- A large team-level news event (injury, suspension) not yet reflected — use `POST /news-adjustment`.

### Signals stuck at Grade D with `disagreementSource: RATINGS`

The model and the market disagree, but the disagreement is explained by the team strength ratings, not by tournament structure. This means the market's prices are based on sharper strength estimates than the model.

**Do not trade these signals.** The model is likely mis-calibrated for these teams. Check `/calibration` for the `MARKET_BETTER` verdict.

### `STALE_BOOK` no-trade reason

The Polymarket WebSocket feed for that token has not updated in more than `MAX_BOOK_AGE_MS` (5000ms). This can happen during network interruptions or Polymarket downtime. The server will reconnect automatically. Books refresh immediately once the WS reconnects.

### Force ratings refit now

- Restart the server — if no stored ratings exist, an immediate fit runs at boot.
- Or wait for the daily 03:00 UTC cron.

### Inject a manual adjustment

```bash
curl -X POST http://localhost:3050/news-adjustment \
  -H "Content-Type: application/json" \
  -d '{"team": "France", "description": "Mbappé ruled out", "goalsDelta": -0.15, "expiresAt": "2026-06-25T18:00:00Z"}'
```

This triggers an immediate recalculation and appears in `GET /team/France` under `newsAdjustments`.

### Data flow for a live goal (end-to-end)

1. API-Football poller detects a new goal in a live fixture via `diffFixtureEvents()`.
2. `MatchEvent { type: 'GOAL', minute: 75, ... }` is emitted on the event bus.
3. `fairPriceService` receives the event and calls `scheduleSim('GOAL', eventId)`.
4. After a 2s debounce, `runSimCycle()` fires.
5. `buildMcInput()` assembles groups, fixtures, ratings, live state (score updated to reflect the goal).
6. `runMonteCarlo()` runs 100k full-tournament simulations (~3s).
7. New fair prices and a `sim_runs` row are written to the DB. Prediction ledger rows are appended.
8. `GET /signals` now reflects the new probabilities. A GOAL-triggered signal expires in 300s.
9. If VAR reverses the goal before expiry, `EVENT_REVERSAL` is detected on the next poll, and the signal is immediately downgraded to Grade D.
