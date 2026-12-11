# AGENTS.md

Instructions for AI agents working in this repository. The user-facing description is in README.md.

## What this is

A GNOME Shell 50 extension written in TypeScript. It shows usage limits of AI coding agents (Codex, Cursor, OpenCode Go) in the top bar. UUID: `agent-limits@oceanEcho.github.io`.

## Commands

Use pnpm only.

```sh
pnpm install
pnpm typecheck   # required before committing
pnpm test        # required before committing (pnpm test:coverage enforces thresholds, as CI does)
pnpm test:gjs    # required when src/io/ changes; runs in CI
pnpm test:shell  # headless GNOME Shell 50 end-to-end; required when src/extension.ts, src/app.ts or src/ui/ change (local only)
pnpm build       # dist/ is the built extension; a running symlinked install reloads app.js
pnpm probe       # real data from all providers and agents.json via gjs, JSON on stdout; pass ids to limit
pnpm zip         # zip for gnome-extensions install
```

Do not use `pnpm pack` to package the extension: it is a built-in pnpm command that creates an npm tarball.

CI (`.github/workflows/ci.yml`) runs typecheck, coverage, GJS tests, build and zip packaging. Changes must pass all steps. The headless Shell test needs GNOME Shell 50, which CI runners do not have: run it locally.

## Architecture

- `src/core/` is plain TypeScript with no `gi://` or `resource://` imports: types (`types.ts`), the I/O interface (`io.ts`), polling with a timeout that keeps the last good result (`poller.ts`), formatting (`format.ts`), the pace forecast (`pace.ts`), the notification rules (`alerts.ts`) and custom agents from `~/.config/agent-limits/agents.json` (`config.ts`).
- `src/providers/` has one module per agent. A provider reaches the outside world only through `ProviderContext` (HTTP, reading files, listing directories, finding and running programs), so providers are tested under Node without GNOME.
- `src/io/gio.ts` is the only `ProviderContext` implementation, built on Soup 3 and Gio.
- `src/ui/` holds panel widgets: the nested progress ring icon drawn with Cairo (`ringIcon.ts`, geometry in `src/core/rings.ts`), the hover tooltip (`tooltip.ts`) and stylesheet loading (`stylesheets.ts`). `src/io/watch.ts` is a debounced directory monitor.
- Hot reload: `src/extension.ts` is a small loader. It monitors `app.js` (in the extension directory, resolved through a symlink), imports `app.js?v=<mtime>` (GJS caches modules by full URI, so a new query string loads the new file) and calls `start(extension, host)`; see `src/host.ts`. Import failures keep the running instance; start failures restart the previous module. The loader and `host.ts` change only when unavoidable: users need a relogin to get a new loader.
- `src/app.ts` is everything else in the Shell process: the indicator (`PanelMenu.Button`), the timer, the menu, notifications, the watcher on `~/.config/agent-limits/` (agents.json and scripts trigger a refresh, `style.css` reloads the user stylesheet) and the stylesheets (`app.css`, then `style.css`). `src/prefs.ts` is the Adw preferences window; it runs in a separate process and must not import `resource:///org/gnome/shell/ui/*` modules.
- Build (`scripts/build.mjs`): esbuild bundles `extension.js`, `app.js` and `prefs.js` as ESM, keeping `gi://*` and `resource://*` external. `static/` is copied into `dist/` and the schema is compiled with `glib-compile-schemas`. The build empties `dist/` instead of removing it, so a running symlinked install keeps its file monitor.

## Rules

