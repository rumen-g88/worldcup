# Fair Price Calculation Algorithm

This document explains how the World Cup fair price engine converts ratings, fixtures, live match state, and news adjustments into model fair prices for Polymarket `WINNER` and `ADVANCE` markets.

In this codebase, a fair price is a probability in `[0, 1]`. It is the model-estimated probability that a team reaches the relevant outcome:

- `WINNER`: probability the team wins the tournament.
- `ADVANCE`: probability the team reaches the round of 32.

The fair price is not an executable order-book price. Executable edge is calculated later by comparing this probability to Polymarket YES/NO order books in `src/engine/netEdge.ts`.

## Main Runtime Flow

The fair price pipeline is orchestrated by `src/engine/fairPriceService.ts`.

1. The service subscribes to recalculation triggers.
2. It builds a Monte Carlo input object from current DB state and in-memory ratings.
3. It runs the full tournament Monte Carlo simulation.
4. It validates probability invariants.
5. It writes one `sim_runs` row and one `fair_prices` row per team and market type.
6. It appends prediction-ledger rows for later calibration analysis.

Recalculation is triggered by:

- Initial startup.
- Periodic baseline runs.
- Match events: goal, red card, event reversal, status change.
- Ratings refits.
- News adjustment changes.

Rapid triggers are debounced by `SIM_DEBOUNCE_MS` so a burst of match updates produces one simulation run rather than many overlapping runs.

## Inputs

### Teams and Groups

`buildMcInput()` loads all teams from the database and groups them by `group_code`. Teams without a group are skipped. If no teams have group assignments, the simulation is skipped because the tournament format cannot be resolved.

Each simulation team carries:

- `teamId`
- `groupCode`
- `attack`
- `defence`

Attack and defence come from `ratingsStore`. If ratings have not been fitted yet, the ratings store falls back to zero-valued strengths, which makes teams structurally equal apart from tournament path.

### Fixtures

The service loads active fixtures and converts each fixture into a `SimFixture`.

Each fixture includes:

- Internal fixture id.
- Group code.
- Home and away team ids.
- Actual score if the fixture is already finished.
- Pre-match expected goals, `lambdaH` and `lambdaA`.
- A `fixtureInput` object used to build the scoreline matrix.

Finished matches are treated as fixed facts. They are never resampled.

Unfinished matches are sampled from a scoreline probability matrix. If the match is live, that matrix is conditional on current match state.

### Ratings and Expected Goals

Team strengths live in `src/model/ratings/ratingsStore.ts`.

For a neutral World Cup fixture between home team `i` and away team `j`, expected goals are:

```text
lambdaH = exp(mu + attack_i - defence_j)
lambdaA = exp(mu + attack_j - defence_i)
```

The code keeps a `homeAdv` parameter for non-neutral use cases, but World Cup simulations call `getLambda(..., true)`, so home advantage is zeroed out.

The global Dixon-Coles correlation parameter `rho` also comes from the ratings store.

### Ratings Fit Source

Ratings are produced by `src/model/ratings/fitRatings.ts`. The fitter takes de-margined match odds and optimizes:

- Global scoring intercept `mu`.
- Home advantage `homeAdv`.
- Per-team attack values.
- Per-team defence values.
- Dixon-Coles low-score correction `rho`.

The model minimizes cross-entropy between model W/D/L probabilities and target W/D/L probabilities. It uses Adam with numerical gradients and L2 regularization. Attack and defence vectors are centered after optimization steps to enforce identifiability:

```text
sum(attack) = 0
sum(defence) = 0
```

A fit is accepted only if the mean absolute error between model and target W/D/L probabilities is at most `0.02`.

## Match Scoreline Model

Individual match scorelines are modeled in `src/model/match/dixonColes.ts`.

The base scoreline distribution is a truncated bivariate Poisson matrix over scores `0..10` for each team:

```text
P(home = h, away = a) proportional to
tau(h, a, lambdaH, lambdaA, rho)
* Poisson(h | lambdaH)
* Poisson(a | lambdaA)
```

The Dixon-Coles `tau` correction adjusts low-score outcomes:

```text
tau(0,0) = 1 - lambdaH * lambdaA * rho
tau(0,1) = 1 + lambdaH * rho
tau(1,0) = 1 + lambdaA * rho
tau(1,1) = 1 - rho
tau(h,a) = 1 otherwise
```

Implementation details:

- Scores above 10 are truncated.
- Negative cells are floored at zero.
- The full 11 x 11 matrix is normalized after truncation and correction.
- `rho` is clamped to `[-0.3, 0.1]`.
- The matrix is converted to a flat CDF for fast simulation sampling.

## Live Match Conditioning

