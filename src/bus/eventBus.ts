import { EventEmitter } from 'events';

// ---------------------------------------------------------------------------
// Event payload types
// ---------------------------------------------------------------------------

export type MatchEventType =
  | 'GOAL'
  | 'RED_CARD'
  | 'YELLOW_CARD'
  | 'SUBSTITUTION'
  | 'STATUS_CHANGE'
  | 'EVENT_REVERSAL';

export interface MatchEvent {
  type: MatchEventType;
  fixtureId: number;
  teamId: number | null;
  minute: number | null;
  providerTs: Date | null;
  detectedTs: Date;
  feedLagMs: number | null;
  reversalOfEventId: number | null;
  rawJson: unknown;
}

export interface BookUpdate {
  tokenId: string;
  bestBid: number;
  bestAsk: number;
  bookAgeMs: number;
}

export interface RecalcRequest {
  triggerType: string;
  triggerEventId: number | null;
}

export interface RatingsFitted {
  modelVersion: string;
}

export interface NewsAdjustmentChanged {
  teamId: number;
}

// ---------------------------------------------------------------------------
// Typed event map
// ---------------------------------------------------------------------------

interface BusEvents {
  matchEvent: (e: MatchEvent) => void;
  bookUpdate: (e: BookUpdate) => void;
  recalcRequest: (e: RecalcRequest) => void;
  ratingsFitted: (e: RatingsFitted) => void;
  newsAdjustmentChanged: (e: NewsAdjustmentChanged) => void;
}

// ---------------------------------------------------------------------------
// Typed pub/sub wrapper
// ---------------------------------------------------------------------------

class TypedEventBus {
  private emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(50);
  }

  on<K extends keyof BusEvents>(event: K, listener: BusEvents[K]): this {
    this.emitter.on(event, listener as (...args: unknown[]) => void);
    return this;
  }

  off<K extends keyof BusEvents>(event: K, listener: BusEvents[K]): this {
    this.emitter.off(event, listener as (...args: unknown[]) => void);
    return this;
  }

  emit<K extends keyof BusEvents>(event: K, payload: Parameters<BusEvents[K]>[0]): void {
    this.emitter.emit(event, payload);
  }
}

export const bus = new TypedEventBus();
