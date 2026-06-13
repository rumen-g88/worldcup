/**
 * Overround / margin stripping.
 *
 * Two methods:
 *   - proportional: scale each implied probability by 1/overround
 *   - power:        find exponent k such that sum(p^(1/k)) = 1; default (better for longshots)
 *
 * References:
 *   Kuypers (2000), Clarke et al. (2017) for power method performance vs proportional.
 */

/** Convert decimal odds to raw implied probability. */
export function decToImplied(dec: number): number {
  if (dec <= 1) throw new Error(`invalid decimal odds: ${dec}`);
  return 1 / dec;
}

/**
 * Proportional normalization.
 * Scales each implied probability by 1 / (sum of implied probs).
 */
export function stripProportional(
  homeDec: number,
  drawDec: number,
  awayDec: number,
): { pHome: number; pDraw: number; pAway: number } {
  const raw = [homeDec, drawDec, awayDec].map(decToImplied);
  const total = raw.reduce((s, p) => s + p, 0);
  const [pH, pD, pA] = raw.map((p) => p / total);
  return { pHome: pH!, pDraw: pD!, pAway: pA! };
}

/**
 * Power method (Kuypers 2000).
 *
 * Find exponent k ∈ (0, 1) such that Σ raw_i^(1/k) = 1.
 * At k=1 the sum equals the overround Q > 1; as k → 0 the sum → 0.
 * sumAtK is monotonically increasing in k, so the root lies in (0, 1).
 *
 * Bisection direction: when sum > 1, k is too large → decrease hi.
 *                      when sum < 1, k is too small → increase lo.
 *
 * Effect vs proportional: favorites gain slightly; longshots lose slightly.
 * This is correct: bookmakers under-cut longshot prices (FLB), so true
 * longshot probs are lower than proportional stripping implies.
 */
export function stripPower(
  homeDec: number,
  drawDec: number,
  awayDec: number,
  epsilon = 1e-7,
  maxIter = 100,
): { pHome: number; pDraw: number; pAway: number } {
  const raws = [homeDec, drawDec, awayDec].map(decToImplied);
  const overround = raws.reduce((s, p) => s + p, 0);

  if (Math.abs(overround - 1) < epsilon) {
    return { pHome: raws[0]!, pDraw: raws[1]!, pAway: raws[2]! };
  }

  function sumAtK(k: number): number {
    return raws.reduce((s, p) => s + p ** (1 / k), 0);
  }

  // sumAtK is monotonically increasing; root is in (0, 1) for Q > 1.
  // At k=0.1 (very small) sum → 0; at k=1 sum = Q > 1.
  let lo = 0.1;
  let hi = 1.0;

  for (let i = 0; i < maxIter; i++) {
    const mid = (lo + hi) / 2;
    const s = sumAtK(mid);
    if (Math.abs(s - 1) < epsilon) break;
    if (s > 1) hi = mid;  // k too large — reduce upper bound
    else lo = mid;         // k too small — raise lower bound
  }

  const k = (lo + hi) / 2;
  const probs = raws.map((p) => p ** (1 / k));
  const total = probs.reduce((s, p) => s + p, 0);
  const normalized = probs.map((p) => p / total);

  return { pHome: normalized[0]!, pDraw: normalized[1]!, pAway: normalized[2]! };
}

/**
 * Shin's method (Shin 1993).
 *
 * Models a bookmaker setting prices against a fraction z of informed bettors.
 * Bookmaker pricing equation: q_i = (Q − z) · p_i + z/n
 * Solving for true probs:    p_i = (q_i − z/n) / (Q − z)
 *
 * z is estimated from overround Q and outcome count n:
 *   z = (Q − 1) / (Q − 1 + 1/n)
 *
 * Effect vs proportional: favorites gain slightly; longshots lose slightly.
 * This corrects the systematic bias where proportional stripping over-truncates longshot margins.
 */
export function stripShin(
  homeDec: number,
  drawDec: number,
  awayDec: number,
): { pHome: number; pDraw: number; pAway: number } {
  const raws = [homeDec, drawDec, awayDec].map(decToImplied);
  const Q = raws.reduce((s, p) => s + p, 0);
  const n = raws.length;

  if (Math.abs(Q - 1) < 1e-7) {
    return { pHome: raws[0]!, pDraw: raws[1]!, pAway: raws[2]! };
  }

  const z = (Q - 1) / (Q - 1 + 1 / n);
  const denom = Q - z;
  const probs = raws.map((q) => Math.max(0, (q - z / n) / denom));
  const total = probs.reduce((s, p) => s + p, 0);
  const normalized = probs.map((p) => (total > 0 ? p / total : 1 / n));

  return { pHome: normalized[0]!, pDraw: normalized[1]!, pAway: normalized[2]! };
}

/** Default stripping: power method. Use stripShin as an alternative. */
export function stripMargin(
  homeDec: number,
  drawDec: number,
  awayDec: number,
): { pHome: number; pDraw: number; pAway: number } {
  return stripPower(homeDec, drawDec, awayDec);
}
