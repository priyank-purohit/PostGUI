#!/usr/bin/env bash
# Control the Vite dev server for browser testing.
#
# Usage: .claude/scripts/devserver.sh {start|stop|restart|status|wait|mark|wait-compile|logs}
#
# Batch 2 replaced Create React App with Vite, and with it the two environment flags this
# script used to need. `CI=true` is gone (that worked around react-scripts 3.x closing the
# dev server when stdin ended, which fired immediately when started detached) and so is
# NODE_OPTIONS=--openssl-legacy-provider (webpack 4 hashed with MD4, which OpenSSL 3
# refuses). Vite needs neither.
#
# Port, host and strictPort live in vite.config.ts, not here, so `pnpm dev` and this
# script cannot drift apart.
set -euo pipefail

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
self="$script_dir/$(basename -- "${BASH_SOURCE[0]}")"   # absolute: $0 breaks after the cd
repo_root=$(cd -- "$script_dir/../.." && pwd)
cd "$repo_root"

PORT=${PORT:-8771}
URL="http://127.0.0.1:${PORT}"
run_dir="$repo_root/.claude/.run"
pid_file="$run_dir/devserver.pid"
log_file="$run_dir/devserver.log"

mkdir -p "$run_dir"

is_up() { curl -fsS -o /dev/null --max-time 3 "$URL" 2>/dev/null; }

wait_up() {
  local deadline=$(( SECONDS + ${1:-180} ))
  while (( SECONDS < deadline )); do
    is_up && return 0
    # Bail out early if the server died instead of burning the whole timeout.
    if [[ -f $pid_file ]] && ! kill -0 "$(cat "$pid_file")" 2>/dev/null; then
      echo "dev server process exited; last 30 log lines:" >&2
      tail -30 "$log_file" >&2 || true
      return 1
    fi
    sleep 1
  done
  echo "timed out after ${1:-180}s waiting for $URL" >&2
  tail -30 "$log_file" >&2 || true
  return 1
}

# What counts as "this edit has been processed".
#
# Vite has no build step to wait on -- it transforms each module when the browser asks for
# it -- so there is no equivalent of webpack's "Compiled successfully!". What it does print
# is the HMR decision for every file the watcher sees change:
#
#   22:27:29 [vite] (client) hmr update /src/components/Help.js
#   22:27:31 [vite] page reload src/index.js
#
# and, when a module fails to transform:
#
#   22:27:31 [vite] Internal server error: Transform failed with 1 error: ...
#   22:27:31 [vite] Pre-transform error: ...
#
# Those four are the markers. Unlike the CRA version of this script, a marker here means
# the edit really was processed -- the old one had to accept "Files successfully emitted"
# because CRA's typecheck worker died and "Compiled" often never printed at all.
#
# Vite still does not type-check, by design rather than by breakage: run `pnpm typecheck`.
compile_marker_after() {
  local from=${1:-0}
  awk -v from="$from" '
    NR > from && /\[vite\] (\(client\) )?(hmr update|page reload|Internal server error|Pre-transform error)/ {
      print NR": "$0; found=1
    }
    END { exit found ? 0 : 1 }' "$log_file" 2>/dev/null
}

wait_compile() {
  local from=${1:-0} deadline=$(( SECONDS + ${2:-180} ))
  while (( SECONDS < deadline )); do
    if compile_marker_after "$from" >/dev/null; then
      compile_marker_after "$from" | tail -1
      compile_marker_after "$from" | tail -1 | grep -qE 'Internal server error|Pre-transform error' && return 1
      return 0
    fi
    sleep 1
  done
  echo "timed out after ${2:-180}s waiting for a rebuild past line $from" >&2
  tail -30 "$log_file" >&2 || true
  return 1
}

case "${1:-start}" in
  start)
    if is_up; then
      echo "already running at $URL"
      exit 0
    fi
    [[ -d node_modules ]] || { echo "node_modules missing - run: pnpm install" >&2; exit 1; }

    : > "$log_file"
    # --clearScreen false keeps the banner and every later line in the log file; without
    # it Vite rewrites the terminal and the log is unreadable.
    BROWSER=none nohup ./node_modules/.bin/vite --clearScreen false >>"$log_file" 2>&1 &
    echo $! > "$pid_file"

    wait_up 180
    echo "dev server up at $URL (pid $(cat "$pid_file"), log $log_file)"
    exit 0
    ;;

  stop)
    if [[ -f $pid_file ]]; then
      kill "$(cat "$pid_file")" 2>/dev/null || true
      rm -f "$pid_file"
    fi
    # Make sure nothing is left holding the port.
    while read -r pid; do kill "$pid" 2>/dev/null || true; done < <(lsof -ti "tcp:${PORT}" 2>/dev/null)
    echo "stopped"
    ;;

  restart)
    "$self" stop
    "$self" start
    ;;

  status)
    if is_up; then echo "up   $URL"; else echo "down $URL"; fi
    ;;

  wait)
    wait_up "${2:-180}" && echo "up $URL"
    ;;

  mark)
    # Print the current log length. Capture this before editing source, then pass it
    # to `wait-compile` to block until THAT edit has been processed and hot-reloaded.
    wc -l < "$log_file" | tr -d ' '
    ;;

  wait-compile)
    wait_compile "${2:-0}" "${3:-180}"
    ;;

  logs)
    tail -"${2:-40}" "$log_file"
    ;;

  *)
    echo "usage: $self {start|stop|restart|status|wait|mark|wait-compile|logs}" >&2
    exit 2
    ;;
esac