Live match conditioning is implemented in `src/model/match/inPlay.ts`.

For live matches, the model does not resample the whole match from scratch. It builds a final-score distribution conditional on the current state:

```text
final score = current score + sampled remaining goals
```

The remaining expected goals are calculated from the pre-match lambdas and current match state.

### Remaining Time

The model accounts for expected stoppage time:

- First-half stoppage: `STOPPAGE_1H_MIN`
- Second-half stoppage: `STOPPAGE_2H_MIN`

For example, at minute 85, the engine treats the remaining time as regulation minutes plus expected second-half stoppage, not only five minutes.

Extra time is modeled as 30 additional minutes with no extra stoppage model.

### State Multipliers

The remaining lambdas are adjusted by:

- Score state.
- Red-card man advantage.
- Late-game intensity.
- Active news adjustments.

The state multipliers are configured in `src/config.ts`.

Score-state examples:

```text
team leading by 1:    own lambda *= STATE_LEAD_1_OWN
team trailing by 1:   own lambda *= STATE_TRAIL_1_OWN
team leading by 2+:   own lambda *= STATE_LEAD_2_OWN
team trailing by 2+:  own lambda *= STATE_TRAIL_2_OWN
```

Red-card adjustment uses the red-card difference:

```text
team with man advantage: own lambda *= STATE_MAN_ADVANTAGE_OWN ^ advantage
team at man disadvantage: own lambda *= STATE_MAN_ADVANTAGE_OPP ^ disadvantage
```

Late-game intensity applies from minute 75 onward. Before minute 75, the multiplier is blended according to how much of the remaining effective time falls inside the late-game window.

News adjustments add a configured `goalsDelta` directly to the affected team's remaining lambda, floored at zero.

### Conditional Matrix Construction

After remaining lambdas are computed:

1. Build a remaining-goals scoreline matrix.
2. Shift every cell by the current score.
3. Drop cells with final scores above 10.
4. Normalize the resulting final-score matrix.

If no effective time remains, the matrix becomes a delta distribution at the current score.

## Simulation Cache

Scoreline matrices are cached by `src/model/tournament/simCache.ts`.

The cache key includes:

- Fixture id.
- Pre-match lambdas.
- `rho`.
- Live match state, if any.
- News adjustments.

This avoids rebuilding scoreline matrices inside the hot Monte Carlo loop. Event reversals and live-state updates invalidate the affected fixture. Ratings refits invalidate the whole cache.

## Monte Carlo Tournament Simulation

The full tournament simulation lives in `src/model/tournament/monteCarlo.ts`.

Each run uses:

- Seeded `Mulberry32` RNG.
- `N_SIMS` simulations, default `100000`.
- Precomputed scoreline CDFs for every unfinished fixture.
- Actual scores for finished fixtures.

Each simulation iteration follows four stages.

### 1. Simulate Group Fixtures

For each group:

- Finished fixtures use the actual stored result.
- Unfinished fixtures sample one scoreline from the fixture CDF.
- Live fixtures sample from the conditional final-score CDF.

The sampled and actual match results are collected per group.

### 2. Resolve Group Tables

Groups are resolved by `src/model/tournament/groupResolver.ts`.

For each group, the engine builds a table with:

- Played.
- Wins, draws, losses.
- Goals for.
- Goals against.
- Goal difference.
- Points.
- Fair-play score.

The group ranking order is:

1. Points.
2. Goal difference.
3. Goals scored.
4. Head-to-head points among tied teams.
5. Head-to-head goal difference.
6. Head-to-head goals scored.
7. Fair play.
8. Drawing of lots, simulated as a random tie-break.

The top two teams in every group advance to the round of 32.

The 12 third-placed teams are ranked separately. The best eight advance using:

1. Points.
2. Goal difference.
3. Goals scored.
4. Fair play.
5. Drawing of lots.

### 3. Build Round of 32 Field

The simulation collects:

- 12 group winners.
- 12 group runners-up.
- 8 best third-placed teams.

These 32 teams become `ADVANCE` winners for that simulation. Their `advanceCount` is incremented.

Current implementation note: `allocateThirds()` is called but its returned allocation is not used to order the bracket. The bracket currently uses the first 32 collected participants in collection order: winners, then runners-up, then thirds. This means `ADVANCE` probabilities are structurally correct, but exact `WINNER` probabilities can be affected by bracket-order approximation until the official third-place allocation is fully wired into `simulateBracket()`.

### 4. Simulate Knockout Bracket

The knockout stage is implemented in `src/model/tournament/knockout.ts`.

For each knockout match:

1. Build expected goals from both teams' attack and defence:

   ```text
   lambdaH = exp(mu + homeAttack - awayDefence)
   lambdaA = exp(mu + awayAttack - homeDefence)
   ```

