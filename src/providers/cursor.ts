import { formatCents } from '../core/format.js';
import type { ProviderContext } from '../core/io.js';
import type { Provider } from '../core/provider.js';
import { ProviderError, type AgentLimits, type LimitWindow } from '../core/types.js';

const API = 'https://api2.cursor.sh/aiserver.v1.DashboardService';
const DASHBOARD_URL = 'https://cursor.com/dashboard?tab=usage';

interface PeriodUsage {
    billingCycleEnd?: string;
    planUsage?: {
        totalPercentUsed?: number;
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
    const windows: LimitWindow[] = [];
    const add = (id: string, label: string, percent: number | undefined) => {
        if (percent !== undefined)
            windows.push({ id, label, percent, resetsAt, limited: percent >= 100 });
    };
    add('total', 'Всего за период', usage.planUsage?.totalPercentUsed);
    add('auto', 'Auto / Composer', usage.planUsage?.autoPercentUsed);
    add('api', 'API-модели', usage.planUsage?.apiPercentUsed);

    const notes: string[] = [];
    const spend = usage.spendLimitUsage;
    if (spend?.pooledLimit && spend.pooledUsed !== undefined)
        notes.push(`Лимит команды: ${formatCents(spend.pooledUsed)} из ${formatCents(Number(spend.pooledLimit))}`);
    if (spend?.individualLimit && spend.individualUsed !== undefined)
        notes.push(`Личный лимит: ${formatCents(spend.individualUsed)} из ${formatCents(Number(spend.individualLimit))}`);

    return {
        agent: 'cursor',
        plan: plan?.planInfo?.planName,
        windows,
        notes,
        usageUrl: DASHBOARD_URL,
        updatedAt: now,
    };
}

async function call<T>(ctx: ProviderContext, token: string, method: string): Promise<T> {
    const response = await ctx.http({
        method: 'POST',
        url: `${API}/${method}`,
        headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            'Connect-Protocol-Version': '1',
        },
        body: '{}',
    });
    if (response.status === 401 || response.status === 403)
        throw new ProviderError('unauthorized', 'Сессия Cursor истекла, выполните agent login');
    if (response.status !== 200)
        throw new ProviderError('error', `Cursor API: HTTP ${response.status}`);
    return JSON.parse(response.text) as T;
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
                ? new ProviderError('unauthorized', 'Нет ~/.config/cursor/auth.json, выполните agent login')
                : new ProviderError('not-installed', 'Cursor не установлен');
        }
        const token = (JSON.parse(authText) as { accessToken?: string }).accessToken;
        if (!token)
            throw new ProviderError('unauthorized', 'В auth.json нет accessToken, выполните agent login');
        const [usage, plan] = await Promise.all([
            call<PeriodUsage>(ctx, token, 'GetCurrentPeriodUsage'),
            call<PlanInfo>(ctx, token, 'GetPlanInfo').catch(() => null),
        ]);
        return parseCursorUsage(usage, plan, ctx.now());
    },
};
