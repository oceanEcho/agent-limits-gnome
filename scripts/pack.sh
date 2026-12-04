#!/usr/bin/env bash
# Zips dist/ into an installable <uuid>.shell-extension.zip.
set -euo pipefail

cd "$(dirname "$0")/.."
uuid=$(python3 -c 'import json; print(json.load(open("static/metadata.json"))["uuid"])')
out="$PWD/$uuid.shell-extension.zip"

rm -f "$out"
(cd dist && zip -qr "$out" .)
echo "$out"
