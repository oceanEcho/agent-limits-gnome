import { describe, expect, it } from 'vitest';

import { commandProvider, configPath, loadProviders, parseCommandOutput, parseConfig } from '../src/core/config.js';
import type { Provider } from '../src/core/provider.js';
import { ProviderError } from '../src/core/types.js';
import { fakeContext, HOME, NOW } from './fakeContext.js';

const builtin: Provider = { id: 'codex', title: 'Codex', short: 'Cx', fetch: async () => { throw new Error('builtin'); } };
const claude = { id: 'claude-code', title: 'Claude Code', short: 'Cl', command: ['~/bin/claude-limits', '--json'] };

describe('parseConfig', () => {
    it('reads agents and fills overrides from the built-in', () => {
        const config = parseConfig(JSON.stringify({ agents: [claude, { id: 'codex', command: ['codex-limits'] }] }), [builtin]);
        expect(config.errors).toEqual([]);
        expect(config.agents).toEqual([
            { ...claude, usageUrl: undefined },
            { id: 'codex', title: 'Codex', short: 'Cx', command: ['codex-limits'], usageUrl: undefined },
        ]);
    });

    it('skips invalid entries and explains why', () => {
        const config = parseConfig(JSON.stringify({ agents: [
            { id: 'Bad Id', command: ['x'] },
            { id: 'gemini', title: 'Gemini', short: 'Gm', command: [] },
            { id: 'copilot', command: ['x'] },
            claude,
            claude,
        ] }));
        expect(config.agents.map(a => a.id)).toEqual(['claude-code']);
        expect(config.errors).toEqual([
            'agents[0].id must be lowercase letters, digits and dashes',
            'agents[1] (gemini).command must be a non-empty array of strings',
            'agents[2] (copilot) needs "title" and "short"',
            'agents[4]: duplicate id "claude-code"',
        ]);
    });

    it('reports broken JSON', () => {
        expect(parseConfig('{').errors[0]).toMatch(/^agents.json is not valid JSON/);
        expect(parseConfig('[]').errors).toEqual(['agents.json must be an object with an "agents" array']);
    });

    it('keeps only https usage URLs and still accepts the agent', () => {
        const config = parseConfig(JSON.stringify({ agents: [
            { ...claude, usageUrl: ' HTTPS://Claude.ai/settings/usage ' },
            { id: 'gemini', title: 'Gemini', short: 'Gm', command: ['g'], usageUrl: 'file:///etc/passwd' },
            { id: 'copilot', title: 'Copilot', short: 'Cp', command: ['c'], usageUrl: 'javascript:alert(1)' },
            { id: 'http-agent', title: 'Http', short: 'Ht', command: ['h'], usageUrl: 'http://example.com/usage' },
        ] }));
        expect(config.errors).toEqual([
            'agents[1] (gemini).usageUrl must be an https URL',
            'agents[2] (copilot).usageUrl must be an https URL',
            'agents[3] (http-agent).usageUrl must be an https URL',
        ]);
        expect(config.agents.map(agent => [agent.id, agent.usageUrl])).toEqual([
            ['claude-code', 'https://claude.ai/settings/usage'],
            ['gemini', undefined],
            ['copilot', undefined],
            ['http-agent', undefined],
        ]);
    });
});

describe('loadProviders', () => {
    it('uses only built-ins without a config file', async () => {
        const { ctx } = fakeContext();
        expect((await loadProviders(ctx, [builtin])).providers).toEqual([builtin]);
    });

    it('replaces built-ins in place and appends new agents', async () => {
        const file = configPath(HOME, null);
        expect(file).toBe('/home/user/.config/agent-limits/agents.json');
        const { ctx } = fakeContext({ files: { [file]: JSON.stringify({ agents: [claude, { id: 'codex', command: ['x'] }] }) } });
        const { providers } = await loadProviders(ctx, [builtin]);
        expect(providers.map(p => [p.id, p === builtin])).toEqual([['codex', false], ['claude-code', false]]);
    });
});

describe('commandProvider', () => {
    it('runs the command with ~ expanded and parses its output', async () => {
        const calls: string[][] = [];
        const { ctx } = fakeContext({
            run: argv => {
                calls.push(argv);
                return { status: 0, stderr: '', stdout: JSON.stringify({ windows: [{ percent: 42, durationSeconds: 18000, resetsAt: '2026-12-04T15:00:00Z' }] }) };
            },
        });
        const data = await commandProvider(claude).fetch(ctx);
        expect(calls).toEqual([['/home/user/bin/claude-limits', '--json']]);
        expect(data.windows).toEqual([{
            id: '0', label: '5 hours', percent: 42, limited: false,
            resetsAt: Date.parse('2026-12-04T15:00:00Z'), durationMs: 18_000_000,
        }]);
    });

    it('reports failures with the last stderr line', async () => {
        const { ctx } = fakeContext({ run: () => ({ status: 1, stdout: '', stderr: 'starting\ncurl: (6) Could not resolve host\n' }) });
        await expect(commandProvider(claude).fetch(ctx))
            .rejects.toEqual(new ProviderError('error', '/home/user/bin/claude-limits: exit code 1: curl: (6) Could not resolve host'));
    });

    it('reports a missing program', async () => {
        const { ctx } = fakeContext({ run: () => { throw new Error('No such file or directory'); } });
        await expect(commandProvider(claude).fetch(ctx)).rejects.toMatchObject({ kind: 'error', message: expect.stringContaining('Cannot run') });
    });
});

describe('parseCommandOutput', () => {
    const agent = { id: 'claude-code', usageUrl: 'https://example.com/usage' };

    it('maps every field', () => {
        const data = parseCommandOutput({
            plan: 'Max',
            separatePools: true,
            notes: ['Extra usage: $3.10', 7],
            updatedAt: 1796000000,
            windows: [{ id: 'week', label: 'Week', percent: 100, resetsAt: 1796500000000, durationSeconds: 604800 }],
        }, agent, NOW);
        expect(data).toEqual({
            agent: 'claude-code', plan: 'Max', separatePools: true, notes: ['Extra usage: $3.10'],
            usageUrl: 'https://example.com/usage', updatedAt: 1796000000000,
            windows: [{ id: 'week', label: 'Week', percent: 100, limited: true, resetsAt: 1796500000000, durationMs: 604_800_000 }],
        });
    });

    it('passes reported errors through', () => {
        expect(() => parseCommandOutput({ error: { kind: 'unauthorized', message: 'Run claude login' } }, agent, NOW))
            .toThrow(new ProviderError('unauthorized', 'Run claude login'));
        expect(() => parseCommandOutput({ error: { kind: 'weird' } }, agent, NOW))
            .toThrow(new ProviderError('error', 'Unknown error'));
    });

    it('rejects malformed windows', () => {
        expect(() => parseCommandOutput({}, agent, NOW)).toThrow('"windows"');
        expect(() => parseCommandOutput({ windows: [{ percent: '5' }] }, agent, NOW)).toThrow('windows[0].percent');
    });
});