- All I/O in extension code is asynchronous. A synchronous call in the Shell process freezes the whole desktop.
- In GJS, `Gio.Cancellable.prototype.connect` is the C method `g_cancellable_connect(callback)`, not GObject signal connection: pass only a callback.
- Provider failures are logged to the Shell journal when the failure message changes (`[agent-limits] <Agent>: <kind>: <message>`), never with tokens.
- Everything an app instance creates is released in its `destroy()`: timers, signal handlers, file monitors, stylesheets, network requests (`GioContext.destroy()`), widgets. Every hot reload creates a new instance, so a leak accumulates with each update. `destroy()` must also work on a partially constructed instance (start can throw midway).
- No `GObject.registerClass` in app code: a GType name can be registered only once per Shell process, so the second load of `app.js` would fail. Use composition.
- Old copies of `app.js` stay in memory after a reload (tens of KB each); this is accepted.
- The app writes a JSON mirror of the panel to `$AGENT_LIMITS_STATE_FILE` when that variable is set; `tests/shell/` relies on it. Keep tokens and raw responses out of it.
- GLib pitfalls found by the tests: `St.Theme.get_custom_stylesheets()` returns unusable objects in GJS; a directory monitor does not notice a directory created after the monitor (the app creates `~/.config/agent-limits/` at start), and after removal and recreation it resumes only after a few seconds.
- The indicator holds a `PanelMenu.Button` by composition rather than inheritance. Do not add class fields to GObject subclasses: field initializers run after `_init` and overwrite values set there.
- Agent tokens are never logged and never end up in error messages, caches or fixtures. Fixtures in `tests/fixtures/` are anonymized (email, user_id, account_id and organization ids replaced).
- The panel shows the worst window of an agent, or every window when `AgentLimits.separatePools` is set (independent quotas, such as Cursor models and other models in Cursor).
- Providers report expected failures with `ProviderError`: `not-installed` (the agent is hidden from the panel), `unauthorized` (data is dropped, the menu says what to do), `error` (previous data stays, marked as outdated).
- Providers set `LimitWindow.durationMs` whenever the window length is known; the pace forecast needs it together with `resetsAt`.
- `AlertTracker` treats the first result for a window as a baseline and ignores stale states, so a relogin or a failed poll never produces notifications. The loader keeps that baseline (plain data on the Extension object) across disable/enable, so a limit crossed while the screen was locked or during a hot reload is reported once afterwards. Notifications go through one `MessageTray.Source` that is created lazily and destroyed in `disable()`.
- Agent ids are strings: built-ins plus whatever `agents.json` defines. The extension reloads `agents.json` on every poll and filters out ids listed in the `disabled-agents` setting. A config entry with a built-in id replaces that provider.
- The `agents.json` format and the command output format are a public contract that users' scripts depend on. Extend them only in backward-compatible ways, and keep `parseConfig`/`parseCommandOutput`, the "Custom agents" section of README.md (including the prompt) and `examples/` in sync.
- Everything in the repository is in English: UI strings, messages, comments, documentation.
- New logic in `core/` and `providers/` is covered by tests in `tests/`.

## Dependencies

`@girs/gnome-shell` is pinned to 50.x for GNOME Shell 50. Other `@girs/*` packages must share the major version that `@girs/gnome-shell` depends on (currently 4.x); mismatched versions make tsc fail on incompatible GObject types. Upgrade them together.

Tests have their own `tests/tsconfig.json` with Node types; the main tsconfig has only GJS types and also covers `tests/gjs/`. Do not mix them: globals such as `setTimeout` conflict.

## Checking in GNOME Shell

- On Wayland a running Shell does not reload extensions; this extension reloads its own `app.js` instead. Changes to `src/extension.ts`, `src/host.ts` or `metadata.json` still need a relogin. Reload results are in the journal: `[agent-limits] reloaded <version>` or `reload failed: …`.
- `pnpm test:shell` runs the extension in a headless GNOME Shell with throwaway XDG directories and checks startup, live config, style.css, hot reload, rollback, reinstall, theme change and disable/enable. Set `KEEP=1` to keep the work directory with `shell.log`.
- Quick check without logging out: `dbus-run-session gnome-shell --devkit --wayland`, and inside the same `dbus-run-session` run `gnome-extensions info agent-limits@oceanEcho.github.io` (expect `State: ACTIVE`). Without the `mutter-devkit` package the nested shell runs windowless.
- Visual check: install the zip, then `pnpm preview <text|rings> <out-dir> [x y]` screenshots the top bar of a headless shell (`panel.png`), and with coordinates also the whole screen with the pointer hovering there (`hover.png`). Look at the images after any UI change. It uses throwaway settings, a 1600x900 virtual monitor, Mutter's RemoteDesktop API to move the pointer, and owns `org.gnome.SettingsDaemon.MediaKeys` on the private bus because the Shell screenshot API only serves allow-listed names.
- Logs: `journalctl -o cat /usr/bin/gnome-shell | grep agent-limits`.

## Agent API notes

- Codex: `GET https://chatgpt.com/backend-api/wham/usage` with headers `Authorization: Bearer <tokens.access_token>` and `ChatGPT-Account-Id: <tokens.account_id>`. Windows are in `rate_limit.primary_window` and `secondary_window`; `reset_at` is in seconds. The fallback source is `payload.rate_limits` events in `~/.codex/sessions/YYYY/MM/DD/*.jsonl` (`window_minutes`, `resets_at` in seconds).
- Cursor: Connect JSON, `POST https://api2.cursor.sh/aiserver.v1.DashboardService/<Method>` with body `{}` and `Connect-Protocol-Version: 1`. Token: `accessToken` from `~/.config/cursor/auth.json`. `planUsage.autoPercentUsed` is the "Cursor Models" pool and `apiPercentUsed` the "Other Models" pool of the dashboard. The API occasionally rejects a valid token, so 401/403/429/5xx are retried once, and only a Connect error body with `"code": "unauthenticated"` counts as an expired session; anything else is a transient error that keeps the previous data. Money amounts are in cents; timestamps are strings in milliseconds.
- OpenCode Go: `opencode api GET /api/experimental/usage/limits` (operation `experimental.usage.limits` in the local server's `/openapi.json`). `data: null` means the user is not signed in to OpenCode Console. `resetsAt` is in milliseconds.
- These APIs are internal and may change. When a response format changes, first update the fixture with a real (anonymized) response, then the parser.
