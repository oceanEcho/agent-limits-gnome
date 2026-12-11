// Runs inside dbus-run-session; see run.sh. Drives a headless GNOME Shell and
// checks what the extension reports through AGENT_LIMITS_STATE_FILE.
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const work = process.argv[2];
const { AGENT_LIMITS_UUID: uuid, AGENT_LIMITS_ROOT: root, AGENT_LIMITS_STATE_FILE: stateFile, XDG_CONFIG_HOME, XDG_DATA_HOME } = process.env;
const config = `${XDG_CONFIG_HOME}/agent-limits`;
const ext = `${XDG_DATA_HOME}/gnome-shell/extensions/${uuid}`;
const logFile = `${work}/shell.log`;
const goodApp = readFileSync(`${ext}/app.js`, 'utf8');

const results = [];
let failed = false;

function state() {
    try {
        return JSON.parse(readFileSync(stateFile, 'utf8'));
    } catch {
        return null;
    }
}

function log() {
    return existsSync(logFile) ? readFileSync(logFile, 'utf8') : '';
}

async function waitFor(what, check, timeoutMs = 5000) {
    const deadline = Date.now() + timeoutMs;
    let last;
    while (Date.now() < deadline) {
        try {
            last = check();
            if (last)
                return last;
        } catch (e) {
            last = e;
        }
        await sleep(100);
    }
    throw new Error(`timed out waiting for ${what}; state: ${JSON.stringify(state())}`);
}

async function step(name, fn) {
    try {
        await fn();
        results.push(`ok   ${name}`);
    } catch (e) {
        failed = true;
        results.push(`FAIL ${name}\n     ${e.message}`);
    }
}

function writeAgents(agents) {
    writeFileSync(`${config}/agents.json`, JSON.stringify({ agents }));
}

const agent = (id, title) => ({ id, title, short: id.slice(0, 2), command: [`${config}/demo-agent.sh`] });
const textOf = id => state()?.agents.find(a => a.id === id)?.text;
const reloads = () => (log().match(/\[agent-limits\] reloaded/g) ?? []).length;
const loads = () => (log().match(/\[agent-limits\] (started|reloaded)/g) ?? []).length;
const failures = () => (log().match(/\[agent-limits\] reload failed/g) ?? []).length;

copyFileSync(`${root}/examples/demo-agent.sh`, `${config}/demo-agent.sh`);
chmodSync(`${config}/demo-agent.sh`, 0o755);
writeAgents([agent('demo', 'Demo')]);

const shell = spawn('gnome-shell', ['--headless', '--virtual-monitor', '1600x900'], { stdio: ['ignore', 'pipe', 'pipe'] });
shell.stdout.on('data', d => appendFileSync(logFile, d));
shell.stderr.on('data', d => appendFileSync(logFile, d));

