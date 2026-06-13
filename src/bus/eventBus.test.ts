import { describe, it, expect, vi } from 'vitest';
import { bus, type MatchEvent } from './eventBus.js';

describe('eventBus', () => {
  it('emits and receives matchEvent', () => {
    const handler = vi.fn();
    bus.on('matchEvent', handler);

    const event: MatchEvent = {
      type: 'GOAL',
      fixtureId: 1,
      teamId: 2,
      minute: 45,
      providerTs: null,
      detectedTs: new Date(),
      feedLagMs: null,
      reversalOfEventId: null,
      rawJson: {},
    };
    bus.emit('matchEvent', event);

    expect(handler).toHaveBeenCalledOnce();
    expect(handler).toHaveBeenCalledWith(event);
    bus.off('matchEvent', handler);
  });

  it('emits bookUpdate', () => {
    const handler = vi.fn();
    bus.on('bookUpdate', handler);
    bus.emit('bookUpdate', { tokenId: 'abc', bestBid: 0.014, bestAsk: 0.016, bookAgeMs: 100 });
    expect(handler).toHaveBeenCalledOnce();
    bus.off('bookUpdate', handler);
  });

  it('does not leak events between tests', () => {
    const handler = vi.fn();
    bus.on('recalcRequest', handler);
    bus.off('recalcRequest', handler);
    bus.emit('recalcRequest', { triggerType: 'GOAL', triggerEventId: null });
    expect(handler).not.toHaveBeenCalled();
  });
});
