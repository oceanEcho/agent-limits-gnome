import { describe, expect, it } from 'vitest';

import { formatDuration, formatReset, levelOf, panelSegment, windowLabel, worstWindow } from '../src/core/format.js';
import type { AgentLimits, LimitWindow } from '../src/core/types.js';

const t = { warn: 70, crit: 90 };
const win = (percent: number, limited = false): LimitWindow => ({ id: String(percent), label: 'x', percent, limited });

describe('format', () => {
    it('formats durations', () => {
        expect(formatDuration(45 * 60_000)).toBe('45 min');
        expect(formatDuration(3 * 3600_000)).toBe('3 h');
        expect(formatDuration((2 * 60 + 5) * 60_000)).toBe('2 h 5 min');
        expect(formatDuration((2 * 24 + 17) * 3600_000)).toBe('2 d 17 h');
    });

    it('formats resets relative to now', () => {
        expect(formatReset(undefined, 0)).toBe('');
        expect(formatReset(1000, 2000)).toBe('reset');
        expect(formatReset(3600_000, 0)).toBe('resets in 1 h');
    });

    it('labels known window lengths', () => {
        expect(windowLabel(18000)).toBe('5 hours');
        expect(windowLabel(604800)).toBe('Week');
        expect(windowLabel(30 * 86400)).toBe('Month');
        expect(windowLabel(3600)).toBe('1 h');
    });

    it('picks exhausted windows over higher percentages', () => {
        const data: AgentLimits = { agent: 'codex', windows: [win(95), win(40, true)], notes: [], updatedAt: 0 };
        expect(worstWindow(data)?.percent).toBe(40);
    });

    it('maps percent to levels', () => {
        expect(levelOf(undefined, t)).toBe('unknown');
        expect(levelOf(win(10), t)).toBe('ok');
        expect(levelOf(win(70), t)).toBe('warn');
        expect(levelOf(win(90), t)).toBe('crit');
        expect(levelOf(win(5, true), t)).toBe('crit');
    });

    it('shows only the worst window of nested limits', () => {
        const data: AgentLimits = { agent: 'codex', windows: [win(12.6), win(71)], notes: [], updatedAt: 0 };
        expect(panelSegment({ agent: 'codex', title: 'Codex', short: 'Cx', data, stale: false }, t))
            .toEqual({ short: 'Cx', parts: [{ text: '71%', level: 'warn' }], stale: false });
    });

    it('shows every window of separate pools', () => {
        const data: AgentLimits = { agent: 'cursor', windows: [win(6.7), win(95)], separatePools: true, notes: [], updatedAt: 0 };
        expect(panelSegment({ agent: 'cursor', title: 'Cursor', short: 'Cu', data, stale: false }, t).parts)
            .toEqual([{ text: '7%', level: 'ok' }, { text: '95%', level: 'crit' }]);
    });

    it('marks failures without data', () => {
        const state = { agent: 'cursor' as const, title: 'Cursor', short: 'Cu', stale: false, failure: { kind: 'error' as const, message: 'x' } };
        expect(panelSegment(state, t).parts).toEqual([{ text: '!', level: 'unknown' }]);
    });
});
