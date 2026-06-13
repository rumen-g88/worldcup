/**
 * In-memory ratings store — single source of truth for current team strengths.
 *
 * The MC engine reads from here; fitRatings writes here (and to the DB).
 * If no fit has been run yet, falls back to uniform attack=0, defence=0
 * (yields equal W/D/L probabilities from the model).
 */

import type { TeamRating } from '../../types/index.js';
import { saveTeamRatings, loadLatestRatings } from '../../db/repo/ratingsRepo.js';
import { bus } from '../../bus/eventBus.js';
import type { FitResult } from './fitRatings.js';
import { fitResultToRatings } from './fitRatings.js';

interface GlobalParams {
  mu: number;
  homeAdv: number;
  rho: number;
  modelVersion: string;
  fittedAt: Date;
}

let ratingsByTeam = new Map<number, TeamRating>();
let globalParams: GlobalParams = {
  mu: Math.log(1.2), // fallback: ~1.2 goals per team
  homeAdv: 0,
  rho: -0.05,
  modelVersion: 'uninitialised',
  fittedAt: new Date(0),
};

// ---------------------------------------------------------------------------
// Read API
// ---------------------------------------------------------------------------

export function getRating(teamId: number): TeamRating | null {
  return ratingsByTeam.get(teamId) ?? null;
}

export function getAllRatings(): TeamRating[] {
  return [...ratingsByTeam.values()];
}

export function getGlobalParams(): GlobalParams {
  return { ...globalParams };
}

export function getCurrentVersion(): string {
  return globalParams.modelVersion;
}

/** λ for home team i vs away team j (neutral venue: homeAdvContrib = 0). */
export function getLambda(homeTeamId: number, awayTeamId: number, isNeutral = true): { lambdaH: number; lambdaA: number } {
  const home = ratingsByTeam.get(homeTeamId);
  const away = ratingsByTeam.get(awayTeamId);
  const ai = home?.attack ?? 0;
  const dj = away?.defence ?? 0;
  const aj = away?.attack ?? 0;
  const di = home?.defence ?? 0;
  const { mu, homeAdv, rho: _rho } = globalParams;
  const hadv = isNeutral ? 0 : homeAdv;
  return {
    lambdaH: Math.exp(mu + hadv + ai - dj),
    lambdaA: Math.exp(mu + aj - di),
  };
}

export function getRho(): number {
  return globalParams.rho;
}

// ---------------------------------------------------------------------------
// Write API
// ---------------------------------------------------------------------------

export async function applyFitResult(result: FitResult, persistToDB = true): Promise<void> {
  if (result.ratings.size === 0) return;

  const fittedAt = new Date();
  const newRatings = fitResultToRatings(result, fittedAt);

  ratingsByTeam = new Map<number, TeamRating>(newRatings.map((r) => [r.teamId, r]));
  globalParams = {
    mu: result.mu,
    homeAdv: result.homeAdv,
    rho: result.rho,
    modelVersion: result.modelVersion,
    fittedAt,
  };

  if (persistToDB) {
    await saveTeamRatings(newRatings, result.fitLoss, result.nFixtures);
  }

  bus.emit('ratingsFitted', { modelVersion: result.modelVersion });
}

/** Hydrate from DB on boot; returns false if no ratings found. */
export async function hydrateFromDb(): Promise<boolean> {
  const stored = await loadLatestRatings();
  if (stored.length === 0) return false;

  ratingsByTeam = new Map<number, TeamRating>(stored.map((r) => [r.teamId, r]));
  // globalParams mu/homeAdv/rho not stored in current schema (team_ratings stores per-team).
  // Keep the defaults; they will be updated on next fit.
  if (stored[0]) {
    globalParams = {
      ...globalParams,
      modelVersion: stored[0].modelVersion,
      fittedAt: stored[0].fittedAt,
    };
  }
  return true;
}
