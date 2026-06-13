/**
 * Layer 1 — Dixon-Coles team strength fitting.
 *
 * Model:
 *   λ_H = exp(μ + homeAdv_H + a_i − d_j)
 *   λ_A = exp(μ + a_j − d_i)
 *
 * For the neutral-venue WC, homeAdv defaults to 0 but is kept in the model
 * (set isNeutral=true per fixture to zero out the home advantage contribution).
 *
 * Optimizer: Adam with numerical gradients on the full parameter vector.
 * Identifiability: Σa = Σd = 0 enforced by centering after each step.
 * Acceptance gate: mean |model_p − target_p| ≤ 0.02 across all fixtures.
 */

import { buildScorelineMatrix, pWinDrawLoss } from '../match/dixonColes.js';
import type { TeamRating } from '../../types/index.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface FitInput {
  homeTeamId: number;
  awayTeamId: number;
  pHome: number; // de-margined probability
  pDraw: number;
  pAway: number;
  isNeutral: boolean;
}

export interface FitResult {
  ratings: Map<number, { attack: number; defence: number }>;
  mu: number;
  homeAdv: number;
  rho: number;
  fitLoss: number;
  nFixtures: number;
  modelVersion: string;
  maeCheck: number;
  passed: boolean;
}

// ---------------------------------------------------------------------------
// Seeded RNG — Mulberry32
// ---------------------------------------------------------------------------

export type RngFn = () => number;

