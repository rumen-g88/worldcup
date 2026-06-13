/**
 * eventDiff — the critical diffing engine for API-Football event lists.
 *
 * Given a previous snapshot and a new snapshot of fixture events, detects:
 *   - New GOAL, RED_CARD, YELLOW_CARD, SUBSTITUTION, STATUS_CHANGE events
 *   - EVENT_REVERSAL: an event that was present before but is now absent (VAR)
 *
 * Uses a stable event key (fixtureId + minute + type + teamId) to match events.
 * Events are matched by key; if an event disappears it emits EVENT_REVERSAL.
 */
import type { ApifbEvent, ApifbFixtureWithEvents } from '../../types/index.js';
import { bus } from '../../bus/eventBus.js';
import type { MatchEvent, MatchEventType } from '../../bus/eventBus.js';

// State: last seen event list per fixture ID
const lastSeenEvents = new Map<number, ApifbEvent[]>();
// State: last seen fixture status per fixture
const lastSeenStatus = new Map<number, string>();

function eventKey(fixtureId: number, ev: ApifbEvent): string {
  return `${fixtureId}:${ev.time.elapsed}:${ev.type}:${ev.detail}:${ev.team.id}`;
}

function apifbTypeToMatchEventType(ev: ApifbEvent): MatchEventType | null {
  const type = ev.type.toLowerCase();
  const detail = ev.detail.toLowerCase();

  if (type === 'goal' && !detail.includes('missed') && !detail.includes('cancelled')) return 'GOAL';
  if (type === 'card' && detail.includes('red')) return 'RED_CARD';
  if (type === 'card' && detail.includes('yellow')) return 'YELLOW_CARD';
  if (type === 'subst') return 'SUBSTITUTION';
  if (type === 'var' && (detail.includes('goal cancelled') || detail.includes('goal disallowed'))) return 'EVENT_REVERSAL';
  return null;
}

function statusToMatchEventType(status: string): MatchEventType | null {
  if (status === 'HT') return 'STATUS_CHANGE';
  if (status === 'FT' || status === 'AET' || status === 'PEN') return 'STATUS_CHANGE';
  if (['SUSP', 'INT', 'ABD', 'CANC'].includes(status)) return 'STATUS_CHANGE';
  return null;
}

export function diffFixtureEvents(
  fixture: ApifbFixtureWithEvents,
  internalFixtureId: number,
  homeTeamId: number | null,
  awayTeamId: number | null,
): void {
  const apifbId = fixture.fixture.id;
  const detectedTs = new Date();
  const newEvents = fixture.events;
  const newStatus = fixture.fixture.status.short;
  const prev = lastSeenEvents.get(apifbId) ?? [];
  const prevStatus = lastSeenStatus.get(apifbId);

  // ------------------------------------------------------------------
  // Status change
  // ------------------------------------------------------------------
  if (prevStatus !== undefined && prevStatus !== newStatus) {
    const evType = statusToMatchEventType(newStatus);
    if (evType) {
      const event: MatchEvent = {
        type: evType,
        fixtureId: internalFixtureId,
        teamId: null,
        minute: fixture.fixture.status.elapsed,
        providerTs: null,
        detectedTs,
        feedLagMs: null,
        reversalOfEventId: null,
        rawJson: { status: newStatus, prevStatus },
      };
      bus.emit('matchEvent', event);
    }
  }
  lastSeenStatus.set(apifbId, newStatus);

  // ------------------------------------------------------------------
  // New events
  // ------------------------------------------------------------------
  const prevKeys = new Set(prev.map((e) => eventKey(apifbId, e)));
  const newKeys = new Set(newEvents.map((e) => eventKey(apifbId, e)));

  // Added events
  for (const ev of newEvents) {
    const key = eventKey(apifbId, ev);
    if (prevKeys.has(key)) continue;

    const evType = apifbTypeToMatchEventType(ev);
    if (!evType) continue;

    // Feed lag: we don't have provider timestamp from API-Football events;
    // use match minute as a rough indicator
    const teamId = ev.team.id === (homeTeamId ?? -1)
      ? homeTeamId
      : ev.team.id === (awayTeamId ?? -1)
      ? awayTeamId
      : null;

    const event: MatchEvent = {
      type: evType,
      fixtureId: internalFixtureId,
      teamId,
      minute: ev.time.elapsed + (ev.time.extra ?? 0),
      providerTs: null,
      detectedTs,
      feedLagMs: null,
      reversalOfEventId: null,
      rawJson: ev,
    };

    bus.emit('matchEvent', event);
  }

  // ------------------------------------------------------------------
  // Removed events → VAR reversals
  // An event present in prev but absent from new = EVENT_REVERSAL.
  // ------------------------------------------------------------------
  for (const ev of prev) {
    const key = eventKey(apifbId, ev);
    if (newKeys.has(key)) continue;

    // Only flag goal-type events being reversed (not substitutions etc.)
    const prevType = apifbTypeToMatchEventType(ev);
    if (prevType !== 'GOAL') continue;

    console.warn(`[eventDiff] EVENT_REVERSAL detected on fixture ${apifbId}: ${key}`);

    const teamId = ev.team.id === (homeTeamId ?? -1)
      ? homeTeamId
      : ev.team.id === (awayTeamId ?? -1)
      ? awayTeamId
      : null;

    const event: MatchEvent = {
      type: 'EVENT_REVERSAL',
      fixtureId: internalFixtureId,
      teamId,
      minute: ev.time.elapsed,
      providerTs: null,
      detectedTs,
      feedLagMs: null,
      reversalOfEventId: null, // resolved asynchronously by the caller once the DB row is known
      rawJson: { reversed: ev, reason: 'event absent from latest payload (VAR)' },
    };

    bus.emit('matchEvent', event);
  }

  lastSeenEvents.set(apifbId, newEvents);
}

/** Clear diff state for a fixture (e.g., after it finishes). */
export function clearFixtureState(apifbFixtureId: number): void {
  lastSeenEvents.delete(apifbFixtureId);
  lastSeenStatus.delete(apifbFixtureId);
}

/** Expose state for testing. */
export function getLastSeenEvents(apifbFixtureId: number): ApifbEvent[] | undefined {
  return lastSeenEvents.get(apifbFixtureId);
}
