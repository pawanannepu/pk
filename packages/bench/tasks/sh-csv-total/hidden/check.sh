#!/usr/bin/env bash
set -u
fail() { echo "FAIL: $1" >&2; exit 1; }
here=$(pwd)
[ -f "$here/total.sh" ] || fail "total.sh is missing"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
printf 'name,amount,qty\na,5,1\nb,-2,10\nc,100,0\n' > "$tmp/a.csv"
printf 'qty,amount\n' > "$tmp/empty.csv"
out=$(bash "$here/total.sh" "$tmp/a.csv" amount) || fail "amount exited non zero"
[ "$out" = "103" ] || fail "amount: expected 103, got '$out'"
out=$(bash "$here/total.sh" "$tmp/a.csv" qty) || fail "qty exited non zero"
[ "$out" = "11" ] || fail "qty: expected 11, got '$out'"
out=$(bash "$here/total.sh" "$tmp/empty.csv" amount) || fail "empty exited non zero"
[ "$out" = "0" ] || fail "empty: expected 0, got '$out'"
out=$(bash "$here/total.sh" "$here/sales.csv" units) || fail "sales exited non zero"
[ "$out" = "42" ] || fail "sales: expected 42, got '$out'"
out=$(bash "$here/total.sh" "$tmp/a.csv" nope 2>/dev/null)
code=$?
[ "$code" = "1" ] || fail "missing column: expected exit 1, got $code"
[ -z "$out" ] || fail "missing column: stdout should be empty"
err=$(bash "$here/total.sh" "$tmp/a.csv" nope 2>&1 >/dev/null)
[ -n "$err" ] || fail "missing column: expected a message on stderr"
echo ok
