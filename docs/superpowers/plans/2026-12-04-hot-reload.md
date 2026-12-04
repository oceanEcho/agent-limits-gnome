# Hot Reload Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Code, `agents.json`, scripts and a user `style.css` apply without a relogin.

**Architecture:** `extension.js` becomes a small loader that imports `app.js?v=<mtime>` and swaps instances when the file changes, rolling back on failure. `app.js` holds today's indicator plus a watcher on `~/.config/agent-limits/` and its own stylesheets. A headless GNOME Shell test drives the whole thing through a state file the app writes when `AGENT_LIMITS_STATE_FILE` is set.

**Tech Stack:** TypeScript, esbuild, GJS / GNOME Shell 50, vitest, bash.

**Spec:** `docs/superpowers/specs/2026-12-04-hot-reload-design.md`

## Global Constraints

- GNOME Shell 50 only; all I/O in the Shell process asynchronous.
- No `GObject.registerClass` in app code.
- Everything in the repository in English.
- Tokens never logged or written to the state file.

## Review Focus

- `app.js` is half-written when the monitor fires (esbuild, unzip): the debounce plus rollback keeps the old version; the next change event loads the complete file.
- `gnome-extensions install --force` deletes and recreates the extension directory: the file monitor must still fire.
- `disable()` while an import is in flight (screen lock): the late module must not start.
- `~/.config/agent-limits/` does not exist at start and is created later.
- A Shell theme change drops manually loaded stylesheets: they are reapplied.

---

### Task 1: Loader and app split

**Files:** Create `src/host.ts` (types `Host { reload(): void }`, `AppInstance { destroy(): void }`, `AppModule { start(extension: Extension, host: Host): AppInstance }`), `src/app.ts`; rewrite `src/extension.ts`; rename `static/stylesheet.css` to `static/app.css`; add `src/app.ts` to `scripts/build.mjs`.

- [ ] Move the indicator into `app.ts` exporting `start()`; add a "Reload" menu item calling `host.reload()`.
- [ ] Loader: monitor `app.js`, debounce 500 ms, serialize reloads, skip unchanged mtime unless forced, import first, then destroy old and start new; on failure log `[agent-limits] reload failed: …`, `Main.notify`, restart the previous module. Log `[agent-limits] started <version>` / `reloaded <version>`.
- [ ] `pnpm typecheck`, `pnpm test`, commit.

### Task 2: Stylesheets and config watcher

**Files:** Create `src/ui/stylesheets.ts` (`class Stylesheets { constructor(files: Gio.File[]); reload(file?: Gio.File): void; destroy(): void }`), `src/io/watch.ts` (`watchDirectory(path: string, debounceMs: number, onChange: (names: Set<string>) => void): { destroy(): void }`); modify `src/app.ts`.

- [ ] `Stylesheets` loads files that exist, reapplies on `St.ThemeContext` `changed`, logs CSS errors.
- [ ] App watches the config dir: `style.css` reloads the user sheet; anything else forces a refresh (queued if a poll is running).
- [ ] State file: when `AGENT_LIMITS_STATE_FILE` is set, write `{version, agents: [{id, text}], userStyle}` after each render.

### Task 3: Shell test infrastructure

**Files:** Create `tests/shell/run.sh`, `tests/shell/session.sh`; scripts `test:gjs`, `test:shell`, `test:all`; create `tests/gjs/gio.test.js` runner for `GioContext`; add vitest coverage.

- [ ] Shell test in a temp `XDG_DATA_HOME`/`XDG_CONFIG_HOME`, built-ins disabled, demo agent only. Checks: ACTIVE and demo agent rendered; agents.json edit applies within 3 s; style.css reported loaded; `app.js` replaced (copy and recreate directory) reloads; a broken `app.js` keeps the old version; no `JS ERROR`.
- [ ] GJS tests: `readText` missing file → null, `listDir`, `run` exit status and stdout, `sleep` cancelled by `destroy()`.

### Task 4: Docs, install, audit

- [ ] README/AGENTS: hot reload, style.css, test commands, app-code rules.
- [ ] Audit by two subagents (security, bugs), fix findings, commit, push, CI.
