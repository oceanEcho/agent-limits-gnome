import { describe, expect, it } from 'vitest';

import { AlertTracker } from '../src/core/alerts.js';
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
});
