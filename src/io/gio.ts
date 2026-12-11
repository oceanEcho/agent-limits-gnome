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
const PIPE_FLAGS = Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE;
const SILENCE = Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE;
const decoder = new TextDecoder();

function timeoutMessage(ms: number): string {
    const seconds = ms / 1000;
    const text = Number.isInteger(seconds) ? String(seconds) : seconds.toFixed(1);
    return `timed out after ${text} s`;
}

/** setsid(1) exits on its own when it cannot exec the command; keep Gio's spawn error instead. */
function executionError(stderr: string, program: string): Error | null {
    const match = /^setsid: failed to execute .+: (.+)\n?$/.exec(stderr);
    if (!match)
        return null;
    return new Error(`Failed to execute child process “${program}” (${match[1]})`);
}

/** Process group from `/proc/pid/stat` (field pgrp), or null if the process is already gone. */
async function processGroup(pid: string): Promise<string | null> {
    try {
        const [contents] = await Gio.File.new_for_path(`/proc/${pid}/stat`).load_contents_async(null);
        const text = decoder.decode(contents);
        const end = text.lastIndexOf(')');
        if (end < 0)
            return null;
        return text.slice(end + 2).split(' ')[2] ?? null;
    } catch {
        return null;
    }
}

function signalGroup(pid: string): void {
    try {
        const killer = Gio.Subprocess.new(['kill', '-KILL', '--', `-${pid}`], SILENCE);
        killer.wait_async(null, (source, result) => {
            try {
                source?.wait_finish(result);
            } catch {
                // The group was already gone, or kill(1) failed.
            }
        });
    } catch {
        // No kill(1). The direct child is still stopped below.
    }
}

function isNotFound(e: unknown): boolean {
    return e instanceof GLib.Error && e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND);
}

/** ProviderContext backed by Soup/Gio. Call `destroy()` to cancel in-flight work. */
export class GioContext implements ProviderContext {
    readonly home = GLib.get_home_dir();
    private session = new Soup.Session({ timeout: HTTP_TIMEOUT_S, user_agent: 'agent-limits-gnome' });
    private cancellable = new Gio.Cancellable();
    /** setsid(1), so a timed-out command can be signalled together with its children. */
    private readonly groupLeader: string | null;

    constructor(private readonly commandTimeoutMs = COMMAND_TIMEOUT_MS) {
        this.groupLeader = GLib.find_program_in_path('setsid');
    }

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
        if (this.cancellable.is_cancelled())
            throw new Error('Cancelled');
        const program = argv[0];
        if (!program)
            throw new Error('No command given');
        // setsid execs the command in a new session, so the child is its own
        // process-group leader. A timeout can then signal the group: force_exit()
        // alone leaves grandchildren that inherited the pipes, and communicate()
        // waits until those pipes close.
        const spawnArgv = this.groupLeader ? [this.groupLeader, '--', ...argv] : argv;
        const proc = Gio.Subprocess.new(spawnArgv, PIPE_FLAGS);
        const pid = proc.get_identifier();
        const cancel = new Gio.Cancellable();
        const cancelId = this.cancellable.connect(() => cancel.cancel());
        let timedOut = false;
        let stopping: Promise<void> | null = null;
        const stop = (): Promise<void> => (stopping ??= this.stopCommand(proc, pid));
        let timer: number | null = GLib.timeout_add(GLib.PRIORITY_DEFAULT, this.commandTimeoutMs, () => {
            timer = null;
            timedOut = true;
            void stop();
            // Unblock communicate() even if a grandchild is still holding the pipes.
            cancel.cancel();
            return GLib.SOURCE_REMOVE;
        });
        try {
            const [stdout, stderr] = await proc.communicate_utf8_async(null, cancel);
            const out = stdout ?? '';
            const err = stderr ?? '';
            // get_exit_status() is only valid when the process exited. A signal
            // (our SIGKILL, a crash, OOM) fails that check and logs a GLib critical.
            if (!proc.get_if_exited()) {
                if (timedOut)
                    throw new Error(timeoutMessage(this.commandTimeoutMs));
                if (proc.get_if_signaled())
                    throw new Error(`killed by signal ${proc.get_term_sig()}`);
                throw new Error('command did not exit normally');
            }
            const status = proc.get_exit_status();
            if (this.groupLeader && status !== 0) {
                const failed = executionError(err, program);
                if (failed)
                    throw failed;
            }
            return { status, stdout: out, stderr: err };
        } catch (e) {
            await stop();
            if (timedOut)
                throw new Error(timeoutMessage(this.commandTimeoutMs));
            throw e;
        } finally {
            if (timer !== null)
                GLib.source_remove(timer);
            this.cancellable.disconnect(cancelId);
        }
    }

    /**
     * SIGKILL the direct child. When it leads its process group, signal the
     * group too. Any other group might be the Shell's, so a pid that is not
     * the leader is never used as a group id.
     */
    private async stopCommand(proc: Gio.Subprocess, pid: string | null): Promise<void> {
        if (this.groupLeader && pid && /^[0-9]+$/.test(pid)) {
            const group = await processGroup(pid);
            if (group === pid)
                signalGroup(pid);
        }
        try {
            proc.force_exit();
        } catch {
            // Already reaped.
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
