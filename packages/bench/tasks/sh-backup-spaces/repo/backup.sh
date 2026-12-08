#!/usr/bin/env bash
# Usage: backup.sh <source dir> <dest dir>
# Copies every regular file directly inside <source dir> into <dest dir>, adding ".bak" to its name.
# Folders inside <source dir> are skipped. <dest dir> is created when missing.
set -e
src=$1
dest=$2
mkdir -p $dest
for f in $(ls $src); do
	if [ -f $src/$f ]; then
		cp $src/$f $dest/$f.bak
	fi
done
