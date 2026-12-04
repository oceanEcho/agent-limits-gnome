import { formatCents } from '../core/format.js';
import type { ProviderContext } from '../core/io.js';
import type { Provider } from '../core/provider.js';
import { ProviderError, type AgentLimits, type LimitWindow } from '../core/types.js';

const API = 'https://api2.cursor.sh/aiserver.v1.DashboardService';
const DASHBOARD_URL = 'https://cursor.com/dashboard?tab=usage';

interface PeriodUsage {
    billingCycleStart?: string;
    billingCycleEnd?: string;
    planUsage?: {
        autoPercentUsed?: number;
        apiPercentUsed?: number;
    };
    spendLimitUsage?: {
        pooledLimit?: string;
        pooledUsed?: number;
        individualLimit?: string;
        individualUsed?: number;
        limitType?: string;
    };
}

interface PlanInfo {
    planInfo?: { planName?: string };
}

export function parseCursorUsage(usage: PeriodUsage, plan: PlanInfo | null, now: number): AgentLimits {
    const resetsAt = usage.billingCycleEnd ? Number(usage.billingCycleEnd) : undefined;
    const startsAt = usage.billingCycleStart ? Number(usage.billingCycleStart) : undefined;
    const durationMs = resetsAt !== undefined && startsAt !== undefined ? resetsAt - startsAt : undefined;
    const windows: LimitWindow[] = [];
    const add = (id: string, label: string, percent: number | undefined) => {
        if (percent !== undefined)
            windows.push({ id, label, percent, resetsAt, durationMs, limited: percent >= 100 });
    };
    add('auto', 'Cursor models', usage.planUsage?.autoPercentUsed);
    add('api', 'Other models', usage.planUsage?.apiPercentUsed);

    const notes: string[] = [];
    const spend = usage.spendLimitUsage;
    if (spend?.pooledLimit && spend.pooledUsed !== undefined)
        notes.push(`Team limit: ${formatCents(spend.pooledUsed)} of ${formatCents(Number(spend.pooledLimit))}`);
    if (spend?.individualLimit && spend.individualUsed !== undefined)
        notes.push(`Personal limit: ${formatCents(spend.individualUsed)} of ${formatCents(Number(spend.individualLimit))}`);

    return {
        agent: 'cursor',
        plan: plan?.planInfo?.planName,
        windows,
        separatePools: true,
        notes,
        usageUrl: DASHBOARD_URL,
        updatedAt: now,
    };
}

const RETRY_DELAY_MS = 1000;

function isRetryable(status: number): boolean {
    return status === 401 || status === 403 || status === 429 || status >= 500;
}

/** Connect protocol error code from a JSON error body, if the body is one. */
export function connectErrorCode(text: string): string | undefined {
    try {
        const code = (JSON.parse(text) as { code?: unknown }).code;
        return typeof code === 'string' ? code : undefined;
    } catch {
        return undefined;
    }
}

async function call<T>(ctx: ProviderContext, token: string, method: string): Promise<T> {
    const request = {
        method: 'POST' as const,
        url: `${API}/${method}`,
        headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            'Connect-Protocol-Version': '1',
        },
        body: '{}',
    };
    let response = await ctx.http(request);
    if (isRetryable(response.status)) {
        await ctx.sleep(RETRY_DELAY_MS);
        response = await ctx.http(request);
    }
    if (response.status === 200)
        return JSON.parse(response.text) as T;

    const code = connectErrorCode(response.text);
    if (code === 'unauthenticated')
        throw new ProviderError('unauthorized', 'Cursor session expired, run agent login');
    throw new ProviderError('error', `Cursor API: HTTP ${response.status}${code ? ` (${code})` : ''}`);
}

export const cursorProvider: Provider = {
    id: 'cursor',
    title: 'Cursor',
    short: 'Cu',
    async fetch(ctx) {
        const authText = await ctx.readText(`${ctx.home}/.config/cursor/auth.json`);
        if (!authText) {
            const installed = ctx.findProgram('cursor-agent', [`${ctx.home}/.local/bin/cursor-agent`])
                ?? ctx.findProgram('cursor', [`${ctx.home}/.local/bin/cursor`]);
            throw installed
                ? new ProviderError('unauthorized', 'No ~/.config/cursor/auth.json, run agent login')
                : new ProviderError('not-installed', 'Cursor is not installed');
        }
        const token = (JSON.parse(authText) as { accessToken?: string }).accessToken;
        if (!token)
            throw new ProviderError('unauthorized', 'No accessToken in auth.json, run agent login');
        const [usage, plan] = await Promise.all([
            call<PeriodUsage>(ctx, token, 'GetCurrentPeriodUsage'),
            call<PlanInfo>(ctx, token, 'GetPlanInfo').catch(() => null),
        ]);
        return parseCursorUsage(usage, plan, ctx.now());
    },
};
