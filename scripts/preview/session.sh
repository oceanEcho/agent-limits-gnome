#!/usr/bin/env bash
# Runs inside dbus-run-session; see preview.sh.
here=$(dirname "$(realpath "$0")")
out=$1

gnome-shell --headless --virtual-monitor 1600x900 > "$out/shell.log" 2>&1 &
pid=$!
# Let the shell start and the extension finish its first poll.
sleep 20
gnome-extensions info agent-limits@oceanEcho.github.io | grep State
gjs -m "$here/screenshot.js" panel "$out/panel.png"
if [[ -n "$2" ]]; then
    gjs -m "$here/screenshot.js" hover "$out/hover.png" "$2" "$3"
fi
kill "$pid"
wait "$pid"
