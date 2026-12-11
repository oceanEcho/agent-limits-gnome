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

Then log out and back in once (on Wayland, GNOME Shell discovers new extensions only at login) and enable the extension:

```sh
gnome-extensions enable agent-limits@oceanEcho.github.io
```

CI also builds the zip and publishes it as a build artifact.

### Updating without logging out

`extension.js` is only a small loader. Everything else lives in `app.js`, which the loader reloads whenever the file changes. Updating is the same two commands, and the new version starts within a few seconds:

```sh
git pull && pnpm zip
gnome-extensions install --force agent-limits@oceanEcho.github.io.shell-extension.zip
```

If the new version fails to load, the previous one keeps running and a notification says so (details in the journal). The menu also has a "Reload extension" item.

| Change | Applies |
|--------|---------|
| Settings window | immediately |
| `~/.config/agent-limits/agents.json`, agent scripts, `style.css` | when the file is saved |
| Extension code, `app.css`, new settings keys | on the next update as above, no relogin |
| `extension.js` (the loader), `metadata.json` | after logging out and back in (rare; mentioned in release notes) |

For development, symlink `dist/` into the extensions directory once; after that every `pnpm build` reloads the running extension. Switching an existing installation to the symlink takes one "Reload extension" or one more build.

```sh
pnpm install-ext
```

## Settings

Open the preferences from the indicator menu or with `gnome-extensions prefs agent-limits@oceanEcho.github.io`:

- panel style: Text or Rings, and whether to show numbers next to the rings;
- polling interval (30 to 3600 seconds);
- yellow and red thresholds;
- notifications on or off;
- which agents to show, built-in and custom.

## Custom styles

`~/.config/agent-limits/style.css` is loaded after the extension's own stylesheet and applied on save. For example, wider spacing in the panel and different colors:

```css
.agent-limits-panel { spacing: 1em; }
.agent-limits-ok { color: #8ff0a4; }
.agent-limits-warn { color: #ffbe6f; }
.agent-limits-crit { color: #ff7b63; }
```

The class names are in [`static/app.css`](static/app.css). Ring colors are drawn with Cairo and follow the same levels, but not the CSS colors.

## Custom agents

Agents that are not built in, or built-in ones whose data source changed (a new subscription, a new API), can be added without touching the extension: list them in `~/.config/agent-limits/agents.json` and give each one a command that prints its usage as JSON. Changes to the file or the scripts apply as soon as they are saved.

```json
{
  "agents": [
    {
      "id": "claude-code",
      "title": "Claude Code",
      "short": "Cl",
      "command": ["~/.config/agent-limits/claude-code.sh"],
      "usageUrl": "https://claude.ai/settings/usage"
    }
  ]
}
```

| Field | |
|-------|-|
| `id` | lowercase letters, digits and dashes. Using `codex`, `cursor` or `opencode-go` replaces that built-in agent (then `title` and `short` may be omitted) |
| `title` | name in the tooltip and menu |
| `short` | tag shown in the panel in text style, two or three letters |
| `command` | program and arguments, run without a shell. A leading `~/` is expanded. Use absolute paths: GNOME Shell does not see the `PATH` of your terminal |
| `usageUrl` | optional, opened by clicking the agent name in the menu |

The command must finish within 15 seconds and print one JSON object to stdout:

```json
{
  "plan": "Max",
  "windows": [
    { "id": "session", "label": "5 hours", "percent": 42, "resetsAt": "2026-12-04T15:00:00Z", "durationSeconds": 18000, "limited": false },
    { "id": "week", "percent": 61, "resetsAt": 1796650000, "durationSeconds": 604800 }
  ],
  "separatePools": false,
  "notes": ["Extra usage: $3.10 of $20"]
}
```

- `windows` is required; each window needs `percent` (0..100, may go above 100 on overage). Everything else is optional.
- `resetsAt` is an ISO 8601 string or a Unix time in seconds or milliseconds. Without `resetsAt` and `durationSeconds` there is no reset time and no pace forecast.
- `label` defaults to a name derived from `durationSeconds` ("5 hours", "Week", "Month"); `limited` defaults to `percent >= 100`.
- `separatePools: true` means the windows are independent quotas, so the panel shows each of them instead of only the fullest one.
- On an expected failure, print `{"error": {"kind": "unauthorized", "message": "Run claude login"}}`. `kind` is `unauthorized` (the agent is signed out; old data is dropped), `not-installed` (the agent is hidden) or `error` (temporary; the last data stays, marked as outdated). A non-zero exit without such an object counts as `error`, with the last line of stderr as the message.
- If the command is still running after 15 seconds, the extension stops it and the child processes it started, and reports a timeout. A command ended by a signal is reported as killed by that signal.

