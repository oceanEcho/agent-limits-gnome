import { formatCents } from '../core/format.js';
import { monthBefore } from '../core/pace.js';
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

const HOUR_MS = 3_600_000;

type GoKey = keyof NonNullable<NonNullable<UsageLimits['data']>['go']>;

/** Monthly windows renew on the subscription day, so their length depends on the month. */
const GO_WINDOWS: [GoKey, string, (resetsAt: number) => number][] = [
    ['rolling', '5 hours', () => 5 * HOUR_MS],
    ['weekly', 'Week', () => 7 * 24 * HOUR_MS],
    ['monthly', 'Month', resetsAt => resetsAt - monthBefore(resetsAt)],
];

export function parseUsageLimits(json: UsageLimits, now: number): AgentLimits {
    const data = json.data;
    if (!data)
        throw new ProviderError('unauthorized', 'Not signed in to OpenCode Console, run opencode auth login');
    const windows: LimitWindow[] = [];
    for (const [key, label, duration] of GO_WINDOWS) {
        const w = data.go?.[key];
        if (w) {
            windows.push({
                id: key,
                label,
                percent: w.percent,
                resetsAt: w.resetsAt,
                durationMs: duration(w.resetsAt),
                limited: w.limited,
            });
        }
    }
    (data.budgets ?? []).forEach((b, i) => {
        if (b.limit > 0) {
            const percent = (b.spent / b.limit) * 100;
            windows.push({
                id: `budget-${b.id ?? i}`,
                label: `Budget${b.per ? ` (${b.per})` : ''}`,
                percent,
                resetsAt: b.resetsAt,
                limited: percent >= 100,
            });
        }
    });
    if (windows.length === 0)
        throw new ProviderError('unauthorized', 'The workspace has no OpenCode Go subscription');
    const notes = (data.budgets ?? []).map(b => `Budget: ${formatCents(b.spent * 100)} of ${formatCents(b.limit * 100)}`);
    return {
        agent: 'opencode-go',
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
            throw new ProviderError('not-installed', 'OpenCode is not installed');
        let result;
        try {
            result = await ctx.run([bin, 'api', 'GET', ROUTE]);
        } catch (e) {
            const message = e instanceof Error ? e.message : String(e);
            throw new ProviderError('error', `opencode api: ${message}`);
        }
        if (result.status !== 0) {
            const reason = (result.stderr || result.stdout).trim().split('\n')[0] || `exit code ${result.status}`;
            throw new ProviderError('error', `opencode api: ${reason}`);
        }
        return parseUsageLimits(JSON.parse(result.stdout), ctx.now());
    },
};