2. Sample a 90-minute scoreline.
3. If the 90-minute score is not tied, the match winner advances.
4. If tied, sample extra time with lambdas scaled by `1/3`.
5. If still tied, simulate penalties.

Penalty shootout probability is:

```text
P(home wins penalties) = clamp(
  0.5 + PENALTY_KAPPA * (homeAttack - awayAttack),
  0.35,
  0.65
)
```

The bracket returns the furthest round reached by each team. The tournament winner is marked with round `6`. The winner's `winCount` is incremented.

Knockout scoreline CDFs are cached per team-strength matchup and cleared at the start of each Monte Carlo run.

## Converting Simulation Counts to Fair Prices

After all simulations finish:

```text
winnerFair(team) = winCount(team) / N_SIMS
advanceFair(team) = advanceCount(team) / N_SIMS
```

Monte Carlo standard error is calculated as a binomial standard error:

```text
stderr = sqrt(p * (1 - p) / N_SIMS)
```

For `WINNER`, the simulator computes this directly from `winnerFair`.

For `ADVANCE`, the service computes the same formula from `advanceFair` before persistence.

Example with `N_SIMS = 100000`:

```text
p = 0.25
stderr = sqrt(0.25 * 0.75 / 100000)
       = 0.001369
       = 0.1369 percentage points
```

## Invariants Before Persistence

Before writing fair prices to the database, `checkInvariants()` validates:

- Every winner probability is in `[0, 1]`.
- For every team, `WINNER` probability is not greater than `ADVANCE` probability.
- Sum of all `WINNER` fair prices is `1.0 +/- 0.005`.

If any invariant fails, the run is logged as `SIM_INVARIANT_FAILED` and nothing is persisted.

## Persistence

Valid runs are persisted through `saveSimRun()`.

The service writes:

- One `sim_runs` row containing trigger type, trigger event id, simulation count, seed, duration, ratings version, and input hash.
- One `fair_prices` row per `(team, marketType)` pair.

For 48 teams, a complete run writes 96 fair prices:

- 48 `WINNER`.
- 48 `ADVANCE`.

After the DB write, the service appends prediction-ledger rows for calibration and model monitoring.

Implementation note: `buildMcInput()` computes an input hash that includes fixture lambdas and news adjustments, but `runSimCycle()` currently replaces that with a hash based only on seed, simulation count, and ratings version before persistence. If reproducibility auditing needs exact input identity, the fuller hash should be passed through and saved.

## Relationship to Trading Signals

The fair price is consumed by `src/engine/signalEngine.ts`.

The signal engine compares the fair price to live Polymarket order books:

```text
BUY_YES edge       = fair - vwapAsk(YES) - fee
SELL_HELD_YES edge = vwapBid(YES) - fair - fee
BUY_NO edge        = (1 - fair) - vwapAsk(NO) - fee
```

The order-book layer calculates executable VWAP for a configured order size, applies slippage/depth checks, and assigns no-trade reasons when the market is too close to fair or not fillable.

So the full chain is:

```text
ratings + fixtures + live state
-> scoreline distributions
-> full tournament Monte Carlo
-> fair prices
-> order-book comparison
-> executable signal grades
```

## Important Configuration

Fair price behavior is mainly controlled by:

- `N_SIMS`: number of Monte Carlo trials.
- `SIM_DEBOUNCE_MS`: trigger debounce delay.
- `STOPPAGE_1H_MIN`, `STOPPAGE_2H_MIN`: expected stoppage time.
- `STATE_*`: in-play score, red-card, and late-game multipliers.
- `PENALTY_KAPPA`: penalty shootout strength adjustment.

Signal generation uses additional thresholds such as `INTENDED_SIZE_USD`, `MAX_SLIPPAGE_TICKS`, and grade-specific edge thresholds, but those do not change the fair price itself.

## Accuracy and Known Limitations

The fair price model is probabilistic. Its output quality depends on:

- Quality of the ratings fit.
- Freshness and correctness of fixture state.
- Correct group assignments.
- Correct live score, clock, and red-card state.
- Valid news adjustments.
- Correct World Cup bracket allocation.
- Sufficient simulation count.

Known implementation limitations:

- Exact official third-place bracket allocation is represented as a placeholder and is not currently applied to bracket ordering.
- Fair-play points are present in the table model but no card accumulation feed is wired into the simulated group table.
- Scores are truncated to `0..10`; the matrix is normalized afterward, so extreme scorelines are folded out rather than represented exactly.
- The persisted `inputsHash` is less detailed than the fuller input hash constructed during input building.
- Live state updates from event-bus match events are simplified unless the poller updates the full live-state cache.

