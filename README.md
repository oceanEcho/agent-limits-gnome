# Agent Limits

A GNOME Shell extension that shows usage limits of AI coding agents (Codex, Cursor, OpenCode Go) in the Ubuntu top bar.

```
Cx 87%   Cu 7% · 6%   Go 100%
```

For agents whose windows are nested (Codex, OpenCode Go: hitting any window stops the agent) the panel shows the most constrained window. Cursor has two separate pools, Cursor models and other models, so both are shown. Each number has its own color reflecting usage: green, yellow (from 70% by default) and red (from 90%, or when a limit is exhausted).

There is also a compact **Rings** style: each agent is drawn as nested progress rings, one ring per limit window (outermost first), optionally followed by the same numbers. Codex currently has one ring, Cursor two, OpenCode Go three (5 hours, week, month).

Hovering an agent in either style shows a tooltip with every window, its usage and time until reset. Clicking the indicator opens a menu with details:

- every limit window of the agent (5 hours, week, month, billing period) with a progress bar;
- time until each window resets;
- a pace forecast: at the current rate of use, either the expected usage by the reset ("~40% by reset") or, highlighted, when the limit will run out ("runs out in ~3 d 11 h");
- plan, team spend limits and budgets;
- a link to the agent's usage page (click the agent name);
- "Refresh now" and "Settings" actions.

The tooltip shows the same forecast. The forecast assumes the rate since the window started stays the same, and is hidden during the first 3% of a window.

Desktop notifications are sent when a limit reaches the red threshold, when it runs out, and when it resets after heavy use (it was at least yellow or exhausted). The first poll after login only records the current state, so restarting the session does not repeat old notifications.

Data refreshes on a timer (every 60 seconds by default) and when the menu is opened if it is older than 30 seconds. If a request fails, the last received values are shown and marked as outdated.

## Requirements

- Ubuntu with GNOME Shell 50 (Wayland or X11).
- To build: Node.js, pnpm and `glib-compile-schemas` (package `libglib2.0-bin`).
- The agents you want to track, installed and signed in. Agents that are not installed are hidden from the panel.

## Data sources

| Agent | Source | Shown |
|-------|--------|-------|
| Codex | `chatgpt.com/backend-api/wham/usage` with the token from `~/.codex/auth.json`. If the API is unavailable, the latest `rate_limits` event from `~/.codex/sessions/**.jsonl` | 5-hour and weekly windows, credits |
| Cursor | `api2.cursor.sh`, `DashboardService/GetCurrentPeriodUsage` and `GetPlanInfo`, with the token from `~/.config/cursor/auth.json` (created by `agent login`) | included usage for the billing period: Cursor models and other models, team spend limit, plan |
| OpenCode Go | `opencode api GET /api/experimental/usage/limits`, the local OpenCode server; no token handling | 5-hour, weekly and monthly windows, OpenCode Console budgets |

Tokens are read locally on every poll and sent only to the API of the agent they belong to. The extension never logs or stores them.

## Installation

```sh
git clone git@github.com:oceanEcho/agent-limits-gnome.git
cd agent-limits-gnome
pnpm install
pnpm zip
gnome-extensions install --force agent-limits@oceanEcho.github.io.shell-extension.zip
```

Then log out and back in: on Wayland, GNOME Shell picks up new and changed extensions only at login. After that, enable the extension:

```sh
gnome-extensions enable agent-limits@oceanEcho.github.io
```

CI also builds the zip and publishes it as a build artifact.

For development, it is more convenient to symlink `dist/` instead; after each build, just log in again:

```sh
pnpm install-ext
```

## Settings

Open the preferences from the indicator menu or with `gnome-extensions prefs agent-limits@oceanEcho.github.io`:

- panel style: Text or Rings, and whether to show numbers next to the rings;
- polling interval (30 to 3600 seconds);
- yellow and red thresholds;
- notifications on or off;
- which agents to show.

## Development

```sh
pnpm typecheck   # type checks: extension code (GJS) and tests (Node)
pnpm test        # vitest: providers against fixtures and a fake context
pnpm build       # builds into dist/
pnpm probe       # runs all providers in gjs against real data, prints JSON
pnpm zip         # zip for gnome-extensions install
```

Extension logs: `journalctl -f -o cat /usr/bin/gnome-shell | grep agent-limits`.

To check loading without logging out, run a nested GNOME Shell:

```sh
dbus-run-session gnome-shell --devkit --wayland
```

The nested session window appears only when `mutter-devkit` is installed. Without it the shell runs windowless, but you can still query the extension state with `gnome-extensions info` inside the same `dbus-run-session`.

To see the panel without logging out, screenshot a headless shell running the installed extension (settings are throwaway and do not affect your session):

```sh
pnpm zip && gnome-extensions install --force agent-limits@oceanEcho.github.io.shell-extension.zip
pnpm preview rings /tmp/agent-limits-preview            # panel.png
pnpm preview rings /tmp/agent-limits-preview 1300 15    # also hover.png with the pointer at (1300, 15)
```

The virtual monitor is 1600x900; the indicator sits around x = 1250..1400.

### Layout

```
src/
  core/        types, polling with timeouts and caching, formatting, pace forecast, notification rules; no GI imports
  providers/   one module per agent
  io/gio.ts    ProviderContext implementation on Soup 3 and Gio
  ui/          progress ring icon (Cairo) and hover tooltip
  extension.ts panel indicator and menu
  prefs.ts     preferences window (Adw)
  cli.ts       debug run of all providers (pnpm probe)
static/        metadata.json, stylesheet.css, GSettings schema
tests/         vitest tests and anonymized API response fixtures
scripts/       build, packaging, installation, headless preview
```

### Adding an agent

1. Add the id to `AgentId` in `src/core/types.ts`.
2. Create `src/providers/<agent>.ts` exporting a `Provider`. It returns `AgentLimits` with one `LimitWindow` per limit window (set `separatePools` when the windows are independent quotas) and throws `ProviderError` with kind `not-installed`, `unauthorized` or `error` for expected failures. The provider talks to the outside world only through `ProviderContext`.
3. Register it in `src/providers/index.ts` and add the id to the `enabled-agents` default in the schema.
4. Add an anonymized fixture and tests in `tests/providers.test.ts`.

## License

MIT
