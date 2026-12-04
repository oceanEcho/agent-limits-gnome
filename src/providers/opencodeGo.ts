import { formatCents } from '../core/format.js';
import type { Provider } from '../core/provider.js';
import { ProviderError, type AgentLimits, type LimitWindow } from '../core/types.js';

const ROUTE = '/api/experimental/usage/limits';

interface GoWindow {
    percent: number;
    limited: boolean;
    resetsAt: number;
}

interface Budget {
    id?: string;
    limit: number;
    spent: number;
    per?: string;
    resetsAt?: number;
}

interface UsageLimits {
    data: {
        workspace?: { name?: string; usageURL?: string };
        go?: { rolling?: GoWindow; weekly?: GoWindow; monthly?: GoWindow } | null;
        budgets?: Budget[];
    } | null;
}

const GO_WINDOWS: [keyof NonNullable<NonNullable<UsageLimits['data']>['go']>, string][] = [
    ['rolling', '5 часов'],
    ['weekly', 'Неделя'],
    ['monthly', 'Месяц'],
];

export function parseUsageLimits(json: UsageLimits, now: number): AgentLimits {
    const data = json.data;
    if (!data)
        throw new ProviderError('unauthorized', 'Нет входа в OpenCode Console, выполните opencode auth login');
    const windows: LimitWindow[] = [];
    for (const [key, label] of GO_WINDOWS) {
        const w = data.go?.[key];
        if (w)
            windows.push({ id: key, label, percent: w.percent, resetsAt: w.resetsAt, limited: w.limited });
    }
    (data.budgets ?? []).forEach((b, i) => {
        if (b.limit > 0) {
            const percent = (b.spent / b.limit) * 100;
            windows.push({
                id: `budget-${b.id ?? i}`,
                label: `Бюджет${b.per ? ` (${b.per})` : ''}`,
                percent,
                resetsAt: b.resetsAt,
                limited: percent >= 100,
            });
        }
    });
    if (windows.length === 0)
        throw new ProviderError('unauthorized', 'В рабочем пространстве нет подписки OpenCode Go');
    const notes = (data.budgets ?? []).map(b => `Бюджет: ${formatCents(b.spent * 100)} из ${formatCents(b.limit * 100)}`);
    return {
        agent: 'opencode-go',
        plan: data.go ? 'Go' : undefined,
        windows,
        notes: data.workspace?.name ? [`Workspace: ${data.workspace.name}`, ...notes] : notes,
        usageUrl: data.workspace?.usageURL,
        updatedAt: now,
    };
}

export const opencodeGoProvider: Provider = {
    id: 'opencode-go',
    title: 'OpenCode Go',
    short: 'Go',
    async fetch(ctx) {
        const bin = ctx.findProgram('opencode', [
            `${ctx.home}/.opencode/bin/opencode`,
            `${ctx.home}/.local/bin/opencode`,
        ]);
        if (!bin)
            throw new ProviderError('not-installed', 'OpenCode не установлен');
        const result = await ctx.run([bin, 'api', 'GET', ROUTE]);
        if (result.status !== 0) {
            const reason = (result.stderr || result.stdout).trim().split('\n')[0] || `код ${result.status}`;
            throw new ProviderError('error', `opencode api: ${reason}`);
        }
        return parseUsageLimits(JSON.parse(result.stdout), ctx.now());
    },
};
