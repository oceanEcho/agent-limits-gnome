import type { AgentLimits, AgentState, LimitWindow } from './types.js';

export type Level = 'ok' | 'warn' | 'crit' | 'unknown';

export interface Thresholds {
    warn: number;
    crit: number;
}

/** The window that constrains the agent the most; exhausted windows win. */
export function worstWindow(data: AgentLimits): LimitWindow | undefined {
    let worst: LimitWindow | undefined;
    for (const w of data.windows) {
        if (!worst || rank(w) > rank(worst))
            worst = w;
    }
    return worst;
}

function rank(w: LimitWindow): number {
    return (w.limited ? 1000 : 0) + w.percent;
}

export function levelOf(window: LimitWindow | undefined, t: Thresholds): Level {
    if (!window)
        return 'unknown';
    if (window.limited || window.percent >= t.crit)
        return 'crit';
    if (window.percent >= t.warn)
        return 'warn';
    return 'ok';
}

export interface PanelPart {
    text: string;
    level: Level;
}

export interface PanelSegment {
    short: string;
    parts: PanelPart[];
    stale: boolean;
}

export function panelSegment(state: AgentState, t: Thresholds): PanelSegment {
    const data = state.data;
    const shown = !data ? [] : data.separatePools ? data.windows : [worstWindow(data)].filter(w => w !== undefined);
    const parts = shown.length
        ? shown.map(w => ({ text: formatPercent(w.percent), level: levelOf(w, t) }))
        : [{ text: state.failure ? '!' : '…', level: 'unknown' as const }];
    return { short: state.short, parts, stale: state.stale };
}

export function formatPercent(percent: number): string {
    return `${Math.round(percent)}%`;
}

export function formatDuration(ms: number): string {
    const minutes = Math.max(0, Math.round(ms / 60_000));
    if (minutes < 60)
        return `${minutes} min`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24)
        return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
    const days = Math.floor(hours / 24);
    return hours % 24 ? `${days} d ${hours % 24} h` : `${days} d`;
}

export function formatReset(resetsAt: number | undefined, now: number): string {
    if (resetsAt === undefined)
        return '';
    if (resetsAt <= now)
        return 'reset';
    return `resets in ${formatDuration(resetsAt - now)}`;
}

/** Label for a rolling window of the given length. */
export function windowLabel(seconds: number): string {
    if (seconds === 5 * 3600)
        return '5 hours';
    if (seconds === 7 * 86400)
        return 'Week';
    if (seconds >= 28 * 86400 && seconds <= 31 * 86400)
        return 'Month';
    return formatDuration(seconds * 1000);
}

export function formatCents(cents: number): string {
    return `$${(cents / 100).toFixed(2)}`;
}
