import { readFileSync } from 'node:fs';

import type { CommandResult, HttpRequest, HttpResponse, ProviderContext } from '../src/core/io.js';

export const HOME = '/home/user';
export const NOW = Date.parse('2026-12-04T11:10:00Z');

export function fixture(name: string): string {
    return readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
}

export interface FakeOptions {
    files?: Record<string, string>;
    programs?: string[];
    http?: (request: HttpRequest) => HttpResponse;
    run?: (argv: string[]) => CommandResult;
}

export function fakeContext(options: FakeOptions = {}) {
    const files = options.files ?? {};
    const requests: HttpRequest[] = [];
    const ctx: ProviderContext = {
        home: HOME,
        env: () => null,
        now: () => NOW,
        async http(request) {
            requests.push(request);
            if (!options.http)
                throw new Error('network disabled');
            return options.http(request);
        },
        async readText(path) {
            return files[path] ?? null;
        },
        async listDir(path) {
            const prefix = `${path}/`;
            const names = new Set<string>();
            for (const file of Object.keys(files)) {
                if (file.startsWith(prefix))
                    names.add(file.slice(prefix.length).split('/')[0]);
            }
            return names.size ? [...names] : null;
        },
        findProgram(name) {
            return options.programs?.includes(name) ? `/usr/bin/${name}` : null;
        },
        async sleep() {},
        async run(argv) {
            if (!options.run)
                throw new Error('exec disabled');
            return options.run(argv);
        },
    };
    return { ctx, requests };
}
