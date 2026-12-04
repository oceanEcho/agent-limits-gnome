import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

import { GioContext } from '../../src/io/gio.js';
import { watchDirectory } from '../../src/io/watch.js';
import { assertEqual, assertRejects, run, tempDir, test, waitUntil } from './harness.js';

const dir = tempDir();
GLib.file_set_contents(`${dir}/hello.txt`, 'héllo');
GLib.mkdir_with_parents(`${dir}/sub`, 0o755);

test('readText returns contents, or null for a missing file', async () => {
    const ctx = new GioContext();
    assertEqual(await ctx.readText(`${dir}/hello.txt`), 'héllo');
    assertEqual(await ctx.readText(`${dir}/missing.txt`), null);
    ctx.destroy();
});

test('listDir returns names, or null for a missing directory', async () => {
    const ctx = new GioContext();
    assertEqual((await ctx.listDir(dir))?.sort(), ['hello.txt', 'sub']);
    assertEqual(await ctx.listDir(`${dir}/missing`), null);
    ctx.destroy();
});

test('run reports exit status, stdout and stderr', async () => {
    const ctx = new GioContext();
    const result = await ctx.run(['sh', '-c', 'echo out; echo err >&2; exit 3']);
    assertEqual(result, { status: 3, stdout: 'out\n', stderr: 'err\n' });
    ctx.destroy();
});

test('run rejects for a missing program', async () => {
    const ctx = new GioContext();
    await assertRejects(ctx.run([`${dir}/no-such-program`]), /No such file/);
    ctx.destroy();
});

test('findProgram checks PATH and candidates', () => {
    const ctx = new GioContext();
    assertEqual(ctx.findProgram('sh', []) !== null, true, 'sh on PATH');
    assertEqual(ctx.findProgram('no-such-program-xyz', [`${dir}/hello.txt`]), null, 'non-executable candidate');
    ctx.destroy();
});

test('sleep resolves, and destroy() cancels a pending sleep', async () => {
    const ctx = new GioContext();
    await ctx.sleep(10);
    const pending = ctx.sleep(10_000);
    ctx.destroy();
    await assertRejects(pending, /Cancelled/);
});

test('http sends method, headers and body, and returns status and text', async () => {
    const server = new Soup.Server({});
    let seen = '';
    server.add_handler('/echo', (_server, message) => {
        const request = message.get_request_headers();
        const body = new TextDecoder().decode(message.get_request_body().flatten().toArray());
        seen = `${message.get_method()} ${request.get_one('X-Test')} ${body}`;
        message.set_status(201, null);
        message.set_response('text/plain', Soup.MemoryUse.COPY, new TextEncoder().encode('créé'));
    });
    server.listen_local(0, Soup.ServerListenOptions.IPV4_ONLY);
    const port = server.get_uris()[0].get_port();
    const ctx = new GioContext();
    const response = await ctx.http({ method: 'POST', url: `http://127.0.0.1:${port}/echo`, headers: { 'X-Test': 'yes' }, body: '{}' });
    assertEqual(response, { status: 201, text: 'créé' });
    assertEqual(seen, 'POST yes {}');
    ctx.destroy();
    server.disconnect();
});

test('watchDirectory reports changed names after the debounce', async () => {
    const watched = `${dir}/watched`;
    GLib.mkdir_with_parents(watched, 0o755);
    const batches: string[][] = [];
    const watch = watchDirectory(watched, 50, names => batches.push([...names].sort()));
    GLib.file_set_contents(`${watched}/a.json`, '1');
    GLib.file_set_contents(`${watched}/b.css`, '2');
    await waitUntil(() => batches.length > 0, 3000, 'a batch');
    // Atomic writes also report their temporary files.
    assertEqual(batches.length, 1, 'batches');
    assertEqual(['a.json', 'b.css'].every(n => batches[0].includes(n)), true, `a.json and b.css in ${batches[0]}`);
    watch.destroy();
});

test('watchDirectory keeps working after the directory is removed and created again', async () => {
    const again = `${dir}/again`;
    GLib.mkdir_with_parents(again, 0o755);
    const seen = new Set<string>();
    const watch = watchDirectory(again, 50, names => names.forEach(n => seen.add(n)));
    GLib.spawn_command_line_sync(`rm -rf '${again}'`);
    await waitUntil(() => seen.has('again'), 3000, 'removal');
    seen.clear();
    GLib.mkdir_with_parents(again, 0o755);
    await waitUntil(() => seen.has('again'), 10_000, 'the directory reported as created');
    GLib.file_set_contents(`${again}/agents.json`, '{}');
    await waitUntil(() => seen.has('agents.json'), 3000, 'agents.json after recreation');
    watch.destroy();
});

test('watchDirectory stops after destroy()', async () => {
    const quiet = `${dir}/quiet`;
    GLib.mkdir_with_parents(quiet, 0o755);
    let calls = 0;
    const watch = watchDirectory(quiet, 20, () => calls++);
    watch.destroy();
    GLib.file_set_contents(`${quiet}/x`, '1');
    await new Promise<void>(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
    }));
    assertEqual(calls, 0, 'callbacks after destroy');
});

run();
GLib.spawn_command_line_sync(`rm -rf '${dir}'`);
