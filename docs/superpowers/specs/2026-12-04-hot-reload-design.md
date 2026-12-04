# Hot reload of code and configuration

## Why

On Wayland, GNOME Shell loads extension code only at login, so every change (a provider fix, a UI tweak, a new feature) means rebuilding and logging out. The goal, in the spirit of Herdr: a tiny stable core that rarely changes, with everything else applied live.

## Goals

- Code changes apply without a relogin: after `pnpm build` (symlinked install) or `gnome-extensions install --force` (zip install), within a few seconds.
- `~/.config/agent-limits/` (agents.json, scripts, style.css) applies the moment a file is saved, not on the next poll.
- A user stylesheet `~/.config/agent-limits/style.css` for colors and sizes.

## Non-goals

- Reloading `metadata.json` or the loader itself: those still need a relogin.
- Remote updates of providers (Herdr's remote manifests).

## Anti-goals

- A broken build must not take the indicator down: a failed reload keeps the previous version running.

## Approaches

1. **Hot reload of the code + live config and CSS (chosen).** A tiny loader imports the real module and swaps it when the file changes.
2. Hot reload only: config stays "applied on the next poll", no user CSS.
3. Herdr literally: providers in an external collector process, live config. The UI still needs a relogin, which misses the main pain.

Spike (GNOME Shell 50, headless): `import('file:///…/app.js?v=2')` loads the current file contents again; GJS caches modules by full URI, so a new query string means a fresh module.

## Design

- **Loader** (`src/extension.ts`, stays small): on `enable()` imports `app.js?v=<mtime>` and calls its `start(extension, { reload })`, which returns `{ destroy() }`. A `Gio.FileMonitor` on `app.js` (debounced ~500 ms) triggers a reload: import the new module first, then destroy the running instance and start the new one. If the import or `start()` throws, the error is logged, a notification says the reload failed, and the previous module is started again. `disable()` destroys the instance and the monitor.
- **App** (`src/app.ts`, new bundle `app.js`): everything that is in `extension.ts` today. It loads its own stylesheet (`app.css`, renamed from `stylesheet.css` so the Shell does not load it once and keep it) through `St.ThemeContext`, and unloads it in `destroy()`. A "Reload" menu item calls the loader's `reload`.
- **Config watcher** (in the app): a monitor on `~/.config/agent-limits/` (also when it does not exist yet). Changes to `agents.json` or scripts trigger an immediate refresh; changes to `style.css` reload the user stylesheet, loaded after `app.css` so it can override it. Invalid CSS is logged and ignored.
- **Settings**: the app calls `extension.getSettings()` on each start, so new schema keys work after a reload. Preferences already run in a fresh process on every open.
- **Rules for app code** (to AGENTS.md): no `GObject.registerClass` (a GType name cannot be registered twice in one Shell process); everything started in `start()` is released in `destroy()`; old module copies stay in memory (tens of KB per reload), which is acceptable.

## Verification

Headless Shell: install, change the build (a visible label), reinstall with `gnome-extensions install --force` and with the symlink flow, check the log for the reload and a screenshot for the new label; break `app.js` and check the old version keeps running; edit `style.css` and `agents.json` and check they apply without waiting for a poll.

## Left to the builder

Debounce timings, log wording, whether the reload notification is shown only on failure (proposed: only on failure).
