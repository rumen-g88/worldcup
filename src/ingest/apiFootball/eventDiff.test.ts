import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { diffFixtureEvents, clearFixtureState, getLastSeenEvents } from './eventDiff.js';
import { bus } from '../../bus/eventBus.js';
import type { MatchEvent } from '../../bus/eventBus.js';
import type { ApifbFixtureWithEvents } from '../../types/index.js';

function loadFixture(name: string): unknown {
  const p = join(__dirname, '..', '..', '..', 'test', 'fixtures', name);
  return JSON.parse(readFileSync(p, 'utf-8'));
}

const liveFixtureRaw = loadFixture('apifootball-live-fixture.json') as Record<string, unknown>;
const varReversalRaw = loadFixture('apifootball-var-reversal.json') as Record<string, unknown>;

// Cast loaded JSON to the shape eventDiff expects
const LIVE_FIXTURE = liveFixtureRaw as unknown as ApifbFixtureWithEvents;
const VAR_POLL1 = (varReversalRaw['poll1']) as unknown as ApifbFixtureWithEvents;
const VAR_POLL2 = (varReversalRaw['poll2']) as unknown as ApifbFixtureWithEvents;

const FIXTURE_ID = 100001;
const VAR_FIXTURE_ID = 100002;
const HOME_ID_BRAZIL = 10;
const AWAY_ID_MEXICO = 20;
const HOME_ID_ARG = 30;
const AWAY_ID_GER = 40;

function collectEvents(fn: () => void): MatchEvent[] {
  const captured: MatchEvent[] = [];
  const listener = (e: MatchEvent) => captured.push(e);
  bus.on('matchEvent', listener);
  fn();
  bus.off('matchEvent', listener);
  return captured;
}

beforeEach(() => {
  clearFixtureState(FIXTURE_ID);
  clearFixtureState(VAR_FIXTURE_ID);
});

describe('diffFixtureEvents — first poll', () => {
  it('does not emit STATUS_CHANGE on first-ever poll (no prevStatus)', () => {
    const events = collectEvents(() => {
      diffFixtureEvents(LIVE_FIXTURE, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);
    });
    // prevStatus is undefined on first poll → status-change branch is skipped entirely
    expect(events.some((e) => e.type === 'STATUS_CHANGE')).toBe(false);
    // Events are diffed against empty prev → all match events (goal + card) ARE emitted
    expect(events.some((e) => e.type === 'GOAL')).toBe(true);
  });

  it('stores last-seen events after first poll', () => {
    diffFixtureEvents(LIVE_FIXTURE, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);
    const stored = getLastSeenEvents(FIXTURE_ID);
    expect(stored).toBeDefined();
    expect(stored).toHaveLength(LIVE_FIXTURE.events.length);
  });
});

describe('diffFixtureEvents — goal detection', () => {
  it('emits GOAL when a new goal event appears between polls', () => {
    // Poll 1: no events
    const emptyFixture: ApifbFixtureWithEvents = {
      ...LIVE_FIXTURE,
      fixture: { ...LIVE_FIXTURE.fixture, status: { short: '1H', elapsed: 20 } },
      events: [],
    };
    diffFixtureEvents(emptyFixture, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);

    // Poll 2: goal added
    const events = collectEvents(() => {
      diffFixtureEvents(LIVE_FIXTURE, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);
    });

    const goals = events.filter((e) => e.type === 'GOAL');
    expect(goals).toHaveLength(1);
    expect(goals[0]!.fixtureId).toBe(FIXTURE_ID);
    expect(goals[0]!.minute).toBe(23);
    expect(goals[0]!.teamId).toBe(HOME_ID_BRAZIL);
  });

  it('does not re-emit a goal that was already present in the previous poll', () => {
    // Poll 1 with goal present
    diffFixtureEvents(LIVE_FIXTURE, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);

    // Poll 2 with the same events — no new goals
    const events = collectEvents(() => {
      diffFixtureEvents(LIVE_FIXTURE, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);
    });

    const goals = events.filter((e) => e.type === 'GOAL');
    expect(goals).toHaveLength(0);
  });
});

describe('diffFixtureEvents — yellow card detection', () => {
  it('emits YELLOW_CARD for a card event', () => {
    const emptyFixture: ApifbFixtureWithEvents = {
      ...LIVE_FIXTURE,
      fixture: { ...LIVE_FIXTURE.fixture, status: { short: '1H', elapsed: 38 } },
      events: [],
    };
    diffFixtureEvents(emptyFixture, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);

    const events = collectEvents(() => {
      diffFixtureEvents(LIVE_FIXTURE, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);
    });

    const cards = events.filter((e) => e.type === 'YELLOW_CARD');
    expect(cards).toHaveLength(1);
    expect(cards[0]!.teamId).toBe(AWAY_ID_MEXICO);
    expect(cards[0]!.minute).toBe(41);
  });
});

