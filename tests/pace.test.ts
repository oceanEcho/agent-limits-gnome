import { describe, expect, it } from 'vitest';

import { formatPace, monthBefore, paceOf } from '../src/core/pace.js';
import type { LimitWindow } from '../src/core/types.js';

const HOUR = 3_600_000;
const WEEK = 7 * 24 * HOUR;
const NOW = Date.parse('2026-12-04T12:00:00Z');

function week(percent: number, elapsedHours: number, limited = false): LimitWindow {
    return { id: 'w', label: 'Week', percent, limited, durationMs: WEEK, resetsAt: NOW - elapsedHours * HOUR + WEEK };
}

describe('paceOf', () => {
    it('warns when the limit runs out before the reset', () => {
        const pace = paceOf(week(96, 24), NOW);
        expect(pace?.kind).toBe('over');
        expect(formatPace(pace)).toBe('runs out in ~1 h');
    });

    it('projects usage at reset when on track', () => {
        const pace = paceOf(week(10, WEEK / HOUR / 2), NOW);
        expect(pace).toEqual({ kind: 'ok', projected: 20 });
        expect(formatPace(pace)).toBe('~20% by reset');
    });

    it('marks exhausted windows', () => {
        expect(paceOf(week(100, 24, true), NOW)).toEqual({ kind: 'exhausted' });
        expect(formatPace({ kind: 'exhausted' })).toBe('');
    });

    it('stays quiet without enough data', () => {
        expect(paceOf(week(50, 1), NOW)).toBeUndefined();
        expect(paceOf(week(0, 48), NOW)).toBeUndefined();
        expect(paceOf({ ...week(50, 48), durationMs: undefined }, NOW)).toBeUndefined();
    });
});

describe('monthBefore', () => {
    it('steps back one calendar month', () => {
        expect(new Date(monthBefore(Date.parse('2026-12-31T08:00:00Z'))).toISOString()).toBe('2026-11-30T08:00:00.000Z');
        expect(new Date(monthBefore(Date.parse('2027-03-31T08:00:00Z'))).toISOString()).toBe('2027-02-28T08:00:00.000Z');
        expect(new Date(monthBefore(Date.parse('2027-01-15T08:00:00Z'))).toISOString()).toBe('2026-12-15T08:00:00.000Z');
    });
});
