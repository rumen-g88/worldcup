"use strict";
/**
 * Layer 2 — Bivariate Poisson scoreline model with Dixon-Coles (1997) low-score correction.
 *
 * P(home=h, away=a) ∝ τ(h,a,λH,λA,ρ) × Poisson(h|λH) × Poisson(a|λA)
 *
 * τ corrects the Poisson independence assumption for low-score cells:
 *   τ(0,0) = 1 − λH·λA·ρ
 *   τ(0,1) = 1 + λH·ρ
 *   τ(1,0) = 1 + λA·ρ
 *   τ(1,1) = 1 − ρ
 *   τ(h,a) = 1  otherwise
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.poissonLogProb = poissonLogProb;
exports.poissonProb = poissonProb;
exports.buildScorelineMatrix = buildScorelineMatrix;
exports.pWinDrawLoss = pWinDrawLoss;
exports.sampleScoreline = sampleScoreline;
exports.buildCdf = buildCdf;
exports.sampleFromCdf = sampleFromCdf;
exports.expectedGoals = expectedGoals;
exports.scorelineLossGradients = scorelineLossGradients;
const MAX_GOALS = 10; // matrix dimension: [0..10] × [0..10]
// log-factorial lookup table to avoid recomputing
const LOG_FACT = new Array(MAX_GOALS + 1).fill(0);
for (let k = 1; k <= MAX_GOALS; k++) {
    LOG_FACT[k] = LOG_FACT[k - 1] + Math.log(k);
}
function poissonLogProb(k, lambda) {
    if (lambda <= 0)
        return k === 0 ? 0 : -Infinity;
    return -lambda + k * Math.log(lambda) - (LOG_FACT[k] ?? 0);
}
function poissonProb(k, lambda) {
    return Math.exp(poissonLogProb(k, lambda));
}
function tauCorrection(h, a, lambdaH, lambdaA, rho) {
    if (h === 0 && a === 0)
        return 1 - lambdaH * lambdaA * rho;
    if (h === 0 && a === 1)
        return 1 + lambdaH * rho;
    if (h === 1 && a === 0)
        return 1 + lambdaA * rho;
    if (h === 1 && a === 1)
        return 1 - rho;
    return 1;
}
/**
 * Build 11×11 normalized scoreline matrix for (lambdaH, lambdaA).
 * rho should be a small negative value (typically −0.1 to 0.0) to avoid negative cells.
 * Safe range enforced: rho ∈ [−0.3, 0.1].
 */
function buildScorelineMatrix(lambdaH, lambdaA, rho) {
    const clampedRho = Math.max(-0.3, Math.min(0.1, rho));
    const matrix = Array.from({ length: MAX_GOALS + 1 }, () => new Array(MAX_GOALS + 1).fill(0));
    let total = 0;
    for (let h = 0; h <= MAX_GOALS; h++) {
        const pH = poissonProb(h, lambdaH);
        for (let a = 0; a <= MAX_GOALS; a++) {
            const pA = poissonProb(a, lambdaA);
            const tau = tauCorrection(h, a, lambdaH, lambdaA, clampedRho);
            const cell = Math.max(0, pH * pA * tau);
            matrix[h][a] = cell;
            total += cell;
        }
    }
    // Normalize to account for truncation at MAX_GOALS and tau correction
    if (total > 0) {
        for (let h = 0; h <= MAX_GOALS; h++) {
            for (let a = 0; a <= MAX_GOALS; a++) {
                matrix[h][a] /= total;
            }
        }
    }
    return matrix;
}
/** Aggregate W/D/L probabilities from a scoreline matrix. */
function pWinDrawLoss(matrix) {
    let pHome = 0;
    let pDraw = 0;
    let pAway = 0;
    for (let h = 0; h <= MAX_GOALS; h++) {
        for (let a = 0; a <= MAX_GOALS; a++) {
            const p = matrix[h][a];
            if (h > a)
                pHome += p;
            else if (h === a)
                pDraw += p;
            else
                pAway += p;
        }
    }
    return { pHome, pDraw, pAway };
}
/**
 * Sample a scoreline from the matrix using a pre-drawn uniform [0,1) random number.
 * Iterates the CDF once — O(121) — returning the first cell whose cumulative probability
 * exceeds `rand`. Safe fallback to (0,0) if rand exceeds total (floating-point edge case).
 */
function sampleScoreline(matrix, rand) {
    let cumulative = 0;
    for (let h = 0; h <= MAX_GOALS; h++) {
        for (let a = 0; a <= MAX_GOALS; a++) {
            cumulative += matrix[h][a];
            if (rand < cumulative)
                return { home: h, away: a };
        }
    }
    return { home: 0, away: 0 };
}
/**
 * Build a flat CDF (length 121) from a scoreline matrix for fast binary-search sampling.
 * CDF[k] = P(scoreline index <= k), where index = h*11 + a.
 */
function buildCdf(matrix) {
    const cdf = new Float64Array(121);
    let acc = 0;
    for (let h = 0; h <= MAX_GOALS; h++) {
        for (let a = 0; a <= MAX_GOALS; a++) {
            acc += matrix[h][a];
            cdf[h * 11 + a] = acc;
        }
    }
    return cdf;
}
/**
 * Sample from a pre-computed flat CDF using binary search — O(log 121 ≈ 7 ops).
 * rand must be in [0, 1).
 */
function sampleFromCdf(cdf, rand) {
    let lo = 0;
    let hi = cdf.length - 1;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (cdf[mid] < rand)
            lo = mid + 1;
        else
            hi = mid;
    }
    return { home: lo / 11 | 0, away: lo % 11 };
}
/** Expected goals from a scoreline matrix. */
function expectedGoals(matrix) {
    let eH = 0;
    let eA = 0;
    for (let h = 0; h <= MAX_GOALS; h++) {
        for (let a = 0; a <= MAX_GOALS; a++) {
            const p = matrix[h][a];
            eH += h * p;
            eA += a * p;
        }
    }
    return { home: eH, away: eA };
}
/**
 * Compute the gradient of the cross-entropy loss w.r.t. lambdaH and lambdaA.
 *
 * Used by fitRatings to implement analytical (not numerical) gradient descent.
 *
 * Returns dL/dλH and dL/dλA for one fixture with target probs (tH, tD, tA).
 */
function scorelineLossGradients(lambdaH, lambdaA, rho, tH, tD, tA) {
    const EPS = 1e-7;
    // Numerical gradient on lambdaH and lambdaA only (rho held fixed)
    function crossEntropy(lH, lA) {
        const mat = buildScorelineMatrix(lH, lA, rho);
        const { pHome, pDraw, pAway } = pWinDrawLoss(mat);
        return -(tH * Math.log(Math.max(pHome, EPS)) +
            tD * Math.log(Math.max(pDraw, EPS)) +
            tA * Math.log(Math.max(pAway, EPS)));
    }
    const dLdLambdaH = (crossEntropy(lambdaH + EPS, lambdaA) - crossEntropy(lambdaH - EPS, lambdaA)) /
        (2 * EPS);
    const dLdLambdaA = (crossEntropy(lambdaH, lambdaA + EPS) - crossEntropy(lambdaH, lambdaA - EPS)) /
        (2 * EPS);
    return { dLdLambdaH, dLdLambdaA };
}
