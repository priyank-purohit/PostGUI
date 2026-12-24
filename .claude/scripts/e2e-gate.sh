#!/usr/bin/env bash
# The end-to-end gate: builds this checkout and runs the Playwright suite against it, with
# no retries, one run at a time on this machine.
#
# Usage: .claude/scripts/e2e-gate.sh [playwright arguments]
#
#   .claude/scripts/e2e-gate.sh                     # before and after any change
#   .claude/scripts/e2e-gate.sh --repeat-each=5     # as well, for a change to effects,
#                                                   # lifecycles or request ordering
#
# Every checkout shares one database, and e2e/edit.spec.ts inserts, edits and deletes the
# same row of it, so two runs at once break each other whatever ports they use. That is why
# the lock is machine-wide rather than one per checkout.
#
# CI=1 turns a stray `test.only` into an error and writes playwright-report/. --retries=0
# cancels the retry that CI mode otherwise adds: here an intermittent failure is a finding.
#
# Exits with Playwright's own status, or 75 if the lock never came free.
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.."

LOCK=/tmp/postgui-e2e.lock
LOCK_WAIT=900
API_URL="http://127.0.0.1:3001"

# e2e/globalSetup.ts checks this too, but only after the wait for the lock and the build.
if ! curl -fsS -o /dev/null --max-time 5 "$API_URL/" 2>/dev/null; then
  echo "Nothing is answering at $API_URL. Start the backend with:" >&2
  echo "  .claude/scripts/backend.sh up" >&2
  exit 1
fi

echo "Taking $LOCK (waits up to ${LOCK_WAIT}s for another run to finish)"
run=(env CI=1 pnpm test:e2e --retries=0 "$@")
if command -v lockf >/dev/null; then                                  # macOS
  exec lockf -k -t "$LOCK_WAIT" "$LOCK" "${run[@]}"
else                                                                  # Linux
  exec flock -w "$LOCK_WAIT" -E 75 "$LOCK" "${run[@]}"
fi
