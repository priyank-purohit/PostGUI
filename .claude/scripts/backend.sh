#!/usr/bin/env bash
# Local dev backend for PostGUI: PostgreSQL + PostgREST + pagila sample data.
# Usage: .claude/scripts/backend.sh {up|down|restart|reset|status|wait|logs|psql|creds}
#
# There is one stack per machine, not one per checkout: the project name, the container
# names and the ports are all fixed, so every worktree of this repository talks to the same
# PostgreSQL and PostgREST.
#
#   up       starts the stack, or leaves a running one exactly as it is. It never recreates
#            a container, so it is safe while somebody else's tests are running.
#   down     removes the containers, for everybody. The data stays.
#   restart  down, then up. This is how an edit to docker-compose.yml takes effect, and how
#            to recover when the checkout that created the containers has been deleted.
#   reset    restart, and the data is dropped and rebuilt from sql/.
set -euo pipefail

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
self="$script_dir/$(basename -- "${BASH_SOURCE[0]}")"   # absolute: $0 breaks after cd
repo_root=$(cd -- "$script_dir/../.." && pwd)
backend_dir="$repo_root/.claude/backend"
sql_dir="$backend_dir/sql"

API_URL="http://127.0.0.1:3001"
PG_PORT=5434
PAGILA_REF="${PAGILA_REF:-23f7fe7a1e9f}"   # pinned: master needs pgvector + PG18 uuidv7()
PAGILA_BASE="https://raw.githubusercontent.com/devrimgunduz/pagila/$PAGILA_REF"

dc() { docker compose --project-directory "$backend_dir" -f "$backend_dir/docker-compose.yml" "$@"; }

need_docker() {
  if docker info >/dev/null 2>&1; then return 0; fi
  # Docker Desktop is a macOS thing. On Linux -- a CI runner, say -- the daemon is either
  # already there or it is not, and `open` does not exist, so say so rather than failing
  # with "command not found".
  if [[ $(uname -s) != Darwin ]]; then
    echo "ERROR: the Docker daemon is not answering." >&2
    return 1
  fi
  echo "Docker is not running; starting Docker Desktop..."
  open -a Docker
  for _ in $(seq 1 90); do
    docker info >/dev/null 2>&1 && { echo "Docker is up."; return 0; }
    sleep 2
  done
  echo "ERROR: Docker did not become ready in 180s." >&2
  return 1
}

fetch_pagila() {
  # Sample data is ~3MB; it is gitignored and fetched on first use.
  local schema="$sql_dir/10-pagila-schema.sql" data="$sql_dir/11-pagila-data.sql"
  if [[ -s $schema && -s $data ]]; then return 0; fi
  echo "Fetching pagila sample database..."
  curl -fsSL "$PAGILA_BASE/pagila-schema.sql" -o "$schema.tmp" && mv "$schema.tmp" "$schema"
  curl -fsSL "$PAGILA_BASE/pagila-data.sql"   -o "$data.tmp"   && mv "$data.tmp"   "$data"
  echo "  schema: $(wc -c <"$schema" | tr -d ' ') bytes, data: $(wc -c <"$data" | tr -d ' ') bytes"
}

# The compose directory the existing containers were created from; empty when there are none.
stack_owner() {
  docker inspect postgui-db \
    --format '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' 2>/dev/null || true
}

api_ready() { curl -fsS -o /dev/null --max-time 3 "$API_URL/" 2>/dev/null; }

wait_api() {
  local timeout=${1:-180}
  for _ in $(seq 1 "$timeout"); do
    api_ready && { echo "PostgREST ready at $API_URL"; return 0; }
    sleep 1
  done
  echo "ERROR: PostgREST not ready after ${timeout}s. Try: $self logs" >&2
  return 1
}

case "${1:-}" in
  up)
    need_docker
    owner=$(stack_owner)
    if [[ -z $owner ]]; then
      fetch_pagila
    elif [[ $owner != "$backend_dir" ]]; then
      echo "Using the existing stack, which was created from $owner"
    fi
    # --no-recreate: the compose file bind-mounts ./sql, so that directory's absolute path
    # is part of the hash Compose compares. From a second worktree a plain `up -d` sees a
    # changed service and recreates the database container, dropping every open connection.
    dc up -d --no-recreate
    # First boot runs initdb + loads pagila; that is the slow path.
    wait_api 240
    "$self" status
    ;;
  down)    need_docker; dc down ;;
  restart) "$self" down; "$self" up ;;
  reset)
    need_docker
    echo "Dropping the postgui volume and re-initialising from SQL..."
    dc down -v
    "$self" up
    ;;
  status)
    if ! docker info >/dev/null 2>&1; then echo "docker: not running"; exit 1; fi
    dc ps --format 'table {{.Service}}\t{{.Status}}\t{{.Ports}}' 2>/dev/null || true
    printf 'postgrest   %s  ' "$API_URL"
    api_ready && echo "UP" || echo "DOWN"
    printf 'postgres    127.0.0.1:%s  ' "$PG_PORT"
    (docker exec postgui-db pg_isready -U postgres -d postgui >/dev/null 2>&1 && echo "UP") || echo "DOWN"
    ;;
  wait) need_docker; wait_api "${2:-180}" ;;
  logs) need_docker; shift; dc logs "${@:---tail=80}" ;;
  psql) need_docker; docker exec -it postgui-db psql -U postgres -d postgui ;;
  creds)
    cat <<EOF
PostgREST : $API_URL          (matches src/data/config.json)
Postgres  : 127.0.0.1:$PG_PORT  db=postgui user=postgres pass=postgres
Login     : admin@postgui.local / postgui   (edituser - can edit rows)
            read@postgui.local  / postgui   (readuser - read only)
EOF
    ;;
  *)
    echo "usage: $(basename "$self") {up|down|restart|reset|status|wait|logs|psql|creds}" >&2
    exit 2
    ;;
esac
