import type { MatchOdds } from '../../types/index.js';

/**
 * OddsProvider interface.
 * Concrete implementations: ApiFootballOdds (used in Phase 1).
 * Swap to a sharper source (e.g., The Odds API) by implementing this interface
 * and passing the new provider to the engine.
 */
export interface OddsProvider {
  readonly name: string;
  getPreMatchOdds(fixtureId: number): Promise<MatchOdds | null>;
  getLiveOdds(fixtureId: number): Promise<MatchOdds | null>;
}
