"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const vitest_1 = require("vitest");
const fs_1 = require("fs");
const path_1 = require("path");
const eventDiff_js_1 = require("./eventDiff.js");
const eventBus_js_1 = require("../../bus/eventBus.js");
function loadFixture(name) {
    const p = (0, path_1.join)(__dirname, '..', '..', '..', 'test', 'fixtures', name);
    return JSON.parse((0, fs_1.readFileSync)(p, 'utf-8'));
}
const liveFixtureRaw = loadFixture('apifootball-live-fixture.json');
const varReversalRaw = loadFixture('apifootball-var-reversal.json');
// Cast loaded JSON to the shape eventDiff expects
const LIVE_FIXTURE = liveFixtureRaw;
const VAR_POLL1 = (varReversalRaw['poll1']);
const VAR_POLL2 = (varReversalRaw['poll2']);
const FIXTURE_ID = 100001;
const VAR_FIXTURE_ID = 100002;
const HOME_ID_BRAZIL = 10;
const AWAY_ID_MEXICO = 20;
const HOME_ID_ARG = 30;
const AWAY_ID_GER = 40;
function collectEvents(fn) {
    const captured = [];
    const listener = (e) => captured.push(e);
    eventBus_js_1.bus.on('matchEvent', listener);
    fn();
    eventBus_js_1.bus.off('matchEvent', listener);
    return captured;
}
(0, vitest_1.beforeEach)(() => {
    (0, eventDiff_js_1.clearFixtureState)(FIXTURE_ID);
    (0, eventDiff_js_1.clearFixtureState)(VAR_FIXTURE_ID);
});
(0, vitest_1.describe)('diffFixtureEvents — first poll', () => {
    (0, vitest_1.it)('does not emit STATUS_CHANGE on first-ever poll (no prevStatus)', () => {
        const events = collectEvents(() => {
            (0, eventDiff_js_1.diffFixtureEvents)(LIVE_FIXTURE, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);
        });
        // prevStatus is undefined on first poll → status-change branch is skipped entirely
        (0, vitest_1.expect)(events.some((e) => e.type === 'STATUS_CHANGE')).toBe(false);
        // Events are diffed against empty prev → all match events (goal + card) ARE emitted
        (0, vitest_1.expect)(events.some((e) => e.type === 'GOAL')).toBe(true);
    });
    (0, vitest_1.it)('stores last-seen events after first poll', () => {
        (0, eventDiff_js_1.diffFixtureEvents)(LIVE_FIXTURE, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);
        const stored = (0, eventDiff_js_1.getLastSeenEvents)(FIXTURE_ID);
        (0, vitest_1.expect)(stored).toBeDefined();
        (0, vitest_1.expect)(stored).toHaveLength(LIVE_FIXTURE.events.length);
    });
});
(0, vitest_1.describe)('diffFixtureEvents — goal detection', () => {
    (0, vitest_1.it)('emits GOAL when a new goal event appears between polls', () => {
        // Poll 1: no events
        const emptyFixture = {
            ...LIVE_FIXTURE,
            fixture: { ...LIVE_FIXTURE.fixture, status: { short: '1H', elapsed: 20 } },
            events: [],
        };
        (0, eventDiff_js_1.diffFixtureEvents)(emptyFixture, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);
        // Poll 2: goal added
        const events = collectEvents(() => {
            (0, eventDiff_js_1.diffFixtureEvents)(LIVE_FIXTURE, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);
        });
        const goals = events.filter((e) => e.type === 'GOAL');
        (0, vitest_1.expect)(goals).toHaveLength(1);
        (0, vitest_1.expect)(goals[0].fixtureId).toBe(FIXTURE_ID);
        (0, vitest_1.expect)(goals[0].minute).toBe(23);
        (0, vitest_1.expect)(goals[0].teamId).toBe(HOME_ID_BRAZIL);
    });
    (0, vitest_1.it)('does not re-emit a goal that was already present in the previous poll', () => {
        // Poll 1 with goal present
        (0, eventDiff_js_1.diffFixtureEvents)(LIVE_FIXTURE, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);
        // Poll 2 with the same events — no new goals
        const events = collectEvents(() => {
            (0, eventDiff_js_1.diffFixtureEvents)(LIVE_FIXTURE, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);
        });
        const goals = events.filter((e) => e.type === 'GOAL');
        (0, vitest_1.expect)(goals).toHaveLength(0);
    });
});
(0, vitest_1.describe)('diffFixtureEvents — yellow card detection', () => {
    (0, vitest_1.it)('emits YELLOW_CARD for a card event', () => {
        const emptyFixture = {
            ...LIVE_FIXTURE,
            fixture: { ...LIVE_FIXTURE.fixture, status: { short: '1H', elapsed: 38 } },
            events: [],
        };
        (0, eventDiff_js_1.diffFixtureEvents)(emptyFixture, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);
        const events = collectEvents(() => {
            (0, eventDiff_js_1.diffFixtureEvents)(LIVE_FIXTURE, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);
        });
        const cards = events.filter((e) => e.type === 'YELLOW_CARD');
        (0, vitest_1.expect)(cards).toHaveLength(1);
        (0, vitest_1.expect)(cards[0].teamId).toBe(AWAY_ID_MEXICO);
        (0, vitest_1.expect)(cards[0].minute).toBe(41);
    });
});
(0, vitest_1.describe)('diffFixtureEvents — red card detection', () => {
    (0, vitest_1.it)('emits RED_CARD for a red card detail', () => {
        const redCardFixture = {
            ...LIVE_FIXTURE,
            events: [
                {
                    time: { elapsed: 55, extra: null },
                    team: { id: AWAY_ID_MEXICO, name: 'Mexico' },
                    type: 'Card',
                    detail: 'Red Card',
                    player: { id: 888, name: 'H. Lozano' },
                    assist: { id: null, name: null },
                },
            ],
        };
        const emptyFixture = { ...LIVE_FIXTURE, events: [] };
        (0, eventDiff_js_1.diffFixtureEvents)(emptyFixture, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);
        const events = collectEvents(() => {
            (0, eventDiff_js_1.diffFixtureEvents)(redCardFixture, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);
        });
        const reds = events.filter((e) => e.type === 'RED_CARD');
        (0, vitest_1.expect)(reds).toHaveLength(1);
        (0, vitest_1.expect)(reds[0].teamId).toBe(AWAY_ID_MEXICO);
    });
});
(0, vitest_1.describe)('diffFixtureEvents — STATUS_CHANGE', () => {
    (0, vitest_1.it)('emits STATUS_CHANGE when fixture status transitions from 1H to HT', () => {
        const firstHalf = {
            ...LIVE_FIXTURE,
            fixture: { ...LIVE_FIXTURE.fixture, status: { short: '1H', elapsed: 45 } },
            events: [],
        };
        (0, eventDiff_js_1.diffFixtureEvents)(firstHalf, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);
        const htFixture = {
            ...LIVE_FIXTURE,
            fixture: { ...LIVE_FIXTURE.fixture, status: { short: 'HT', elapsed: 45 } },
            events: [],
        };
        const events = collectEvents(() => {
            (0, eventDiff_js_1.diffFixtureEvents)(htFixture, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);
        });
        const statusChanges = events.filter((e) => e.type === 'STATUS_CHANGE');
        (0, vitest_1.expect)(statusChanges).toHaveLength(1);
    });
    (0, vitest_1.it)('emits STATUS_CHANGE on FT', () => {
        const secondHalf = {
            ...LIVE_FIXTURE,
            fixture: { ...LIVE_FIXTURE.fixture, status: { short: '2H', elapsed: 90 } },
            events: [],
        };
        (0, eventDiff_js_1.diffFixtureEvents)(secondHalf, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);
        const ftFixture = {
            ...LIVE_FIXTURE,
            fixture: { ...LIVE_FIXTURE.fixture, status: { short: 'FT', elapsed: 90 } },
            events: [],
        };
        const events = collectEvents(() => {
            (0, eventDiff_js_1.diffFixtureEvents)(ftFixture, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);
        });
        (0, vitest_1.expect)(events.some((e) => e.type === 'STATUS_CHANGE')).toBe(true);
    });
    (0, vitest_1.it)('does not emit STATUS_CHANGE when status is unchanged', () => {
        const fixture = {
            ...LIVE_FIXTURE,
            fixture: { ...LIVE_FIXTURE.fixture, status: { short: '2H', elapsed: 60 } },
            events: [],
        };
        (0, eventDiff_js_1.diffFixtureEvents)(fixture, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);
        const events = collectEvents(() => {
            (0, eventDiff_js_1.diffFixtureEvents)(fixture, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);
        });
        const statusChanges = events.filter((e) => e.type === 'STATUS_CHANGE');
        (0, vitest_1.expect)(statusChanges).toHaveLength(0);
    });
});
(0, vitest_1.describe)('diffFixtureEvents — EVENT_REVERSAL (VAR)', () => {
    (0, vitest_1.it)('emits EVENT_REVERSAL when a goal disappears between polls', () => {
        // Poll 1: goal present (Argentina score at 67')
        (0, eventDiff_js_1.diffFixtureEvents)(VAR_POLL1, VAR_FIXTURE_ID, HOME_ID_ARG, AWAY_ID_GER);
        // Poll 2: goal absent → VAR
        const events = collectEvents(() => {
            (0, eventDiff_js_1.diffFixtureEvents)(VAR_POLL2, VAR_FIXTURE_ID, HOME_ID_ARG, AWAY_ID_GER);
        });
        const reversals = events.filter((e) => e.type === 'EVENT_REVERSAL');
        (0, vitest_1.expect)(reversals).toHaveLength(1);
        (0, vitest_1.expect)(reversals[0].minute).toBe(67);
        (0, vitest_1.expect)(reversals[0].teamId).toBe(HOME_ID_ARG);
        (0, vitest_1.expect)(reversals[0].fixtureId).toBe(VAR_FIXTURE_ID);
    });
    (0, vitest_1.it)('does not emit EVENT_REVERSAL if goal was never present', () => {
        // Start from empty state, poll only poll2 (no goal to reverse)
        const events = collectEvents(() => {
            (0, eventDiff_js_1.diffFixtureEvents)(VAR_POLL2, VAR_FIXTURE_ID, HOME_ID_ARG, AWAY_ID_GER);
        });
        const reversals = events.filter((e) => e.type === 'EVENT_REVERSAL');
        (0, vitest_1.expect)(reversals).toHaveLength(0);
    });
    (0, vitest_1.it)('does not emit EVENT_REVERSAL for removed substitution events', () => {
        const substFixture = {
            ...LIVE_FIXTURE,
            fixture: { id: VAR_FIXTURE_ID, date: '2026-06-20T20:00:00+00:00', status: { short: '2H', elapsed: 60 } },
            events: [
                {
                    time: { elapsed: 55, extra: null },
                    team: { id: HOME_ID_ARG, name: 'Argentina' },
                    type: 'subst',
                    detail: 'Substitution 1',
                    player: { id: 111, name: 'Player A' },
                    assist: { id: 222, name: 'Player B' },
                },
            ],
        };
        (0, eventDiff_js_1.diffFixtureEvents)(substFixture, VAR_FIXTURE_ID, HOME_ID_ARG, AWAY_ID_GER);
        // Remove the substitution event (it should NOT cause EVENT_REVERSAL — only goals are flagged)
        const noSubstFixture = {
            ...substFixture,
            events: [],
        };
        const events = collectEvents(() => {
            (0, eventDiff_js_1.diffFixtureEvents)(noSubstFixture, VAR_FIXTURE_ID, HOME_ID_ARG, AWAY_ID_GER);
        });
        const reversals = events.filter((e) => e.type === 'EVENT_REVERSAL');
        (0, vitest_1.expect)(reversals).toHaveLength(0);
    });
});
(0, vitest_1.describe)('diffFixtureEvents — extra-time goals', () => {
    (0, vitest_1.it)('captures minute as elapsed + extra', () => {
        const extraTimeGoal = {
            ...LIVE_FIXTURE,
            fixture: { ...LIVE_FIXTURE.fixture, status: { short: '2H', elapsed: 45 } },
            events: [
                {
                    time: { elapsed: 45, extra: 3 },
                    team: { id: HOME_ID_BRAZIL, name: 'Brazil' },
                    type: 'Goal',
                    detail: 'Normal Goal',
                    player: { id: 999, name: 'Vinicius Jr.' },
                    assist: { id: null, name: null },
                },
            ],
        };
        const emptyFixture = { ...LIVE_FIXTURE, events: [] };
        (0, eventDiff_js_1.diffFixtureEvents)(emptyFixture, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);
        const events = collectEvents(() => {
            (0, eventDiff_js_1.diffFixtureEvents)(extraTimeGoal, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);
        });
        const goals = events.filter((e) => e.type === 'GOAL');
        (0, vitest_1.expect)(goals).toHaveLength(1);
        (0, vitest_1.expect)(goals[0].minute).toBe(48); // 45 + 3
    });
});
(0, vitest_1.describe)('clearFixtureState', () => {
    (0, vitest_1.it)('resets state so next poll is treated as first-ever', () => {
        (0, eventDiff_js_1.diffFixtureEvents)(LIVE_FIXTURE, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);
        (0, vitest_1.expect)((0, eventDiff_js_1.getLastSeenEvents)(FIXTURE_ID)).toBeDefined();
        (0, eventDiff_js_1.clearFixtureState)(FIXTURE_ID);
        (0, vitest_1.expect)((0, eventDiff_js_1.getLastSeenEvents)(FIXTURE_ID)).toBeUndefined();
    });
});
