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

/** A reset is noticed when the reset time moves at least this far forward. */
const RESET_SHIFT_MS = 60_000;

/**
 * Turns successive poll results into notifications: a window becoming critical, becoming
 * exhausted, or resetting after it was at least at the warning level. The first result for a
 * window only sets the baseline, so enabling the extension or logging in does not notify.
 */
export class AlertTracker {
    private seen = new Map<string, Seen>();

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
