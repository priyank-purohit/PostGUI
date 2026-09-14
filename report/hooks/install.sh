#!/bin/sh
# Install the report post-commit hook. Safe to re-run.
set -eu
repo=$(git rev-parse --show-toplevel)
src="$repo/report/hooks/post-commit"
dst="$(git rev-parse --git-path hooks)/post-commit"

if [ -e "$dst" ] && ! cmp -s "$src" "$dst"; then
  cp "$dst" "$dst.backup-$(date +%Y%m%d%H%M%S)"
  echo "existing hook backed up"
fi
mkdir -p "$(dirname "$dst")"
cp "$src" "$dst"
chmod +x "$dst"
echo "installed: $dst"
