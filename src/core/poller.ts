import type { ProviderContext } from './io.js';
import type { Provider } from './provider.js';
import { ProviderError, type AgentId, type AgentState } from './types.js';

const PROVIDER_TIMEOUT_MS = 20_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ProviderError('error', 'Request timed out')), ms);
    });
    return Promise.race([promise, timeout]).finally(() => {
        if (timer !== undefined)
            clearTimeout(timer);
    });
}

/** Polls providers and keeps the last good result of each one. */
export class Poller {
    private states = new Map<AgentId, AgentState>();

    constructor(private providers: Provider[], private timeoutMs = PROVIDER_TIMEOUT_MS) {}

    async poll(ctx: ProviderContext, enabled: ReadonlySet<AgentId>): Promise<AgentState[]> {
        const active = this.providers.filter(p => enabled.has(p.id));
        await Promise.all(active.map(p => this.pollOne(ctx, p)));
        return active.map(p => this.states.get(p.id)!);
    }

    private async pollOne(ctx: ProviderContext, provider: Provider): Promise<void> {
        const previous = this.states.get(provider.id);
        const base = { agent: provider.id, title: provider.title, short: provider.short };
        try {
            const data = await withTimeout(provider.fetch(ctx), this.timeoutMs);
            this.states.set(provider.id, { ...base, data, stale: false });
        } catch (e) {
            const failure = e instanceof ProviderError
                ? { kind: e.kind, message: e.message }
                : { kind: 'error' as const, message: e instanceof Error ? e.message : String(e) };
            const keep = failure.kind === 'error' ? previous?.data : undefined;
            this.states.set(provider.id, { ...base, data: keep, failure, stale: keep !== undefined });
        }
    }
}
