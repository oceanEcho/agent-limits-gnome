import { windowLabel } from './format.js';
import type { ProviderContext } from './io.js';
import { httpsUrl } from './url.js';
import type { Provider } from './provider.js';
import { ProviderError, type AgentLimits, type FailureKind, type LimitWindow } from './types.js';

/** An agent from `agents.json` whose limits come from an external command. */
export interface CommandAgent {
    id: string;
    title: string;
    short: string;
    command: string[];
    usageUrl?: string;
}

export interface AgentsConfig {
    agents: CommandAgent[];
    /** Problems with the file; invalid entries are skipped. */
    errors: string[];
}

const FAILURE_KINDS: FailureKind[] = ['not-installed', 'unauthorized', 'error'];
const MAX_MESSAGE = 200;

/** `~/.config/agent-limits`: agents.json, style.css and agent scripts. */
export function configDir(home: string, xdgConfigHome: string | null): string {
    return `${xdgConfigHome || `${home}/.config`}/agent-limits`;
}

export function configPath(home: string, xdgConfigHome: string | null): string {
    return `${configDir(home, xdgConfigHome)}/agents.json`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmpty(value: unknown): value is string {
    return typeof value === 'string' && value.trim() !== '';
}

/** Parses `agents.json`; `builtins` supplies defaults for entries that override a built-in agent. */
export function parseConfig(text: string, builtins: readonly Provider[] = []): AgentsConfig {
    let json: unknown;
    try {
        json = JSON.parse(text);
    } catch (e) {
        return { agents: [], errors: [`agents.json is not valid JSON: ${e instanceof Error ? e.message : e}`] };
    }
    if (!isRecord(json) || !Array.isArray(json.agents))
        return { agents: [], errors: ['agents.json must be an object with an "agents" array'] };

    const agents: CommandAgent[] = [];
    const errors: string[] = [];
    json.agents.forEach((entry: unknown, i) => {
        const where = `agents[${i}]`;
        if (!isRecord(entry)) {
            errors.push(`${where} must be an object`);
            return;
        }
        if (!nonEmpty(entry.id) || !/^[a-z0-9][a-z0-9-]*$/.test(entry.id)) {
            errors.push(`${where}.id must be lowercase letters, digits and dashes`);
            return;
        }
        const id = entry.id;
        if (agents.some(a => a.id === id)) {
            errors.push(`${where}: duplicate id "${id}"`);
            return;
        }
        if (!Array.isArray(entry.command) || entry.command.length === 0 || !entry.command.every(nonEmpty)) {
            errors.push(`${where} (${id}).command must be a non-empty array of strings`);
            return;
        }
        const builtin = builtins.find(p => p.id === id);
        const title = nonEmpty(entry.title) ? entry.title : builtin?.title;
        const short = nonEmpty(entry.short) ? entry.short : builtin?.short;
        if (!title || !short) {
            errors.push(`${where} (${id}) needs "title" and "short"`);
            return;
        }
        let usageUrl: string | undefined;
        if (nonEmpty(entry.usageUrl)) {
            usageUrl = httpsUrl(entry.usageUrl);
            if (!usageUrl)
                errors.push(`${where} (${id}).usageUrl must be an https URL`);
        }
        agents.push({
            id, title, short,
            command: entry.command,
            usageUrl,
        });
    });
    return { agents, errors };
}

/** Built-in providers with config agents replacing those of the same id, then the remaining config agents. */
export function mergeProviders(builtins: readonly Provider[], agents: readonly CommandAgent[]): Provider[] {
    const byId = new Map(agents.map(a => [a.id, a]));
    const merged = builtins.map(p => {
        const agent = byId.get(p.id);
        return agent ? commandProvider(agent) : p;
    });
    for (const agent of agents) {
        if (!builtins.some(p => p.id === agent.id))
            merged.push(commandProvider(agent));
    }
    return merged;
}

export async function loadProviders(ctx: ProviderContext, builtins: readonly Provider[]): Promise<{ providers: Provider[]; errors: string[] }> {
    const text = await ctx.readText(configPath(ctx.home, ctx.env('XDG_CONFIG_HOME')));
    if (text === null)
        return { providers: [...builtins], errors: [] };
    const config = parseConfig(text, builtins);
    return { providers: mergeProviders(builtins, config.agents), errors: config.errors };
}

function expandHome(arg: string, home: string): string {
    return arg === '~' || arg.startsWith('~/') ? home + arg.slice(1) : arg;
}

function clip(message: string): string {
    const line = message.trim().split('\n').pop() ?? '';
    return line.length > MAX_MESSAGE ? `${line.slice(0, MAX_MESSAGE)}…` : line;
}

export function commandProvider(agent: CommandAgent): Provider {
    return {
        id: agent.id,
        title: agent.title,
        short: agent.short,
        async fetch(ctx) {
            const argv = agent.command.map(arg => expandHome(arg, ctx.home));
            let result;
            try {
                result = await ctx.run(argv);
            } catch (e) {
                throw new ProviderError('error', `Cannot run ${argv[0]}: ${clip(e instanceof Error ? e.message : String(e))}`);
            }
            let json: unknown;
            try {
                json = JSON.parse(result.stdout);
            } catch {
                const reason = result.status !== 0 ? `exit code ${result.status}` : 'output is not JSON';
                const detail = clip(result.stderr);
                throw new ProviderError('error', `${argv[0]}: ${reason}${detail ? `: ${detail}` : ''}`);
            }
            return parseCommandOutput(json, agent, ctx.now());
        },
    };
}

function parseTime(value: unknown): number | undefined {
    if (typeof value === 'number' && Number.isFinite(value))
        return value < 1e12 ? value * 1000 : value;
    if (typeof value === 'string') {
        const ms = Date.parse(value);
        return Number.isNaN(ms) ? undefined : ms;
    }
    return undefined;
}

/** Validates the JSON a command printed; see "Custom agents" in README.md for the format. */
export function parseCommandOutput(json: unknown, agent: Pick<CommandAgent, 'id' | 'usageUrl'>, now: number): AgentLimits {
    if (!isRecord(json))
        throw new ProviderError('error', 'Output must be a JSON object');
    const error = json.error;
    if (isRecord(error)) {
        const kind = FAILURE_KINDS.find(k => k === error.kind) ?? 'error';
        const message = nonEmpty(error.message) ? clip(error.message) : 'Unknown error';
        throw new ProviderError(kind, message);
    }
    if (!Array.isArray(json.windows))
        throw new ProviderError('error', 'Output needs a "windows" array or an "error" object');

    const windows: LimitWindow[] = json.windows.map((w: unknown, i): LimitWindow => {
        if (!isRecord(w) || typeof w.percent !== 'number' || !Number.isFinite(w.percent))
            throw new ProviderError('error', `windows[${i}].percent must be a number`);
        const resetsAt = parseTime(w.resetsAt);
        const seconds = typeof w.durationSeconds === 'number' && w.durationSeconds > 0 ? w.durationSeconds : undefined;
        const label = nonEmpty(w.label) ? w.label : seconds !== undefined ? windowLabel(seconds) : `Limit ${i + 1}`;
        return {
            id: nonEmpty(w.id) ? w.id : String(i),
            label,
            percent: w.percent,
            resetsAt,
            durationMs: seconds !== undefined ? seconds * 1000 : undefined,
            limited: typeof w.limited === 'boolean' ? w.limited : w.percent >= 100,
        };
    });
    return {
        agent: agent.id,
        plan: nonEmpty(json.plan) ? json.plan : undefined,
        windows,
        separatePools: json.separatePools === true,
        notes: Array.isArray(json.notes) ? json.notes.filter(nonEmpty) : [],
        usageUrl: agent.usageUrl,
        updatedAt: parseTime(json.updatedAt) ?? now,
    };
}
