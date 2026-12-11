import { describe, expect, it } from 'vitest';

import { AlertTracker, alertsFromSession, saveAlerts } from '../src/core/alerts.js';
import type { AgentState, LimitWindow } from '../src/core/types.js';

const t = { warn: 70, crit: 90 };
const NOW = Date.parse('2026-12-04T12:00:00Z');
const RESET = NOW + 48 * 3_600_000;

function state(window: Partial<LimitWindow>, stale = false): AgentState[] {
    const w: LimitWindow = { id: 'week', label: 'Week', percent: 0, limited: false, resetsAt: RESET, ...window };
    return [{
        agent: 'codex', title: 'Codex', short: 'Cx', stale,
        data: { agent: 'codex', windows: [w], notes: [], updatedAt: NOW },
    }];
}

describe('AlertTracker', () => {
    it('only records a baseline on the first result', () => {
        expect(new AlertTracker().update(state({ percent: 100, limited: true }), t, NOW)).toEqual([]);
    });

    it('notifies when a window becomes critical, once', () => {
        const tracker = new AlertTracker();
        tracker.update(state({ percent: 80 }), t, NOW);
        const [alert] = tracker.update(state({ percent: 92 }), t, NOW);
        expect(alert).toMatchObject({ kind: 'critical', title: 'Codex: Week at 92%' });
        expect(alert.body).toContain('Resets in 2 d');
        expect(tracker.update(state({ percent: 95 }), t, NOW)).toEqual([]);
    });

    it('notifies when a window is exhausted', () => {
        const tracker = new AlertTracker();
        tracker.update(state({ percent: 95 }), t, NOW);
        expect(tracker.update(state({ percent: 100, limited: true }), t, NOW))
            .toMatchObject([{ kind: 'exhausted', title: 'Codex: Week limit reached', body: 'Resets in 2 d.' }]);
    });

    it('notifies when a busy window resets', () => {
        const tracker = new AlertTracker();
        tracker.update(state({ percent: 100, limited: true }), t, NOW);
        expect(tracker.update(state({ percent: 0, resetsAt: RESET + 7 * 24 * 3_600_000 }), t, NOW))
            .toMatchObject([{ kind: 'reset', title: 'Codex: Week limit reset', body: 'Usage is back to 0%.' }]);
    });

    it('ignores resets of quiet windows and stale data', () => {
        const tracker = new AlertTracker();
        tracker.update(state({ percent: 20 }), t, NOW);
        expect(tracker.update(state({ percent: 0, resetsAt: RESET + 1e9 }), t, NOW)).toEqual([]);
        expect(tracker.update(state({ percent: 99 }, true), t, NOW)).toEqual([]);
    });

    it('loses a transition when a new tracker replaces one that was not snapshotted', () => {
        const first = new AlertTracker();
        first.update(state({ percent: 80 }), t, NOW);
        const second = new AlertTracker();
        expect(second.update(state({ percent: 100, limited: true }), t, NOW)).toEqual([]);
    });

    it('reports a transition that happened after the snapshot was restored', () => {
        const session: Record<string, unknown> = {};
        const first = alertsFromSession(session);
        first.update(state({ percent: 80 }), t, NOW);
        saveAlerts(session, first);

        const second = alertsFromSession(session);
        expect(second.update(state({ percent: 100, limited: true }), t, NOW))
            .toMatchObject([{ kind: 'exhausted', title: 'Codex: Week limit reached' }]);
        expect(second.update(state({ percent: 100, limited: true }), t, NOW)).toEqual([]);
    });

    it('reports a reset that happened while the tracker was stored', () => {
        const session: Record<string, unknown> = {};
        const first = alertsFromSession(session);
        first.update(state({ percent: 100, limited: true }), t, NOW);
        saveAlerts(session, first);
        const second = alertsFromSession(session);
        expect(second.update(state({ percent: 0, resetsAt: RESET + 7 * 24 * 3_600_000 }), t, NOW))
            .toMatchObject([{ kind: 'reset', title: 'Codex: Week limit reset' }]);
    });

    it('does not repeat an alert that was already delivered before the snapshot', () => {
        const session: Record<string, unknown> = {};
        const first = alertsFromSession(session);
        first.update(state({ percent: 80 }), t, NOW);
        expect(first.update(state({ percent: 95 }), t, NOW)).toMatchObject([{ kind: 'critical' }]);
        saveAlerts(session, first);
        expect(alertsFromSession(session).update(state({ percent: 96 }), t, NOW)).toEqual([]);
    });

    it('keeps the baseline across a stale poll', () => {
        const tracker = new AlertTracker();
        tracker.update(state({ percent: 80 }), t, NOW);
        const before = tracker.snapshot();
        tracker.update(state({ percent: 100, limited: true }, true), t, NOW);
        expect(tracker.snapshot()).toEqual(before);
    });

    it('ignores a corrupt snapshot and treats the next result as a baseline', () => {
        const session: Record<string, unknown> = {
            alerts: { version: 1, seen: { 'codex/week': { percent: 'high', limited: false } } },
        };
        const tracker = alertsFromSession(session);
        expect(tracker.update(state({ percent: 100, limited: true }), t, NOW)).toEqual([]);
        expect(alertsFromSession({ alerts: { version: 2, seen: {} } })
            .update(state({ percent: 100, limited: true }), t, NOW)).toEqual([]);
        expect(alertsFromSession({ alerts: null }).update(state({ percent: 50 }), t, NOW)).toEqual([]);
        const badSeen = (seen: unknown) => alertsFromSession({ alerts: { version: 1, seen } })
            .update(state({ percent: 100, limited: true }), t, NOW);
        expect(badSeen({ 'codex/week': { percent: 80, limited: 'yes' } })).toEqual([]);
        expect(badSeen({ 'codex/week': { percent: 80, limited: false, resetsAt: 'tomorrow' } })).toEqual([]);
        expect(badSeen({ '': { percent: 80, limited: false } })).toEqual([]);
        expect(badSeen({ 'codex/week': { percent: Number.NaN, limited: false } })).toEqual([]);
    });
});
