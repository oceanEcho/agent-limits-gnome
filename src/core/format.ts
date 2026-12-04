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

export interface PanelSegment {
    short: string;
    text: string;
    level: Level;
    stale: boolean;
}

export function panelSegment(state: AgentState, t: Thresholds): PanelSegment {
    const worst = state.data ? worstWindow(state.data) : undefined;
    return {
        short: state.short,
        text: worst ? formatPercent(worst.percent) : state.failure ? '!' : '…',
        level: levelOf(worst, t),
        stale: state.stale,
    };
}

export function formatPercent(percent: number): string {
    return `${Math.round(percent)}%`;
}

export function formatDuration(ms: number): string {
    const minutes = Math.max(0, Math.round(ms / 60_000));
    if (minutes < 60)
        return `${minutes} мин`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24)
        return minutes % 60 ? `${hours} ч ${minutes % 60} мин` : `${hours} ч`;
    const days = Math.floor(hours / 24);
    return hours % 24 ? `${days} д ${hours % 24} ч` : `${days} д`;
}

export function formatReset(resetsAt: number | undefined, now: number): string {
    if (resetsAt === undefined)
        return '';
    if (resetsAt <= now)
        return 'сброшен';
    return `сброс через ${formatDuration(resetsAt - now)}`;
}

/** Label for a rolling window of the given length. */
export function windowLabel(seconds: number): string {
    if (seconds === 5 * 3600)
        return '5 часов';
    if (seconds === 7 * 86400)
        return 'Неделя';
    if (seconds >= 28 * 86400 && seconds <= 31 * 86400)
        return 'Месяц';
    return formatDuration(seconds * 1000);
}

export function formatCents(cents: number): string {
    return `$${(cents / 100).toFixed(2)}`;
}
