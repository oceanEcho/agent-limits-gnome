import type { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

/** What the loader (`extension.js`) offers the hot-reloadable app (`app.js`). */
export interface Host {
    /** Loads `app.js` again and restarts the app, even if the file did not change. */
    reload(): void;
    /** Identifies the loaded build: the modification time of `app.js`. */
    readonly version: string;
    /**
     * Plain data owned by the Extension object. It survives disable/enable
     * (screen lock) and hot reload, and is gone when the Shell process exits.
     * Optional so an older loader, still running until the next login, does not crash.
     */
    readonly session?: Record<string, unknown>;
}

export interface AppInstance {
    destroy(): void;
}

/**
 * The contract between the loader and `app.js`. Removing or renaming a field
 * requires a relogin. An optional field is safe while an older loader is still running.
 */
export interface AppModule {
    start(extension: Extension, host: Host): AppInstance;
}
