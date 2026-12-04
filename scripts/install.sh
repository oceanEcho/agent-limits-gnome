#!/usr/bin/env bash
# Links dist/ into the user extensions directory. Run `pnpm build` first.
set -euo pipefail

cd "$(dirname "$0")/.."
uuid=$(python3 -c 'import json; print(json.load(open("static/metadata.json"))["uuid"])')
target="$HOME/.local/share/gnome-shell/extensions/$uuid"

mkdir -p "$(dirname "$target")"
if [[ -e "$target" && ! -L "$target" ]]; then
    echo "$target exists and is not a symlink; remove it first" >&2
    exit 1
fi
ln -sfn "$PWD/dist" "$target"
echo "Linked $target -> $PWD/dist"

if gnome-extensions info "$uuid" >/dev/null 2>&1; then
    gnome-extensions enable "$uuid"
    echo "Enabled. After code changes, log out and back in (Wayland) to reload."
else
    echo "GNOME Shell has not seen the extension yet: log out and back in, then run"
    echo "  gnome-extensions enable $uuid"
fi
