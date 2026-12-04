// Bundles tests/gjs/*.test.ts and runs each one with gjs: tests for code that
// needs real GLib/Gio/Soup and cannot run under Node.
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { build } from 'esbuild';

const files = readdirSync('tests/gjs').filter(f => f.endsWith('.test.ts'));
let failed = false;
for (const file of files) {
    const outfile = `build/gjs-tests/${file.replace(/\.ts$/, '.js')}`;
    await build({
        entryPoints: [`tests/gjs/${file}`],
        outfile,
        bundle: true,
        format: 'esm',
        target: 'firefox128',
        platform: 'neutral',
        external: ['gi://*', 'resource://*', 'system', 'gettext', 'cairo'],
        logLevel: 'warning',
    });
    console.log(`# ${file}`);
    try {
        execFileSync('gjs', ['-m', outfile], { stdio: 'inherit' });
    } catch {
        failed = true;
    }
}
process.exit(failed ? 1 : 0);
