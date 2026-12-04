# Agent Limits

GNOME Shell extension that shows usage limits of AI coding agents in the top bar:

```
Cx 87%   Cu 6%   Go 100%
```

Each number is the most constrained limit window of the agent; the color turns yellow and red at configurable thresholds (70% and 90% by default), and an exhausted window is always red. The dropdown lists every window with a progress bar and time until reset, plus links to each agent's usage page.

| Agent | Source | Windows |
|-------|--------|---------|
| Codex | `chatgpt.com/backend-api/wham/usage` with the token from `~/.codex/auth.json`; falls back to the latest `rate_limits` event in `~/.codex/sessions` | 5 hours / week |
| Cursor | `api2.cursor.sh` `DashboardService/GetCurrentPeriodUsage` and `GetPlanInfo` with the token from `~/.config/cursor/auth.json` (`agent login`) | billing period: total, Auto, API; team spend limit |
| OpenCode Go | `opencode api GET /api/experimental/usage/limits` (local OpenCode server, no token handling) | 5 hours / week / month, Console budgets |

Tokens are read locally on every poll and sent only to the agent's own API. They are never logged or stored.

Requires GNOME Shell 50.

## Install

```sh
pnpm install
pnpm install-ext
```

`install-ext` builds into `dist/` and symlinks it to `~/.local/share/gnome-shell/extensions/agent-limits@oceanEcho.github.io`. On Wayland, GNOME Shell picks up a new or changed extension only after logging out and back in; then:

```sh
gnome-extensions enable agent-limits@oceanEcho.github.io
```

To install a standalone copy instead of the symlink:

```sh
pnpm zip
gnome-extensions install --force agent-limits@oceanEcho.github.io.shell-extension.zip
```

CI publishes the same zip as a build artifact.

## Development

```sh
pnpm typecheck   # extension (GJS types) and tests (Node types)
pnpm test        # vitest, providers run against fixtures and a fake context
pnpm probe       # runs all providers in gjs against real data and prints JSON
```

Try the extension without relogging in a nested shell:

```sh
dbus-run-session gnome-shell --devkit --wayland
```

Logs: `journalctl -f -o cat /usr/bin/gnome-shell`.

### Layout

- `src/core` – types, the poller (parallel polling, timeouts, last good result), formatting. No GI imports.
- `src/providers` – one module per agent. Providers talk to the world only through `ProviderContext` (`src/core/io.ts`).
- `src/io/gio.ts` – `ProviderContext` on Soup 3 and Gio.
- `src/extension.ts`, `src/prefs.ts` – panel indicator and preferences.

### Adding an agent

1. Add the id to `AgentId` in `src/core/types.ts`.
2. Create `src/providers/<agent>.ts` exporting a `Provider`: return `AgentLimits` with one `LimitWindow` per limit, and throw `ProviderError` with `not-installed`, `unauthorized` or `error`.
3. Register it in `src/providers/index.ts` and add the id to the `enabled-agents` default in the schema.
4. Add a fixture and tests in `tests/providers.test.ts`.