`examples/` has a working demo: copy `demo-agent.sh` and `agents.json` from there into `~/.config/agent-limits/`. Problems with `agents.json` are listed in the Agents section of the preferences and in the Shell journal.

### Prompt for adding an agent

Paste this into the agent you want to track (or any coding agent), replacing the first line:

```text
Add <agent name, e.g. Claude Code with a Max subscription> to my "Agent Limits" GNOME Shell extension.

The extension runs a command per agent and shows the usage limits that command prints.
The exact formats are in the "Custom agents" section of README.md in the extension's
repository (github.com/oceanEcho/agent-limits-gnome, or a local clone of it).

1. Find out where this agent's usage limits come from on this machine: a CLI command, an
   HTTP API called with credentials the agent stores locally, or its local logs. Prefer
   sources that report percent used and reset time for each limit window (5 hours, week,
   month, billing period...). Show me what you found before writing code.
2. Write ~/.config/agent-limits/<id>.sh (or .py) that prints the JSON object described in
   the docs: one window per limit, with resetsAt and durationSeconds when known, and
   {"error": {...}} with kind "unauthorized" when the agent is signed out.
   - Read-only: never refresh, rewrite or copy credentials.
   - Never print tokens, cookies or account ids to stdout or stderr; send credentials only
     to the agent's own API.
   - Use absolute paths and set PATH inside the script; finish within 15 seconds.
3. Add an entry to ~/.config/agent-limits/agents.json, keeping existing entries. Create the
   file as {"agents": [...]} if it does not exist.
4. Run the script, check the output is valid JSON with plausible numbers, and compare them
   with the agent's own usage page or command.
```

The extension picks the agent up as soon as `agents.json` is saved. If the source stops working later (an API change, a new plan), ask an agent to fix the script the same way.

## Development

```sh
pnpm typecheck   # type checks: extension code (GJS) and tests (Node)
pnpm test        # vitest: core logic and providers against fixtures and a fake context
pnpm test:coverage  # the same with a coverage report and thresholds
pnpm test:gjs    # real GLib/Gio/Soup code (GioContext, directory watching) under gjs
pnpm test:shell  # end-to-end in a headless GNOME Shell 50: hot reload, live config, rollback
pnpm test:all    # everything above
pnpm build       # builds into dist/
pnpm probe       # runs all providers, including agents.json, in gjs against real data and prints JSON
pnpm probe cursor claude-code   # only the given agents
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

The virtual monitor is 1600x900; the indicator sits around x = 1250..1400. To include custom agents, point `AGENTS_DIR` at a directory with `agents.json` and the scripts it references: `AGENTS_DIR=~/.config/agent-limits pnpm preview rings /tmp/agent-limits-preview`.

### Layout

```
src/
  core/        types, polling with timeouts and caching, formatting, pace forecast, notification rules; no GI imports
  providers/   one module per agent
  io/gio.ts    ProviderContext implementation on Soup 3 and Gio
  io/watch.ts  debounced directory monitor
  ui/          progress ring icon (Cairo), hover tooltip, stylesheet loading
  extension.ts loader: imports app.js and reloads it when it changes
  host.ts      the contract between the loader and app.js
  app.ts       panel indicator, menu, notifications, config watching
  prefs.ts     preferences window (Adw)
  cli.ts       debug run of all providers (pnpm probe)
static/        metadata.json, app.css, GSettings schema
examples/      demo custom agent: agents.json and a script
tests/         vitest tests and anonymized API response fixtures
  gjs/         tests run under gjs (pnpm test:gjs)
  shell/       headless GNOME Shell end-to-end test (pnpm test:shell)
scripts/       build, packaging, installation, headless preview
```

### Adding a built-in agent

Most agents are better added through `agents.json` (see [Custom agents](#custom-agents)). Build one in when it is worth shipping to everyone:

1. Create `src/providers/<agent>.ts` exporting a `Provider`. It returns `AgentLimits` with one `LimitWindow` per limit window (set `separatePools` when the windows are independent quotas) and throws `ProviderError` with kind `not-installed`, `unauthorized` or `error` for expected failures. The provider talks to the outside world only through `ProviderContext`.
2. Register it in `src/providers/index.ts`.
3. Add an anonymized fixture and tests in `tests/providers.test.ts`.

## License

MIT
