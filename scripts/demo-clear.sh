#!/usr/bin/env bash
# Deletes the demo workspace built by demo-repo.sh (its worktree included: it lives inside it).
#   scripts/demo-clear.sh [target]    (default: ../../git-weave-demo, outside a workspace holding this repo: its Git Weave would open the demo repositories)
set -euo pipefail

TARGET="${1:-$(cd "$(dirname "$0")/../../.." && pwd)/git-weave-demo}"
case "$TARGET" in */git-weave-demo*) ;; *) echo "refusing to delete $TARGET: its path must contain git-weave-demo" >&2; exit 1 ;; esac
if [ ! -d "$TARGET" ]; then
  echo "[demo] nothing to clear: $TARGET"
  exit 0
fi
# A VS Code window on the demo keeps writing in its .git while it is deleted: retry.
for attempt in 1 2 3 4 5; do
  rm -rf "$TARGET" 2>/dev/null && break
  [ "$attempt" = 5 ] && { echo "[demo] could not delete $TARGET: close the VS Code windows on it" >&2; exit 1; }
  sleep 1
done
echo "[demo] cleared $TARGET"
