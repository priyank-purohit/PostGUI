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
# script cannot drift apart. POSTGUI_PORT overrides the port for both; it is exported below
# so that Vite binds the port this script then probes:
#
#   POSTGUI_PORT=8772 .claude/scripts/devserver.sh start
#
# Several checkouts of this repository run on one machine, so this script only ever touches
# the server it started itself. `start` will not hand you somebody else's server, and
# `stop` will not kill one.
set -euo pipefail

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
self="$script_dir/$(basename -- "${BASH_SOURCE[0]}")"   # absolute: $0 breaks after the cd
repo_root=$(cd -- "$script_dir/../.." && pwd -P)       # physical: compared with lsof's
cd "$repo_root"

export POSTGUI_PORT=${POSTGUI_PORT:-8771}
PORT=$POSTGUI_PORT
URL="http://127.0.0.1:${PORT}"
run_dir="$repo_root/.claude/.run"
pid_file="$run_dir/devserver.pid"
log_file="$run_dir/devserver.log"

mkdir -p "$run_dir"

is_up() { curl -fsS -o /dev/null --max-time 3 "$URL" 2>/dev/null; }

# The working directory of a process, which is what says whose server it is.
cwd_of() { lsof -a -p "$1" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p' || true; }

# The pid of this checkout's dev server, or nothing. The pid file outlives a reboot and pids
# are reused, so a live process only counts when it is running in this checkout.
own_pid() {
  local pid
  pid=$(cat "$pid_file" 2>/dev/null) || return 0
  if [[ -n $pid && $(cwd_of "$pid") == "$repo_root" ]]; then echo "$pid"; fi
}

# Is this pid the one listening on the port?
owns_port() { lsof -nP -a -p "$1" -i "tcp:${PORT}" -sTCP:LISTEN >/dev/null 2>&1; }

# Describes whoever is listening on the port, or prints nothing when it is free.
port_holder() {
  local pid
  pid=$(lsof -nP -t -i "tcp:${PORT}" -sTCP:LISTEN 2>/dev/null | head -1) || true
  if [[ -n $pid ]]; then
    echo "pid $pid, running in $(cwd_of "$pid")"
  elif is_up; then
    echo "a process lsof cannot see"
  fi
}

wait_up() {
  local deadline=$(( SECONDS + ${1:-180} ))
  while (( SECONDS < deadline )); do
    # With a pid file, only that process answering counts: somebody else can take the port
    # between `start` finding it free and Vite binding it.
    if is_up && { [[ ! -f $pid_file ]] || owns_port "$(cat "$pid_file")"; }; then
      return 0
    fi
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
    own=$(own_pid)
    if [[ -n $own ]]; then
      if owns_port "$own"; then
        echo "already running at $URL (pid $own)"
        exit 0
      fi
      echo "this checkout already has a dev server (pid $own), but not on port $PORT." >&2
      echo "Stop it first: $self stop" >&2
      exit 1
    fi
    holder=$(port_holder)
    if [[ -n $holder ]]; then
      echo "port $PORT is in use by $holder" >&2
      echo "This script did not start it, so it will neither use it nor stop it." >&2
      echo "For a second server: POSTGUI_PORT=<free port> $self start" >&2
      exit 1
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
    own=$(own_pid)
    if [[ -n $own ]]; then
      kill "$own" 2>/dev/null || true
      # Wait for it to go, or the `start` in `restart` finds the port still taken.
      for _ in $(seq 1 50); do kill -0 "$own" 2>/dev/null || break; sleep 0.2; done
      if kill -0 "$own" 2>/dev/null; then
        echo "pid $own did not exit within 10s of SIGTERM" >&2
        exit 1
      fi
      echo "stopped (pid $own)"
    else
      echo "nothing to stop: this checkout has no dev server running"
    fi
    rm -f "$pid_file"
    holder=$(port_holder)
    if [[ -n $holder ]]; then echo "port $PORT is still in use by $holder; left alone"; fi
    ;;

  restart)
    "$self" stop
    "$self" start
    ;;

  status)
    own=$(own_pid)
    holder=$(port_holder)
    if [[ -n $own ]] && owns_port "$own"; then
      echo "up   $URL (pid $own)"
    elif [[ -n $holder ]]; then
      echo "down $URL (the port is in use by $holder)"
    else
      echo "down $URL"
    fi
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
