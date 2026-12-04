import GLib from 'gi://GLib';

type Test = { name: string; fn: () => Promise<void> | void };
const tests: Test[] = [];

export function test(name: string, fn: Test['fn']): void {
    tests.push({ name, fn });
}

export function assertEqual<T>(actual: T, expected: T, what = 'value'): void {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    if (a !== e)
        throw new Error(`${what}: expected ${e}, got ${a}`);
}

export async function assertRejects(promise: Promise<unknown>, pattern: RegExp): Promise<void> {
    try {
        await promise;
    } catch (e) {
        if (!pattern.test(String(e)))
            throw new Error(`rejected with ${e}, expected ${pattern}`);
        return;
    }
    throw new Error(`expected a rejection matching ${pattern}`);
}

/** A fresh directory under the system temp dir, removed after the run. */
export function tempDir(): string {
    return GLib.dir_make_tmp('agent-limits-gjs-XXXXXX');
}

export function waitUntil(check: () => boolean, timeoutMs: number, what: string): Promise<void> {
    return new Promise((resolve, reject) => {
        const started = Date.now();
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 20, () => {
            if (check()) {
                resolve();
                return GLib.SOURCE_REMOVE;
            }
            if (Date.now() - started > timeoutMs) {
                reject(new Error(`timed out waiting for ${what}`));
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        });
    });
}

/** Runs the registered tests inside a main loop; exits non-zero on failure. */
export function run(): void {
    const loop = new GLib.MainLoop(null, false);
    let failed = 0;
    (async () => {
        for (const t of tests) {
            try {
                await t.fn();
                print(`ok   ${t.name}`);
            } catch (e) {
                failed++;
                print(`FAIL ${t.name}\n     ${e}`);
            }
        }
        print(`\n${tests.length - failed} passed, ${failed} failed`);
        loop.quit();
    })();
    loop.run();
    if (failed)
        imports.system.exit(1);
}
