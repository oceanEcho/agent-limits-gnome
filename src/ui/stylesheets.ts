import type Gio from 'gi://Gio';
import St from 'gi://St';

/**
 * Stylesheets the app loads itself rather than through metadata, so they
 * reload together with the code. Later files override earlier ones.
 */
export class Stylesheets {
    private context = St.ThemeContext.get_for_stage(global.stage);
    private loaded = new Set<string>();
    private theme: St.Theme | null = null;
    private changedId: number;

    constructor(private files: Gio.File[]) {
        // A Shell theme change builds a new St.Theme without our sheets. The signal also
        // fires for our own loads, so the handler acts only when the theme object changed.
        this.changedId = this.context.connect('changed', () => this.restoreMissing());
        this.load();
    }

    /** Paths of the stylesheets loaded into the current theme. */
    get active(): string[] {
        if (this.context.get_theme() !== this.theme)
            return [];
        return this.files.map(f => f.get_path()!).filter(p => this.loaded.has(p));
    }

    /** Loads all files again, picking up edits and files that appeared or disappeared. */
    reload(): void {
        this.unload();
        this.load();
    }

    private load(): void {
        const theme = this.context.get_theme();
        this.theme = theme;
        for (const file of this.files) {
            if (!file.query_exists(null))
                continue;
            try {
                theme.load_stylesheet(file);
                this.loaded.add(file.get_path()!);
            } catch (e) {
                console.warn(`[agent-limits] ${file.get_path()}: ${e instanceof Error ? e.message : e}`);
            }
        }
    }

    /** Loads the sheets again into a new theme. (`get_custom_stylesheets()` is unusable from GJS.) */
    private restoreMissing(): void {
        if (this.context.get_theme() === this.theme)
            return;
        this.loaded.clear();
        this.load();
    }

    private unload(): void {
        if (this.context.get_theme() === this.theme) {
            for (const file of this.files) {
                if (this.loaded.has(file.get_path()!))
                    this.theme?.unload_stylesheet(file);
            }
        }
        this.loaded.clear();
    }

    destroy(): void {
        this.context.disconnect(this.changedId);
        this.unload();
    }
}
