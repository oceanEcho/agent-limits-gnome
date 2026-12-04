#!/usr/bin/env bash
# End-to-end test in a headless GNOME Shell 50. Uses throwaway data and config
# directories, so the extension installed in your session is not touched.
# Run `pnpm zip` first (`pnpm test:shell` does).
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
uuid=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["uuid"])' "$root/static/metadata.json")
# gnome-extensions install moves the unpacked directory, which fails across file systems (tmpfs /tmp).
mkdir -p "$HOME/.cache"
work=$(mktemp -d "$HOME/.cache/agent-limits-test.XXXXXX")
[[ -n "${KEEP:-}" ]] && echo "work dir: $work" || trap 'rm -rf "$work"' EXIT

export XDG_DATA_HOME=$work/data XDG_CONFIG_HOME=$work/config GSETTINGS_BACKEND=keyfile
export AGENT_LIMITS_STATE_FILE=$work/state.json AGENT_LIMITS_UUID=$uuid AGENT_LIMITS_ROOT=$root
mkdir -p "$XDG_CONFIG_HOME/agent-limits"

gnome-extensions install --force "$root/$uuid.shell-extension.zip"
schemas="$XDG_DATA_HOME/gnome-shell/extensions/$uuid/schemas"
gsettings set org.gnome.shell enabled-extensions "['$uuid']"
gsettings set org.gnome.shell welcome-dialog-last-shown-version '999'
gsettings --schemadir "$schemas" set org.gnome.shell.extensions.agent-limits disabled-agents "['codex', 'cursor', 'opencode-go']"

dbus-run-session -- node "$root/tests/shell/e2e.mjs" "$work"