export function createRng(seed: number): RngFn {
  let s = seed | 0;
  return function (): number {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Parameter vector layout
// [0]       mu           (global intercept)
// [1]       homeAdv      (home advantage — zero for WC neutral venues)
// [2..N+1]  attack[0..N-1]
// [N+2..2N+1] defence[0..N-1]
// [2N+2]    rho          (Dixon-Coles correction)
// ---------------------------------------------------------------------------

const EPS = 1e-6;
const L2_LAMBDA = 0.01;
const ADAM_LR = 0.05;
const ADAM_B1 = 0.9;
const ADAM_B2 = 0.999;
const ADAM_EPS = 1e-8;
const N_STEPS = 2000;
const MAE_GATE = 0.02;
const GRAD_DELTA = 1e-4;

function buildParamIdx(N: number) {
  return {
    mu: 0,
    homeAdv: 1,
    attackStart: 2,
    defenceStart: 2 + N,
    rho: 2 + 2 * N,
    total: 3 + 2 * N,
  };
}

function computeLoss(
  theta: Float64Array,
  inputs: FitInput[],
  teamIndex: Map<number, number>,
  idx: ReturnType<typeof buildParamIdx>,
): number {
  let loss = 0;
  const mu = theta[idx.mu]!;
  const homeAdv = theta[idx.homeAdv]!;
  const rho = theta[idx.rho]!;

  for (const inp of inputs) {
    const i = teamIndex.get(inp.homeTeamId)!;
    const j = teamIndex.get(inp.awayTeamId)!;
    const ai = theta[idx.attackStart + i]!;
    const dj = theta[idx.defenceStart + j]!;
    const aj = theta[idx.attackStart + j]!;
    const di = theta[idx.defenceStart + i]!;

    const logLH = mu + (inp.isNeutral ? 0 : homeAdv) + ai - dj;
    const logLA = mu + aj - di;
    const lambdaH = Math.exp(Math.max(-4, Math.min(4, logLH)));
    const lambdaA = Math.exp(Math.max(-4, Math.min(4, logLA)));

    const mat = buildScorelineMatrix(lambdaH, lambdaA, rho);
    const { pHome, pDraw, pAway } = pWinDrawLoss(mat);

    loss -=
      inp.pHome * Math.log(Math.max(pHome, EPS)) +
      inp.pDraw * Math.log(Math.max(pDraw, EPS)) +
      inp.pAway * Math.log(Math.max(pAway, EPS));
  }

  // L2 regularization on attack and defence
  const N = teamIndex.size;
  for (let k = 0; k < N; k++) {
    loss += L2_LAMBDA * (theta[idx.attackStart + k]! ** 2 + theta[idx.defenceStart + k]! ** 2);
  }

  return loss;
}

function enforceIdentifiability(theta: Float64Array, idx: ReturnType<typeof buildParamIdx>, N: number): void {
  // Center attack and defence vectors so Σa = Σd = 0
  let sumA = 0;
  let sumD = 0;
  for (let k = 0; k < N; k++) {
    sumA += theta[idx.attackStart + k]!;
    sumD += theta[idx.defenceStart + k]!;
  }
  const meanA = sumA / N;
  const meanD = sumD / N;
  for (let k = 0; k < N; k++) {
    theta[idx.attackStart + k]! -= meanA;
    theta[idx.defenceStart + k]! -= meanD;
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export function fitTeamRatings(
  inputs: FitInput[],
  teamIds: number[],
  seed = 42,
): FitResult {
  if (inputs.length === 0 || teamIds.length === 0) {
    return {
      ratings: new Map(),
      mu: 0,
      homeAdv: 0,
      rho: -0.05,
      fitLoss: Infinity,
      nFixtures: 0,
      modelVersion: 'dc-v1',
      maeCheck: Infinity,
      passed: false,
    };
  }

  const N = teamIds.length;
  const teamIndex = new Map<number, number>(teamIds.map((id, k) => [id, k]));
  const idx = buildParamIdx(N);

  // Initialize parameters
  const rng = createRng(seed);
  const theta = new Float64Array(idx.total);
  theta[idx.mu] = Math.log(1.5); // reasonable starting λ of ~1.5 goals per team
  theta[idx.homeAdv] = 0.1;     // small home advantage prior
  for (let k = 0; k < N; k++) {
    theta[idx.attackStart + k] = (rng() - 0.5) * 0.1;
    theta[idx.defenceStart + k] = (rng() - 0.5) * 0.1;
  }
  theta[idx.rho] = -0.05; // slight negative correlation (typical fitted value)

  // Adam state
  const m = new Float64Array(idx.total); // 1st moment
  const v = new Float64Array(idx.total); // 2nd moment

  for (let step = 1; step <= N_STEPS; step++) {
    const baseLoss = computeLoss(theta, inputs, teamIndex, idx);

    // Compute gradient numerically
    for (let p = 0; p < idx.total; p++) {
      const orig = theta[p]!;
      theta[p] = orig + GRAD_DELTA;
      const lossPlus = computeLoss(theta, inputs, teamIndex, idx);
      theta[p] = orig - GRAD_DELTA;
      const lossMinus = computeLoss(theta, inputs, teamIndex, idx);
      theta[p] = orig;
      const grad = (lossPlus - lossMinus) / (2 * GRAD_DELTA);

      // Adam update
      m[p] = ADAM_B1 * m[p]! + (1 - ADAM_B1) * grad;
      v[p] = ADAM_B2 * v[p]! + (1 - ADAM_B2) * grad * grad;
      const mHat = m[p]! / (1 - Math.pow(ADAM_B1, step));
      const vHat = v[p]! / (1 - Math.pow(ADAM_B2, step));
      theta[p] = orig - ADAM_LR * mHat / (Math.sqrt(vHat) + ADAM_EPS);
    }

    // Clamp rho
    theta[idx.rho] = Math.max(-0.3, Math.min(0.1, theta[idx.rho]!));

    // Enforce identifiability every 10 steps
    if (step % 10 === 0) enforceIdentifiability(theta, idx, N);

    void baseLoss; // used implicitly above
  }

  enforceIdentifiability(theta, idx, N);

  // Compute final loss and MAE
  const finalLoss = computeLoss(theta, inputs, teamIndex, idx);
  let maeSum = 0;
  for (const inp of inputs) {
    const i = teamIndex.get(inp.homeTeamId)!;
    const j = teamIndex.get(inp.awayTeamId)!;
    const lambdaH = Math.exp(
      theta[idx.mu]! + (inp.isNeutral ? 0 : theta[idx.homeAdv]!) +
      theta[idx.attackStart + i]! - theta[idx.defenceStart + j]!,
    );
    const lambdaA = Math.exp(
      theta[idx.mu]! + theta[idx.attackStart + j]! - theta[idx.defenceStart + i]!,
    );
    const mat = buildScorelineMatrix(lambdaH, lambdaA, theta[idx.rho]!);
    const { pHome, pDraw, pAway } = pWinDrawLoss(mat);
    maeSum +=
      Math.abs(pHome - inp.pHome) + Math.abs(pDraw - inp.pDraw) + Math.abs(pAway - inp.pAway);
  }
  const maeCheck = maeSum / (3 * inputs.length);

  // Build ratings map
  const ratings = new Map<number, { attack: number; defence: number }>();
  for (const [teamId, k] of teamIndex) {
    ratings.set(teamId, {
      attack: theta[idx.attackStart + k]!,
      defence: theta[idx.defenceStart + k]!,
    });
  }

  return {
    ratings,
    mu: theta[idx.mu]!,
    homeAdv: theta[idx.homeAdv]!,
    rho: theta[idx.rho]!,
    fitLoss: finalLoss,
    nFixtures: inputs.length,
    modelVersion: 'dc-v1',
    maeCheck,
    passed: maeCheck <= MAE_GATE,
  };
}

/** Convert FitResult to TeamRating array for persistence. */
export function fitResultToRatings(result: FitResult, fittedAt: Date): TeamRating[] {
  const ratings: TeamRating[] = [];
  for (const [teamId, { attack, defence }] of result.ratings) {
    ratings.push({ teamId, attack, defence, modelVersion: result.modelVersion, fittedAt });
  }
  return ratings;
}
