import { formatCents, windowLabel } from '../core/format.js';
import type { ProviderContext } from '../core/io.js';
import type { Provider } from '../core/provider.js';
import { ProviderError, type AgentLimits, type LimitWindow } from '../core/types.js';

const USAGE_URL = 'https://chatgpt.com/backend-api/wham/usage';
const DASHBOARD_URL = 'https://chatgpt.com/codex/settings/usage';
const MAX_SESSION_FILES = 10;

interface ApiWindow {
    used_percent: number;
    limit_window_seconds: number;
    reset_at?: number | null;
}

interface ApiRateLimit {
    primary_window?: ApiWindow | null;
    secondary_window?: ApiWindow | null;
}

interface ApiUsage {
    plan_type?: string;
    rate_limit?: ApiRateLimit | null;
    code_review_rate_limit?: ApiRateLimit | null;
    credits?: { has_credits?: boolean; unlimited?: boolean; balance?: string } | null;
}

interface LogWindow {
    used_percent: number;
    window_minutes: number;
    resets_at?: number | null;
}

interface LogRateLimits {
    primary?: LogWindow | null;
    secondary?: LogWindow | null;
    plan_type?: string | null;
    rate_limit_reached_type?: string | null;
}

function apiWindows(limit: ApiRateLimit | null | undefined, prefix: string, labelPrefix = ''): LimitWindow[] {
    if (!limit)
        return [];
    return [limit.primary_window, limit.secondary_window]
        .filter((w): w is ApiWindow => !!w)
        .map((w, i) => ({
            id: `${prefix}-${i}`,
            label: labelPrefix + windowLabel(w.limit_window_seconds),
            percent: w.used_percent,
            resetsAt: w.reset_at ? w.reset_at * 1000 : undefined,
            durationMs: w.limit_window_seconds * 1000,
            limited: w.used_percent >= 100,
        }));
}

export function parseUsageResponse(json: ApiUsage, now: number): AgentLimits {
    const windows = [
        ...apiWindows(json.rate_limit, 'main'),
        ...apiWindows(json.code_review_rate_limit, 'review', 'Code review, '),
    ];
    const notes: string[] = [];
    const credits = json.credits;
    if (credits?.unlimited)
        notes.push('Credits: unlimited');
    else if (credits?.has_credits && credits.balance)
        notes.push(`Credits: ${formatCents(Math.round(Number(credits.balance) * 100))}`);
    return { agent: 'codex', plan: json.plan_type, windows, notes, usageUrl: DASHBOARD_URL, updatedAt: now };
}

function logWindow(w: LogWindow, id: string, now: number): LimitWindow {
    const resetsAt = w.resets_at ? w.resets_at * 1000 : undefined;
    const expired = resetsAt !== undefined && resetsAt <= now;
    return {
        id,
        label: windowLabel(w.window_minutes * 60),
        percent: expired ? 0 : w.used_percent,
        resetsAt,
        durationMs: w.window_minutes * 60_000,
        limited: !expired && w.used_percent >= 100,
    };
}

/** Finds the newest `rate_limits` snapshot in session rollout lines. */
export function parseSessionLog(text: string, now: number): AgentLimits | null {
    const lines = text.split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
        const line = lines[i];
        if (!line.includes('"rate_limits"'))
            continue;
        let event: { timestamp?: string; payload?: { rate_limits?: LogRateLimits | null } };
        try {
            event = JSON.parse(line);
        } catch {
            continue;
        }
        const limits = event.payload?.rate_limits;
        if (!limits?.primary)
            continue;
        const windows = [limits.primary, limits.secondary]
            .filter((w): w is LogWindow => !!w)
            .map((w, idx) => logWindow(w, `main-${idx}`, now));
        const updatedAt = event.timestamp ? Date.parse(event.timestamp) : now;
        return {
            agent: 'codex',
            plan: limits.plan_type ?? undefined,
            windows,
            notes: ['From Codex session logs'],
            usageUrl: DASHBOARD_URL,
            updatedAt: Number.isNaN(updatedAt) ? now : updatedAt,
        };
    }
    return null;
}

const byNameDesc = (a: string, b: string) => b.localeCompare(a);

/** Newest rollout files first, walking sessions/YYYY/MM/DD. */
async function recentSessionFiles(ctx: ProviderContext, root: string): Promise<string[]> {
    const result: string[] = [];
    const walk = async (dir: string, depth: number): Promise<void> => {
        const entries = (await ctx.listDir(dir))?.sort(byNameDesc) ?? [];
        for (const name of entries) {
            if (result.length >= MAX_SESSION_FILES)
                return;
            const path = `${dir}/${name}`;
            if (depth < 3 && /^\d+$/.test(name))
                await walk(path, depth + 1);
            else if (depth === 3 && name.endsWith('.jsonl'))
                result.push(path);
        }
    };
    await walk(root, 0);
    return result;
}

async function fromSessions(ctx: ProviderContext, codexHome: string): Promise<AgentLimits | null> {
    for (const file of await recentSessionFiles(ctx, `${codexHome}/sessions`)) {
        const text = await ctx.readText(file);
        const parsed = text ? parseSessionLog(text, ctx.now()) : null;
        if (parsed)
            return parsed;
    }
    return null;
}

async function fromApi(ctx: ProviderContext, codexHome: string): Promise<AgentLimits> {
    const authText = await ctx.readText(`${codexHome}/auth.json`);
    if (!authText)
        throw new ProviderError('unauthorized', 'No ~/.codex/auth.json, run codex login');
    const tokens = JSON.parse(authText).tokens as { access_token?: string; account_id?: string } | undefined;
    if (!tokens?.access_token)
        throw new ProviderError('unauthorized', 'Codex is not signed in with ChatGPT');
    const headers: Record<string, string> = {
        Authorization: `Bearer ${tokens.access_token}`,
        'User-Agent': 'codex_cli_rs',
    };
    if (tokens.account_id)
        headers['ChatGPT-Account-Id'] = tokens.account_id;
    const response = await ctx.http({ method: 'GET', url: USAGE_URL, headers });
    if (response.status === 401 || response.status === 403)
        throw new ProviderError('unauthorized', 'Codex token expired, run codex');
    if (response.status !== 200)
        throw new ProviderError('error', `ChatGPT API: HTTP ${response.status}`);
    return parseUsageResponse(JSON.parse(response.text), ctx.now());
}

export const codexProvider: Provider = {
    id: 'codex',
    title: 'Codex',
    short: 'Cx',
    async fetch(ctx) {
        const codexHome = ctx.env('CODEX_HOME') ?? `${ctx.home}/.codex`;
        if (!ctx.findProgram('codex', [`${ctx.home}/.local/bin/codex`]) && (await ctx.listDir(codexHome)) === null)
            throw new ProviderError('not-installed', 'Codex is not installed');
        try {
            return await fromApi(ctx, codexHome);
        } catch (apiError) {
            const fallback = await fromSessions(ctx, codexHome);
            if (fallback) {
                const reason = apiError instanceof Error ? apiError.message : String(apiError);
                fallback.notes.push(`API unavailable: ${reason}`);
                return fallback;
            }
            throw apiError;
        }
    },
};
