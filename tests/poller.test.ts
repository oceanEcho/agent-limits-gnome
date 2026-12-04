import { describe, expect, it } from 'vitest';

import { Poller } from '../src/core/poller.js';
import type { Provider } from '../src/core/provider.js';
import { ProviderError, type AgentLimits } from '../src/core/types.js';
import { fakeContext } from './fakeContext.js';

const data: AgentLimits = { agent: 'codex', windows: [], notes: [], updatedAt: 1 };

function scripted(...steps: (AgentLimits | Error)[]): Provider {
    return {
        id: 'codex', title: 'Codex', short: 'Cx',
        async fetch() {
            const step = steps.shift()!;
            if (step instanceof Error)
                throw step;
            return step;
        },
    };
}

describe('Poller', () => {
    const { ctx } = fakeContext();
    const all = new Set(['codex'] as const);

    it('keeps the last good data as stale on transient errors', async () => {
        const poller = new Poller([scripted(data, new ProviderError('error', 'boom'))]);
        await poller.poll(ctx, all);
        const [state] = await poller.poll(ctx, all);
        expect(state.data).toBe(data);
        expect(state.stale).toBe(true);
        expect(state.failure).toEqual({ kind: 'error', message: 'boom' });
    });

    it('drops data when the agent becomes unauthorized', async () => {
        const poller = new Poller([scripted(data, new ProviderError('unauthorized', 'login'))]);
        await poller.poll(ctx, all);
        const [state] = await poller.poll(ctx, all);
        expect(state.data).toBeUndefined();
        expect(state.stale).toBe(false);
    });

    it('skips disabled providers', async () => {
        const poller = new Poller([scripted(data)]);
        expect(await poller.poll(ctx, new Set())).toEqual([]);
    });

    it('times out hanging providers', async () => {
        const hanging: Provider = { id: 'codex', title: 'Codex', short: 'Cx', fetch: () => new Promise(() => {}) };
        const [state] = await new Poller([hanging], 10).poll(ctx, all);
        expect(state.failure?.kind).toBe('error');
    });
});