try {
    await step('extension starts and shows the custom agent', async () => {
        await waitFor('demo agent at 62%', () => textOf('demo') === '62%', 30_000);
        const info = execFileSync('gnome-extensions', ['info', uuid], { encoding: 'utf8' });
        if (!/State: ACTIVE/.test(info))
            throw new Error(info);
    });

    await step('app.css is loaded by the app', async () => {
        await waitFor('app.css', () => state().stylesheets.some(p => p.endsWith('/app.css')));
    });

    await step('agents.json edits apply without waiting for a poll', async () => {
        writeAgents([agent('demo', 'Demo'), agent('second', 'Second')]);
        await waitFor('second agent', () => textOf('second') === '62%', 3000);
    });

    await step('script edits apply without waiting for a poll', async () => {
        const script = `${config}/demo-agent.sh`;
        writeFileSync(script, readFileSync(script, 'utf8').replace('"percent": 62', '"percent": 77'));
        await waitFor('77%', () => textOf('demo') === '77%', 3000);
    });

    await step('style.css is picked up live', async () => {
        writeFileSync(`${config}/style.css`, '.agent-limits-panel { spacing: 2em; }\n');
        await waitFor('style.css in stylesheets', () => state().stylesheets.some(p => p.endsWith('/style.css')), 3000);
    });

    await step('a changed app.js is reloaded', async () => {
        const before = state().version;
        const count = reloads();
        writeFileSync(`${ext}/app.js`, `${goodApp}\n// edited\n`);
        await waitFor('reload', () => reloads() > count && state().version !== before && textOf('demo') === '77%', 8000);
    });

    await step('a broken app.js keeps the running version', async () => {
        const before = state().version;
        const count = failures();
        writeFileSync(`${ext}/app.js`, 'export function start( {\n');
        await waitFor('reload failure', () => failures() > count);
        await sleep(500);
        if (state().version !== before || textOf('demo') !== '77%')
            throw new Error(`state changed: ${JSON.stringify(state())}`);
    });

    await step('an app.js that throws on start falls back to the previous version', async () => {
        const reloaded = reloads();
        writeFileSync(`${ext}/app.js`, `${goodApp}\n// good again\n`);
        await waitFor('good version back', () => reloads() > reloaded && textOf('demo') === '77%', 8000);
        const good = state().version;
        const count = failures();
        writeFileSync(`${ext}/app.js`, 'export function start() { throw new Error("boom"); }\n');
        await waitFor('reload failure', () => failures() > count);
        await waitFor('previous version running', () => state().version === good && textOf('demo') === '77%', 8000);
    });

    await step('gnome-extensions install --force reloads the app', async () => {
        const count = reloads();
        execFileSync('gnome-extensions', ['install', '--force', `${root}/${uuid}.shell-extension.zip`]);
        await waitFor('reload after reinstall', () => reloads() > count && textOf('demo') === '77%', 15_000);
    });

    await step('stylesheets survive a Shell theme change', async () => {
        const scheme = state => execFileSync('gsettings', ['set', 'org.gnome.desktop.interface', 'color-scheme', state]);
        scheme('prefer-dark');
        await sleep(1000);
        scheme('default');
        await sleep(1000);
        writeAgents([agent('demo', 'Demo'), agent('third', 'Third')]); // triggers a render, which writes the state
        await waitFor('both sheets active after the theme change', () => textOf('third') === '77%'
            && ['/app.css', '/style.css'].every(name => state().stylesheets.some(p => p.endsWith(name))), 5000);
    });

    await step('the config directory can be removed and created again', async () => {
        rmSync(config, { recursive: true });
        await waitFor('agents gone', () => !textOf('demo'), 5000);
        mkdirSync(config);
        copyFileSync(`${root}/examples/demo-agent.sh`, `${config}/demo-agent.sh`);
        chmodSync(`${config}/demo-agent.sh`, 0o755);
        writeAgents([agent('demo', 'Demo')]);
        await waitFor('demo agent back', () => textOf('demo') === '62%', 10_000);
    });

    await step('a limit reached while disabled (as on screen lock) is reported after enable', async () => {
        await waitFor('demo at 62% before lock', () => textOf('demo') === '62%');
        const starts = (log().match(/\[agent-limits\] started/g) ?? []).length;
        execFileSync('gnome-extensions', ['disable', uuid]);
        await waitFor('agents gone', () => {
            const info = execFileSync('gnome-extensions', ['info', uuid], { encoding: 'utf8' });
            return /State: (INACTIVE|DISABLED)/.test(info);
        });
        // The watcher is gone with the app instance, so this change is unseen until enable.
        const script = `${config}/demo-agent.sh`;
        writeFileSync(script, readFileSync(script, 'utf8').replace('"percent": 62', '"percent": 100'));
        execFileSync('gnome-extensions', ['enable', uuid]);
        await waitFor('limit reached after enable', () => (log().match(/\[agent-limits\] started/g) ?? []).length > starts
            && (state().alerts ?? []).some(title => title.includes('limit reached')), 10_000);
        copyFileSync(`${root}/examples/demo-agent.sh`, script);
        chmodSync(script, 0o755);
        await waitFor('demo back at 62%', () => textOf('demo') === '62%', 10_000);
    });

    await step('a symlinked install (pnpm install-ext) reloads after each build', async () => {
        const dist = `${work}/dist`;
        cpSync(ext, dist, { recursive: true });
        rmSync(ext, { recursive: true });
        symlinkSync(dist, ext);
        execFileSync('gnome-extensions', ['disable', uuid]);
        execFileSync('gnome-extensions', ['enable', uuid]);
        await sleep(1500);
        for (const round of [1, 2]) {
            // Switching to a symlink in a running session may fail the first start; a build recovers.
            const count = loads();
            // What scripts/build.mjs does: empty the directory, then write the files again.
            for (const entry of readdirSync(dist))
                rmSync(`${dist}/${entry}`, { recursive: true });
            await sleep(100);
            cpSync(`${root}/dist`, dist, { recursive: true });
            await waitFor(`reload after build ${round}`, () => loads() > count && textOf('demo') === '62%', 15_000);
        }
    });

    await step('no JS errors from the extension', async () => {
        const errors = log().split('\n').filter(l => /JS ERROR|St-CRITICAL|Gjs-CRITICAL/.test(l));
        // The deliberately broken builds above log "reload failed", not JS errors.
        if (errors.length)
            throw new Error(errors.join('\n'));
    });
} finally {
    shell.kill('SIGTERM');
    await new Promise(resolve => shell.once('exit', resolve));
}

console.log(results.join('\n'));
if (failed) {
    console.log(`\nshell log:\n${log().split('\n').filter(l => /agent-limits|JS ERROR|CRITICAL/.test(l)).join('\n')}`);
    process.exit(1);
}