describe('diffFixtureEvents — red card detection', () => {
  it('emits RED_CARD for a red card detail', () => {
    const redCardFixture: ApifbFixtureWithEvents = {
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

    const emptyFixture: ApifbFixtureWithEvents = { ...LIVE_FIXTURE, events: [] };
    diffFixtureEvents(emptyFixture, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);

    const events = collectEvents(() => {
      diffFixtureEvents(redCardFixture, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);
    });

    const reds = events.filter((e) => e.type === 'RED_CARD');
    expect(reds).toHaveLength(1);
    expect(reds[0]!.teamId).toBe(AWAY_ID_MEXICO);
  });
});

describe('diffFixtureEvents — STATUS_CHANGE', () => {
  it('emits STATUS_CHANGE when fixture status transitions from 1H to HT', () => {
    const firstHalf: ApifbFixtureWithEvents = {
      ...LIVE_FIXTURE,
      fixture: { ...LIVE_FIXTURE.fixture, status: { short: '1H', elapsed: 45 } },
      events: [],
    };
    diffFixtureEvents(firstHalf, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);

    const htFixture: ApifbFixtureWithEvents = {
      ...LIVE_FIXTURE,
      fixture: { ...LIVE_FIXTURE.fixture, status: { short: 'HT', elapsed: 45 } },
      events: [],
    };

    const events = collectEvents(() => {
      diffFixtureEvents(htFixture, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);
    });

    const statusChanges = events.filter((e) => e.type === 'STATUS_CHANGE');
    expect(statusChanges).toHaveLength(1);
  });

  it('emits STATUS_CHANGE on FT', () => {
    const secondHalf: ApifbFixtureWithEvents = {
      ...LIVE_FIXTURE,
      fixture: { ...LIVE_FIXTURE.fixture, status: { short: '2H', elapsed: 90 } },
      events: [],
    };
    diffFixtureEvents(secondHalf, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);

    const ftFixture: ApifbFixtureWithEvents = {
      ...LIVE_FIXTURE,
      fixture: { ...LIVE_FIXTURE.fixture, status: { short: 'FT', elapsed: 90 } },
      events: [],
    };

    const events = collectEvents(() => {
      diffFixtureEvents(ftFixture, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);
    });

    expect(events.some((e) => e.type === 'STATUS_CHANGE')).toBe(true);
  });

  it('does not emit STATUS_CHANGE when status is unchanged', () => {
    const fixture: ApifbFixtureWithEvents = {
      ...LIVE_FIXTURE,
      fixture: { ...LIVE_FIXTURE.fixture, status: { short: '2H', elapsed: 60 } },
      events: [],
    };
    diffFixtureEvents(fixture, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);

    const events = collectEvents(() => {
      diffFixtureEvents(fixture, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);
    });

    const statusChanges = events.filter((e) => e.type === 'STATUS_CHANGE');
    expect(statusChanges).toHaveLength(0);
  });
});

describe('diffFixtureEvents — EVENT_REVERSAL (VAR)', () => {
  it('emits EVENT_REVERSAL when a goal disappears between polls', () => {
    // Poll 1: goal present (Argentina score at 67')
    diffFixtureEvents(VAR_POLL1, VAR_FIXTURE_ID, HOME_ID_ARG, AWAY_ID_GER);

    // Poll 2: goal absent → VAR
    const events = collectEvents(() => {
      diffFixtureEvents(VAR_POLL2, VAR_FIXTURE_ID, HOME_ID_ARG, AWAY_ID_GER);
    });

    const reversals = events.filter((e) => e.type === 'EVENT_REVERSAL');
    expect(reversals).toHaveLength(1);
    expect(reversals[0]!.minute).toBe(67);
    expect(reversals[0]!.teamId).toBe(HOME_ID_ARG);
    expect(reversals[0]!.fixtureId).toBe(VAR_FIXTURE_ID);
  });

  it('does not emit EVENT_REVERSAL if goal was never present', () => {
    // Start from empty state, poll only poll2 (no goal to reverse)
    const events = collectEvents(() => {
      diffFixtureEvents(VAR_POLL2, VAR_FIXTURE_ID, HOME_ID_ARG, AWAY_ID_GER);
    });

    const reversals = events.filter((e) => e.type === 'EVENT_REVERSAL');
    expect(reversals).toHaveLength(0);
  });

  it('does not emit EVENT_REVERSAL for removed substitution events', () => {
    const substFixture: ApifbFixtureWithEvents = {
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

    diffFixtureEvents(substFixture, VAR_FIXTURE_ID, HOME_ID_ARG, AWAY_ID_GER);

    // Remove the substitution event (it should NOT cause EVENT_REVERSAL — only goals are flagged)
    const noSubstFixture: ApifbFixtureWithEvents = {
      ...substFixture,
      events: [],
    };

    const events = collectEvents(() => {
      diffFixtureEvents(noSubstFixture, VAR_FIXTURE_ID, HOME_ID_ARG, AWAY_ID_GER);
    });

    const reversals = events.filter((e) => e.type === 'EVENT_REVERSAL');
    expect(reversals).toHaveLength(0);
  });
});

describe('diffFixtureEvents — extra-time goals', () => {
  it('captures minute as elapsed + extra', () => {
    const extraTimeGoal: ApifbFixtureWithEvents = {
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

    const emptyFixture: ApifbFixtureWithEvents = { ...LIVE_FIXTURE, events: [] };
    diffFixtureEvents(emptyFixture, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);

    const events = collectEvents(() => {
      diffFixtureEvents(extraTimeGoal, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);
    });

    const goals = events.filter((e) => e.type === 'GOAL');
    expect(goals).toHaveLength(1);
    expect(goals[0]!.minute).toBe(48); // 45 + 3
  });
});

describe('clearFixtureState', () => {
  it('resets state so next poll is treated as first-ever', () => {
    diffFixtureEvents(LIVE_FIXTURE, FIXTURE_ID, HOME_ID_BRAZIL, AWAY_ID_MEXICO);
    expect(getLastSeenEvents(FIXTURE_ID)).toBeDefined();

    clearFixtureState(FIXTURE_ID);
    expect(getLastSeenEvents(FIXTURE_ID)).toBeUndefined();
  });
});
