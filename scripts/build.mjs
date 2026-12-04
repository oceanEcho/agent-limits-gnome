import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { build } from 'esbuild';

const outdir = 'dist';
rmSync(outdir, { recursive: true, force: true });
mkdirSync(outdir);

const common = {
    bundle: true,
    format: 'esm',
    target: 'firefox128',
    platform: 'neutral',
    external: ['gi://*', 'resource://*', 'system', 'gettext', 'cairo'],
    logLevel: 'info',
};

await build({ ...common, entryPoints: ['src/extension.ts', 'src/prefs.ts'], outdir });
await build({ ...common, entryPoints: ['src/cli.ts'], outfile: 'build/cli.js' });

cpSync('static', outdir, { recursive: true });

try {
    execFileSync('glib-compile-schemas', [`${outdir}/schemas`], { stdio: 'inherit' });
} catch (e) {
    if (process.env.CI || e.code !== 'ENOENT')
        throw e;
    console.warn('glib-compile-schemas not found; schemas left uncompiled');
}
