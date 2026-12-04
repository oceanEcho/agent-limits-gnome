import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export interface Watch {
    destroy(): void;
}

/**
 * Calls `onChange` with the names of changed entries in `path`, after events
 * have been quiet for `debounceMs`. The directory must exist when the watch
 * starts (GLib does not notice a directory created later). If it is removed
 * and created again, GLib resumes within a few seconds and reports the
 * directory's own name; changes made in between are not reported by name.
 */
export function watchDirectory(path: string, debounceMs: number, onChange: (names: Set<string>) => void): Watch {
    const monitor = Gio.File.new_for_path(path).monitor_directory(Gio.FileMonitorFlags.WATCH_MOVES, null);
    let names = new Set<string>();
    let timer = 0;
    monitor.connect('changed', (_monitor, file, other) => {
        for (const f of [file, other]) {
            const name = f?.get_basename();
            if (name)
                names.add(name);
        }
        if (timer)
            GLib.source_remove(timer);
        timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, debounceMs, () => {
            timer = 0;
            const changed = names;
            names = new Set();
            onChange(changed);
            return GLib.SOURCE_REMOVE;
        });
    });
    return {
        destroy() {
            if (timer)
                GLib.source_remove(timer);
            timer = 0;
            monitor.cancel();
        },
    };
}
