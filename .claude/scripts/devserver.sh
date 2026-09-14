#!/usr/bin/env bash
# Control the Create React App dev server for browser testing.
#
# Usage: .claude/scripts/devserver.sh {start|stop|restart|status|wait|mark|wait-compile|logs}
#
# Two non-obvious flags are required to run this 2019-era toolchain on a modern Node:
#
#   CI=true   react-scripts 3.x registers `process.stdin.on('end')` -> devServer.close().
#             When started detached (no TTY on stdin) that fires immediately and the
#             server exits with code 0 having printed only "Starting the development
#             server...". CI=true skips that handler. It does NOT turn warnings into
#             errors here; that only applies to `react-scripts build`.
#
#   NODE_OPTIONS=--openssl-legacy-provider
#             webpack 4 hashes with MD4, which OpenSSL 3 (Node 17+) refuses by default.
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

# HTTP 200 is not proof the app built: webpack-dev-server serves public/ before the
# bundle is ready. The log is the authoritative signal.
#
# "Files successfully emitted" counts as ready, not just "Compiled successfully!".
# CRA 3.x runs fork-ts-checker-webpack-plugin in a worker that dies on modern Node, so
# after the first couple of rebuilds the typecheck result never arrives and the
# "Compiled" line is never printed - the build sits at "waiting for typecheck
# results..." forever. The bundle is emitted and hot-reloaded regardless, so waiting on
# "Compiled" alone would hang on a build that already shipped.
#
# Consequence: the dev server does NOT report type errors. Run `npx tsc --noEmit`
# separately for those.
compile_marker_after() {
  local from=${1:-0}
  awk -v from="$from" 'NR > from && /^(Compiled|Failed to compile|Files successfully emitted)/ { print NR": "$0; found=1 }
                       END { exit found ? 0 : 1 }' "$log_file" 2>/dev/null
}

wait_compile() {
  local from=${1:-0} deadline=$(( SECONDS + ${2:-180} ))
  while (( SECONDS < deadline )); do
    if compile_marker_after "$from" >/dev/null; then
      compile_marker_after "$from" | tail -1
      compile_marker_after "$from" | tail -1 | grep -q 'Failed to compile' && return 1
      return 0
    fi
    sleep 1
  done
  echo "timed out after ${2:-180}s waiting for a compile past line $from" >&2
  tail -30 "$log_file" >&2 || true
  return 1
}

case "${1:-start}" in
  start)
    if is_up; then
      echo "already running at $URL"
      exit 0
    fi
    [[ -d node_modules ]] || { echo "node_modules missing - run: npm install --legacy-peer-deps" >&2; exit 1; }

    : > "$log_file"
    CI=true BROWSER=none PORT="$PORT" NODE_OPTIONS=--openssl-legacy-provider \
      nohup ./node_modules/.bin/react-scripts start >>"$log_file" 2>&1 &
    echo $! > "$pid_file"

    wait_up 180
    wait_compile 0 180 || exit 1
    echo "dev server up at $URL (pid $(cat "$pid_file"), log $log_file)"
    exit 0
    ;;

  stop)
    if [[ -f $pid_file ]]; then
      kill "$(cat "$pid_file")" 2>/dev/null || true
      rm -f "$pid_file"
    fi
    # react-scripts forks; make sure nothing is left holding the port.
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
    # to `wait-compile` to block until THAT edit has been rebuilt and hot-reloaded.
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
