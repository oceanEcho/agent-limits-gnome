import { formatPercent, formatReset, levelOf, type Thresholds } from './format.js';
import { formatPace, paceOf } from './pace.js';
import type { AgentId, AgentState, LimitWindow } from './types.js';

export type AlertKind = 'exhausted' | 'critical' | 'reset';

export interface Alert {
    kind: AlertKind;
    agent: AgentId;
    title: string;
    body: string;
}

interface Seen {
    percent: number;
    limited: boolean;
    resetsAt?: number;
}

/** Plain data the loader can keep across disable/enable. Versioned so an unknown shape is ignored. */
export interface AlertSnapshot {
    version: 1;
    seen: Record<string, Seen>;
}

/** Key in the loader's session bag. */
export const ALERT_SESSION_KEY = 'alerts';

/** A reset is noticed when the reset time moves at least this far forward. */
const RESET_SHIFT_MS = 60_000;

/**
 * Turns successive poll results into notifications: a window becoming critical, becoming
 * exhausted, or resetting after it was at least at the warning level. The first result for a
 * window only sets the baseline, so enabling the extension or logging in does not notify.
 */
export class AlertTracker {
    private seen = new Map<string, Seen>();

    /** A copy the loader can hold while this instance is destroyed. */
    snapshot(): AlertSnapshot {
        const seen: Record<string, Seen> = {};
        for (const [key, value] of this.seen) {
            seen[key] = value.resetsAt === undefined
                ? { percent: value.percent, limited: value.limited }
                : { percent: value.percent, limited: value.limited, resetsAt: value.resetsAt };
        }
        return { version: 1, seen };
    }

    /**
     * Replaces the baseline. Returns false, and changes nothing, when `data` is not a snapshot
     * this version understands: a bad blob must not invent or suppress notifications.
     */
    restore(data: unknown): boolean {
        const seen = parseSnapshot(data);
        if (!seen)
            return false;
        this.seen = seen;
        return true;
    }

    update(states: AgentState[], t: Thresholds, now: number): Alert[] {
        const alerts: Alert[] = [];
        for (const state of states) {
            if (!state.data || state.stale)
                continue;
            for (const window of state.data.windows) {
                const key = `${state.agent}/${window.id}`;
                const before = this.seen.get(key);
                this.seen.set(key, { percent: window.percent, limited: window.limited, resetsAt: window.resetsAt });
                if (!before)
                    continue;
                const kind = alertKind(before, window, t);
                if (kind)
                    alerts.push({ kind, agent: state.agent, title: alertTitle(kind, state.title, window), body: alertBody(kind, window, now) });
            }
        }
        return alerts;
    }
}

/** Tracker whose baseline is the snapshot stored in the loader's session bag, if it is valid. */
export function alertsFromSession(session: Record<string, unknown> | undefined): AlertTracker {
    const tracker = new AlertTracker();
    if (session)
        tracker.restore(session[ALERT_SESSION_KEY]);
    return tracker;
}

export function saveAlerts(session: Record<string, unknown>, tracker: AlertTracker): void {
    session[ALERT_SESSION_KEY] = tracker.snapshot();
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseSeen(value: unknown): Seen | undefined {
    if (!isRecord(value) || typeof value.percent !== 'number' || !Number.isFinite(value.percent))
        return undefined;
    if (typeof value.limited !== 'boolean')
        return undefined;
    if (value.resetsAt !== undefined && (typeof value.resetsAt !== 'number' || !Number.isFinite(value.resetsAt)))
        return undefined;
    return value.resetsAt === undefined
        ? { percent: value.percent, limited: value.limited }
        : { percent: value.percent, limited: value.limited, resetsAt: value.resetsAt };
}

function parseSnapshot(data: unknown): Map<string, Seen> | undefined {
    if (!isRecord(data) || data.version !== 1 || !isRecord(data.seen))
        return undefined;
    const seen = new Map<string, Seen>();
    for (const [key, value] of Object.entries(data.seen)) {
        if (key === '')
            return undefined;
        const parsed = parseSeen(value);
        if (!parsed)
            return undefined;
        seen.set(key, parsed);
    }
    return seen;
}

function alertKind(before: Seen, now: LimitWindow, t: Thresholds): AlertKind | undefined {
    const wasNotable = before.limited || before.percent >= t.warn;
    const resetMoved = before.resetsAt !== undefined && now.resetsAt !== undefined &&
        now.resetsAt - before.resetsAt >= RESET_SHIFT_MS;
    if (wasNotable && !now.limited && (resetMoved || now.percent < before.percent - t.warn / 2))
        return 'reset';
    if (now.limited && !before.limited)
        return 'exhausted';
    const wasCritical = levelOf({ ...now, percent: before.percent, limited: before.limited }, t) === 'crit';
    if (!now.limited && levelOf(now, t) === 'crit' && !wasCritical)
        return 'critical';
    return undefined;
}

function alertTitle(kind: AlertKind, agent: string, window: LimitWindow): string {
    switch (kind) {
    case 'exhausted':
        return `${agent}: ${window.label} limit reached`;
    case 'critical':
        return `${agent}: ${window.label} at ${formatPercent(window.percent)}`;
    case 'reset':
        return `${agent}: ${window.label} limit reset`;
    }
}

function alertBody(kind: AlertKind, window: LimitWindow, now: number): string {
    if (kind === 'reset')
        return `Usage is back to ${formatPercent(window.percent)}.`;
    const parts = [formatPace(kind === 'critical' ? paceOf(window, now) : undefined), formatReset(window.resetsAt, now)]
        .filter(Boolean);
    if (parts.length === 0)
        return '';
    const text = parts.join(', ');
    return `${text[0].toUpperCase()}${text.slice(1)}.`;
}
