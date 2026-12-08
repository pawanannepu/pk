#!/usr/bin/env bash
# Usage: total.sh <file.csv> <column name>
set -euo pipefail
file=$1
column=$2
awk -F, -v col="$column" '
NR == 1 {
	for (i = 1; i <= NF; i++) if ($i == col) idx = i
	if (!idx) { print "no column: " col > "/dev/stderr"; bad = 1; exit 1 }
	next
}
{ total += $idx }
END { if (!bad) printf "%d\n", total }
' "$file"
