import { describe, expect, it } from 'vitest';

import { ProviderError } from '../src/core/types.js';
import { codexProvider } from '../src/providers/codex.js';
import { cursorProvider } from '../src/providers/cursor.js';
import { opencodeGoProvider } from '../src/providers/opencodeGo.js';
import { HOME, fakeContext, fixture } from './fakeContext.js';

const codexAuth = JSON.stringify({ tokens: { access_token: 'cx-token', account_id: 'acc' } });
const sessionPath = `${HOME}/.codex/sessions/2026/12/04/rollout-2026-12-04T09-31-44-abc.jsonl`;

describe('codex', () => {
    it('reads limits from the usage API', async () => {
        const { ctx, requests } = fakeContext({
            programs: ['codex'],
            files: { [`${HOME}/.codex/auth.json`]: codexAuth },
            http: () => ({ status: 200, text: fixture('codex-usage.json') }),
        });
        const result = await codexProvider.fetch(ctx);
        expect(requests[0].headers).toMatchObject({ Authorization: 'Bearer cx-token', 'ChatGPT-Account-Id': 'acc' });
        expect(result.plan).toBe('prolite');
        expect(result.windows).toEqual([
            { id: 'main-0', label: 'Week', percent: 87, resetsAt: 1796889558000, durationMs: 604800000, limited: false },
        ]);
    });

    it('falls back to the newest session log when the API fails', async () => {
        const { ctx } = fakeContext({
            programs: ['codex'],
            files: {
                [`${HOME}/.codex/auth.json`]: codexAuth,
                [`${HOME}/.codex/sessions/2026/11/30/rollout-old.jsonl`]: '',
                [sessionPath]: fixture('codex-session.jsonl'),
            },
            http: () => ({ status: 401, text: '' }),
        });
        const result = await codexProvider.fetch(ctx);
        expect(result.updatedAt).toBe(Date.parse('2026-12-04T11:04:57.621Z'));
        expect(result.windows.map(w => [w.label, w.percent, w.limited])).toEqual([
            ['Week', 87, false],
            ['5 hours', 100, true],
        ]);
        expect(result.notes.at(-1)).toContain('expired');
    });

    it('reports a missing installation', async () => {
        const { ctx } = fakeContext();
        await expect(codexProvider.fetch(ctx)).rejects.toMatchObject({ kind: 'not-installed' });
    });
});

describe('cursor', () => {
    const files = { [`${HOME}/.config/cursor/auth.json`]: JSON.stringify({ accessToken: 'cu-token' }) };

    it('reads current period usage and plan', async () => {
        const { ctx, requests } = fakeContext({
            files,
            http: r => ({ status: 200, text: fixture(r.url.endsWith('GetPlanInfo') ? 'cursor-plan.json' : 'cursor-usage.json') }),
        });
        const result = await cursorProvider.fetch(ctx);
        expect(requests.every(r => r.headers?.Authorization === 'Bearer cu-token')).toBe(true);
        expect(result.plan).toBe('Team');
        expect(result.separatePools).toBe(true);
        expect(result.windows.map(w => [w.label, Math.round(w.percent), w.resetsAt])).toEqual([
            ['Cursor models', 6, 1798952924000],
            ['Other models', 1, 1798952924000],
        ]);
        expect(result.notes).toEqual(['Team limit: $52.58 of $1300.00']);
    });

    it('retries a transient rejection once', async () => {
        let usageCalls = 0;
        const { ctx } = fakeContext({
            files,
            http: r => {
                if (r.url.endsWith('GetPlanInfo'))
                    return { status: 200, text: fixture('cursor-plan.json') };
                usageCalls += 1;
                return usageCalls === 1
                    ? { status: 403, text: '<html>Forbidden</html>' }
                    : { status: 200, text: fixture('cursor-usage.json') };
            },
        });
        const result = await cursorProvider.fetch(ctx);
        expect(usageCalls).toBe(2);
        expect(result.windows).toHaveLength(2);
    });

    it('reports an expired session only for Connect unauthenticated errors', async () => {
        const expired = fakeContext({
            files,
            http: () => ({ status: 401, text: '{"code":"unauthenticated","message":"Not logged in"}' }),
        });
        await expect(cursorProvider.fetch(expired.ctx)).rejects.toMatchObject({ kind: 'unauthorized' });
        expect(expired.requests.filter(r => r.url.endsWith('GetCurrentPeriodUsage'))).toHaveLength(2);
    });

    it('treats other rejections as transient errors', async () => {
        const { ctx } = fakeContext({ files, http: () => ({ status: 403, text: '<html>Forbidden</html>' }) });
        await expect(cursorProvider.fetch(ctx)).rejects.toMatchObject({ kind: 'error', message: 'Cursor API: HTTP 403' });
        const denied = fakeContext({ files, http: () => ({ status: 403, text: '{"code":"permission_denied"}' }) });
        await expect(cursorProvider.fetch(denied.ctx)).rejects.toMatchObject({
            kind: 'error',
            message: 'Cursor API: HTTP 403 (permission_denied)',
        });
    });

    it('distinguishes not installed from logged out', async () => {
        await expect(cursorProvider.fetch(fakeContext().ctx)).rejects.toMatchObject({ kind: 'not-installed' });
        await expect(cursorProvider.fetch(fakeContext({ programs: ['cursor-agent'] }).ctx))
            .rejects.toMatchObject({ kind: 'unauthorized' });
    });
});

describe('opencode go', () => {
    it('reads Go windows from the local server', async () => {
        let argv: string[] = [];
        const { ctx } = fakeContext({
            programs: ['opencode'],
            run: a => {
                argv = a;
                return { status: 0, stdout: fixture('opencode-limits.json'), stderr: '' };
            },
        });
        const result = await opencodeGoProvider.fetch(ctx);
        expect(argv).toEqual(['/usr/bin/opencode', 'api', 'GET', '/api/experimental/usage/limits']);
        expect(result.windows.map(w => [w.label, w.percent, w.limited])).toEqual([
            ['5 hours', 0, false],
            ['Week', 100, true],
            ['Month', 70, false],
        ]);
        expect(result.usageUrl).toContain('opencode.ai/console');
    });

    it('treats missing console login as unauthorized', async () => {
        const { ctx } = fakeContext({
            programs: ['opencode'],
            run: () => ({ status: 0, stdout: '{"location":{},"data":null}', stderr: '' }),
        });
        await expect(opencodeGoProvider.fetch(ctx)).rejects.toMatchObject({ kind: 'unauthorized' });
    });

    it('surfaces CLI failures', async () => {
        const { ctx } = fakeContext({
            programs: ['opencode'],
            run: () => ({ status: 1, stdout: '', stderr: 'service not running\nmore' }),
        });
        const error = await opencodeGoProvider.fetch(ctx).catch(e => e);
        expect(error).toBeInstanceOf(ProviderError);
        expect(error.message).toBe('opencode api: service not running');
    });

    it('reports a timeout or a signal instead of an exit code', async () => {
        const timedOut = fakeContext({
            programs: ['opencode'],
            run: () => { throw new Error('timed out after 15 s'); },
        });
        await expect(opencodeGoProvider.fetch(timedOut.ctx)).rejects.toEqual(
            new ProviderError('error', 'opencode api: timed out after 15 s'));
        const killed = fakeContext({
            programs: ['opencode'],
            run: () => { throw new Error('killed by signal 11'); },
        });
        await expect(opencodeGoProvider.fetch(killed.ctx)).rejects.toEqual(
            new ProviderError('error', 'opencode api: killed by signal 11'));
    });
});
