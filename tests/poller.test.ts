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
    it('keeps the last good data as stale on transient errors', async () => {
        const provider = scripted(data, new ProviderError('error', 'boom'));
        const poller = new Poller();
        await poller.poll(ctx, [provider]);
        const [state] = await poller.poll(ctx, [provider]);
        expect(state.data).toBe(data);
        expect(state.stale).toBe(true);
        expect(state.failure).toEqual({ kind: 'error', message: 'boom' });
    });

    it('drops data when the agent becomes unauthorized', async () => {
        const provider = scripted(data, new ProviderError('unauthorized', 'login'));
        const poller = new Poller();
        await poller.poll(ctx, [provider]);
        const [state] = await poller.poll(ctx, [provider]);
        expect(state.data).toBeUndefined();
        expect(state.stale).toBe(false);
    });

    it('times out hanging providers', async () => {
        const hanging: Provider = { id: 'codex', title: 'Codex', short: 'Cx', fetch: () => new Promise(() => {}) };
        const [state] = await new Poller(10).poll(ctx, [hanging]);
        expect(state.failure?.kind).toBe('error');
    });
});
