import { formatDuration } from './format.js';
import type { LimitWindow } from './types.js';

export type Pace =
    | { kind: 'exhausted' }
    /** At the current rate the limit runs out before the window resets. */
    | { kind: 'over'; runsOutIn: number }
    /** Projected usage at reset, percent. */
    | { kind: 'ok'; projected: number };

/** Below these, a projection is mostly noise. */
const MIN_ELAPSED_FRACTION = 0.03;
const MIN_PERCENT = 1;

/** Linear projection of a window's usage to its reset; undefined when there is too little to go on. */
export function paceOf(window: LimitWindow, now: number): Pace | undefined {
    if (window.limited)
        return { kind: 'exhausted' };
    const { resetsAt, durationMs } = window;
    if (resetsAt === undefined || durationMs === undefined || durationMs <= 0 || resetsAt <= now)
        return undefined;
    const elapsed = now - (resetsAt - durationMs);
    if (elapsed / durationMs < MIN_ELAPSED_FRACTION || window.percent < MIN_PERCENT)
        return undefined;

    const perMs = window.percent / elapsed;
    const runsOutIn = (100 - window.percent) / perMs;
    if (now + runsOutIn < resetsAt)
        return { kind: 'over', runsOutIn };
    return { kind: 'ok', projected: window.percent + perMs * (resetsAt - now) };
}

export function formatPace(pace: Pace | undefined): string {
    switch (pace?.kind) {
    case 'over':
        return `runs out in ~${formatDuration(pace.runsOutIn)}`;
    case 'ok':
        return `~${Math.round(pace.projected)}% by reset`;
    default:
        return '';
    }
}

/** Start of the calendar month before `resetsAt`, for monthly windows that renew on a fixed day. */
export function monthBefore(resetsAt: number): number {
    const date = new Date(resetsAt);
    const day = date.getUTCDate();
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() - 1);
    const daysInMonth = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
    date.setUTCDate(Math.min(day, daysInMonth));
    return date.getTime();
}
