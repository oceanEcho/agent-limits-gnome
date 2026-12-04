import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

import type { CommandResult, HttpRequest, HttpResponse, ProviderContext } from '../core/io.js';

Gio._promisify(Soup.Session.prototype, 'send_and_read_async', 'send_and_read_finish');
Gio._promisify(Gio.File.prototype, 'load_contents_async', 'load_contents_finish');
Gio._promisify(Gio.File.prototype, 'enumerate_children_async', 'enumerate_children_finish');
Gio._promisify(Gio.FileEnumerator.prototype, 'next_files_async', 'next_files_finish');
Gio._promisify(Gio.Subprocess.prototype, 'communicate_utf8_async', 'communicate_utf8_finish');

const HTTP_TIMEOUT_S = 15;
const COMMAND_TIMEOUT_MS = 15_000;
const decoder = new TextDecoder();

function isNotFound(e: unknown): boolean {
    return e instanceof GLib.Error && e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND);
}

/** ProviderContext backed by Soup/Gio. Call `destroy()` to cancel in-flight work. */
export class GioContext implements ProviderContext {
    readonly home = GLib.get_home_dir();
    private session = new Soup.Session({ timeout: HTTP_TIMEOUT_S, user_agent: 'agent-limits-gnome' });
    private cancellable = new Gio.Cancellable();

    env(name: string): string | null {
        return GLib.getenv(name);
    }

    now(): number {
        return Date.now();
    }

    async http(request: HttpRequest): Promise<HttpResponse> {
        const message = Soup.Message.new(request.method, request.url);
        if (!message)
            throw new Error(`Invalid URL: ${request.url}`);
        for (const [name, value] of Object.entries(request.headers ?? {})) {
            if (name.toLowerCase() !== 'content-type')
                message.request_headers.append(name, value);
        }
        if (request.body !== undefined) {
            const contentType = request.headers?.['Content-Type'] ?? 'application/json';
            message.set_request_body_from_bytes(contentType, new GLib.Bytes(new TextEncoder().encode(request.body)));
        }
        const bytes = await this.session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, this.cancellable);
        const data = bytes.get_data();
        return { status: message.get_status(), text: data ? decoder.decode(data) : '' };
    }

    async readText(path: string): Promise<string | null> {
        try {
            const [contents] = await Gio.File.new_for_path(path).load_contents_async(this.cancellable);
            return decoder.decode(contents);
        } catch (e) {
            if (isNotFound(e))
                return null;
            throw e;
        }
    }

    async listDir(path: string): Promise<string[] | null> {
        let enumerator: Gio.FileEnumerator;
        try {
            enumerator = await Gio.File.new_for_path(path).enumerate_children_async(
                'standard::name', Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, this.cancellable);
        } catch (e) {
            if (isNotFound(e))
                return null;
            throw e;
        }
        const names: string[] = [];
        for (;;) {
            const infos = await enumerator.next_files_async(100, GLib.PRIORITY_DEFAULT, this.cancellable);
            if (infos.length === 0)
                break;
            names.push(...infos.map(info => info.get_name()));
        }
        enumerator.close(null);
        return names;
    }

    findProgram(name: string, candidates: string[]): string | null {
        const found = GLib.find_program_in_path(name);
        if (found)
            return found;
        return candidates.find(path => GLib.file_test(path, GLib.FileTest.IS_EXECUTABLE)) ?? null;
    }

    async run(argv: string[]): Promise<CommandResult> {
        const proc = Gio.Subprocess.new(argv,
            Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
        let timer: number | null = GLib.timeout_add(GLib.PRIORITY_DEFAULT, COMMAND_TIMEOUT_MS, () => {
            timer = null;
            proc.force_exit();
            return GLib.SOURCE_REMOVE;
        });
        try {
            const [stdout, stderr] = await proc.communicate_utf8_async(null, this.cancellable);
            return { status: proc.get_exit_status(), stdout: stdout ?? '', stderr: stderr ?? '' };
        } catch (e) {
            proc.force_exit();
            throw e;
        } finally {
            if (timer !== null)
                GLib.source_remove(timer);
        }
    }

    sleep(ms: number): Promise<void> {
        return new Promise((resolve, reject) => {
            if (this.cancellable.is_cancelled()) {
                reject(new Error('Cancelled'));
                return;
            }
            let cancelId = 0;
            const timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
                this.cancellable.disconnect(cancelId);
                resolve();
                return GLib.SOURCE_REMOVE;
            });
            cancelId = this.cancellable.connect(() => {
                GLib.source_remove(timer);
                reject(new Error('Cancelled'));
            });
        });
    }

    destroy(): void {
        this.cancellable.cancel();
        this.session.abort();
    }
}
