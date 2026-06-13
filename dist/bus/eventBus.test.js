"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const vitest_1 = require("vitest");
const eventBus_js_1 = require("./eventBus.js");
(0, vitest_1.describe)('eventBus', () => {
    (0, vitest_1.it)('emits and receives matchEvent', () => {
        const handler = vitest_1.vi.fn();
        eventBus_js_1.bus.on('matchEvent', handler);
        const event = {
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
        eventBus_js_1.bus.emit('matchEvent', event);
        (0, vitest_1.expect)(handler).toHaveBeenCalledOnce();
        (0, vitest_1.expect)(handler).toHaveBeenCalledWith(event);
        eventBus_js_1.bus.off('matchEvent', handler);
    });
    (0, vitest_1.it)('emits bookUpdate', () => {
        const handler = vitest_1.vi.fn();
        eventBus_js_1.bus.on('bookUpdate', handler);
        eventBus_js_1.bus.emit('bookUpdate', { tokenId: 'abc', bestBid: 0.014, bestAsk: 0.016, bookAgeMs: 100 });
        (0, vitest_1.expect)(handler).toHaveBeenCalledOnce();
        eventBus_js_1.bus.off('bookUpdate', handler);
    });
    (0, vitest_1.it)('does not leak events between tests', () => {
        const handler = vitest_1.vi.fn();
        eventBus_js_1.bus.on('recalcRequest', handler);
        eventBus_js_1.bus.off('recalcRequest', handler);
        eventBus_js_1.bus.emit('recalcRequest', { triggerType: 'GOAL', triggerEventId: null });
        (0, vitest_1.expect)(handler).not.toHaveBeenCalled();
    });
});
