import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import type { AppInstance, AppModule, Host } from './host.js';

/*
 * The loader: keep it small and stable. A change here needs a relogin, while
 * app.js is reloaded on the fly whenever the file changes.
 */

Gio._promisify(Gio.File.prototype, 'query_info_async', 'query_info_finish');

const APP_FILE = 'app.js';
const DEBOUNCE_MS = 500;

/** Follows a symlink at `path` (one level, which is what install scripts create). */
function resolveLink(path: string): string {
    try {
        const info = Gio.File.new_for_path(path).query_info('standard::is-symlink,standard::symlink-target',
            Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
        const target = info.get_is_symlink() ? info.get_symlink_target() : null;
        if (!target)
            return path;
        return GLib.path_is_absolute(target) ? target : GLib.build_filenamev([GLib.path_get_dirname(path), target]);
    } catch {
        return path;
    }
}

export default class AgentLimitsExtension extends Extension {
    private enabled = false;
    private monitor: Gio.FileMonitor | null = null;
    private debounceId = 0;
    private queue: Promise<void> = Promise.resolve();
    private module: AppModule | null = null;
    private instance: AppInstance | null = null;
    private version = '';
    /**
     * Plain data kept across disable/enable. Screen lock destroys the app
     * instance; the notification baseline has to outlive it. Not a GObject,
     * signal or main-loop source, and replaced rather than grown.
     */
    private session: Record<string, unknown> = {};

    enable(): void {
        this.enabled = true;
        this.watch();
        this.reload(false);
    }

    disable(): void {
        this.enabled = false;
        if (this.debounceId)
            GLib.source_remove(this.debounceId);
        this.debounceId = 0;
        this.monitor?.cancel();
        this.monitor = null;
        this.stopInstance();
        this.module = null;
        this.version = '';
        // `session` stays. It holds notification baselines so the next enable can
        // report a limit that was reached or reset while the screen was locked.
    }

    private get appFile(): Gio.File {
        return Gio.File.new_for_path(`${this.path}/${APP_FILE}`);
    }

    /**
     * Monitors app.js under the resolved extension directory: when the directory is a
     * symlink (pnpm install-ext), a monitor through the link stops firing once the
     * target directory is recreated.
     */
    private watch(): void {
        this.monitor?.cancel();
        this.monitor = Gio.File.new_for_path(`${resolveLink(this.path)}/${APP_FILE}`)
            .monitor_file(Gio.FileMonitorFlags.WATCH_MOVES, null);
        this.monitor.connect('changed', () => this.scheduleReload());
    }

    private scheduleReload(): void {
        if (this.debounceId)
            GLib.source_remove(this.debounceId);
        this.debounceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, DEBOUNCE_MS, () => {
            this.debounceId = 0;
            this.reload(false);
            return GLib.SOURCE_REMOVE;
        });
    }

    /** Reloads are serialized; each one waits for the previous to finish. */
    private reload(force: boolean): void {
        this.queue = this.queue.then(() => this.load(force)).catch(e => console.error(`[agent-limits] ${e}`));
    }

    private async load(force: boolean): Promise<void> {
        if (!this.enabled)
            return;
        let version: string;
        try {
            const info = await this.appFile.query_info_async('time::modified,time::modified-usec',
                Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, null);
            const usec = String(info.get_attribute_uint32('time::modified-usec')).padStart(6, '0');
            version = `${info.get_attribute_uint64('time::modified')}${usec}`;
        } catch {
            return; // app.js is being replaced; the monitor fires again when it is back
        }
        if (!this.enabled || (!force && version === this.version))
            return;

        let module: AppModule;
        try {
            module = await import(`${this.appFile.get_uri()}?v=${version}`) as AppModule;
            if (typeof module.start !== 'function')
                throw new Error(`${APP_FILE} does not export start()`);
        } catch (e) {
            this.failed(e, this.instance !== null);
            return;
        }
        if (!this.enabled)
            return;

        const previous = this.module;
        const restarting = this.instance !== null;
        this.stopInstance();
        try {
            this.instance = module.start(this, this.host(version));
            this.module = module;
            this.version = version;
            console.log(`[agent-limits] ${restarting ? 'reloaded' : 'started'} ${version}`);
            return;
        } catch (e) {
            this.instance = null;
            if (previous) {
                try {
                    this.instance = previous.start(this, this.host(this.version));
                } catch (e2) {
                    console.error(`[agent-limits] previous version failed to start again: ${e2}`);
                }
            }
            this.failed(e, this.instance !== null);
        }
    }

    private host(version: string): Host {
        return {
            version,
            session: this.session,
            reload: () => {
                if (!this.enabled)
                    return;
                this.watch();
                this.reload(true);
            },
        };
    }

    private stopInstance(): void {
        try {
            this.instance?.destroy();
        } catch (e) {
            console.error(`[agent-limits] destroy failed: ${e}`);
        }
        this.instance = null;
    }

    private failed(e: unknown, previousRunning: boolean): void {
        const message = e instanceof Error ? `${e.message}\n${e.stack ?? ''}` : String(e);
        console.error(`[agent-limits] reload failed: ${message}`);
        Main.notify(this.metadata.name,
            `Could not load the new version; ${previousRunning ? 'the previous one keeps running' : 'see the journal'}.`);
    }
}
