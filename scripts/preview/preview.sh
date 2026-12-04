#!/usr/bin/env bash
# Screenshots the top bar of a headless GNOME Shell running the installed extension,
# with throwaway settings that do not touch the user's session.
#
# Usage: scripts/preview/preview.sh <text|rings> <out-dir> [hover-x hover-y]
#   <out-dir>/panel.png  the top bar
#   <out-dir>/hover.png  the whole screen with the pointer at (hover-x, hover-y), if given
# Set AGENTS_DIR to a directory to use it as ~/.config/agent-limits (agents.json and scripts).
set -euo pipefail

style=$1
out=$(realpath "$2")
here=$(dirname "$(realpath "$0")")
uuid=agent-limits@oceanEcho.github.io
schemas="$HOME/.local/share/gnome-shell/extensions/$uuid/schemas"

mkdir -p "$out"
cfg=$(mktemp -d)
trap 'rm -rf "$cfg"' EXIT
# The OpenCode CLI finds its background service through its config directory.
[[ -d "$HOME/.config/opencode" ]] && ln -s "$HOME/.config/opencode" "$cfg/opencode"
[[ -n "${AGENTS_DIR:-}" ]] && ln -s "$(realpath "$AGENTS_DIR")" "$cfg/agent-limits"

export XDG_CONFIG_HOME=$cfg GSETTINGS_BACKEND=keyfile
gsettings set org.gnome.shell enabled-extensions "['$uuid']"
gsettings set org.gnome.shell welcome-dialog-last-shown-version '999'
gsettings --schemadir "$schemas" set org.gnome.shell.extensions.agent-limits panel-style "$style"

dbus-run-session -- "$here/session.sh" "$out" "${3:-}" "${4:-}" 2>/dev/null
grep -iE 'agent-limits|JS ERROR' "$out/shell.log" || true
