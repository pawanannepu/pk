#!/usr/bin/env bash
set -u
fail() { echo "FAIL: $1" >&2; exit 1; }
here=$(pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/my src/sub folder"
printf 'one' > "$tmp/my src/a.txt"
printf 'two' > "$tmp/my src/two words.txt"
printf 'three' > "$tmp/my src/  lead.txt"
printf 'nested' > "$tmp/my src/sub folder/x.txt"
bash "$here/backup.sh" "$tmp/my src" "$tmp/my dest" || fail "backup.sh exited non zero"
[ "$(cat "$tmp/my dest/a.txt.bak" 2>/dev/null)" = "one" ] || fail "a.txt.bak"
[ "$(cat "$tmp/my dest/two words.txt.bak" 2>/dev/null)" = "two" ] || fail "two words.txt.bak"
[ "$(cat "$tmp/my dest/  lead.txt.bak" 2>/dev/null)" = "three" ] || fail "  lead.txt.bak"
[ ! -e "$tmp/my dest/sub folder.bak" ] || fail "folders must be skipped"
count=$(find "$tmp/my dest" -type f | wc -l | tr -d ' ')
[ "$count" = "3" ] || fail "expected 3 files, got $count"
mkdir "$tmp/empty"
bash "$here/backup.sh" "$tmp/empty" "$tmp/out" || fail "an empty folder should work"
[ -d "$tmp/out" ] || fail "dest should be created"
echo ok
