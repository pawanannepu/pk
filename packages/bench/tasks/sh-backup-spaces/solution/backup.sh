#!/usr/bin/env bash
# Usage: backup.sh <source dir> <dest dir>
# Copies every regular file directly inside <source dir> into <dest dir>, adding ".bak" to its name.
# Folders inside <source dir> are skipped. <dest dir> is created when missing.
set -euo pipefail
src=$1
dest=$2
mkdir -p "$dest"
for path in "$src"/* "$src"/.[!.]*; do
	if [ -f "$path" ]; then
		cp "$path" "$dest/$(basename "$path").bak"
	fi
done
