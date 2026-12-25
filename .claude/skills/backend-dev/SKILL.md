---
name: backend-dev
description: Start, stop, reset and inspect the local PostGUI backend — PostgreSQL plus PostgREST, seeded with the pagila DVD-rental sample database. Use whenever work needs real data in the UI, the schema tree, foreign-key chips, the query builder, row editing, or login, instead of the empty offline state.
---

# Local backend (PostgreSQL + PostgREST)

PostGUI is only a front end. Without a backend the UI loads but the schema tree is empty
and a "Cannot reach the database at http://localhost:3001/" toast appears. That is the
expected *offline* state — not a bug. Start this stack whenever you need real data.

## Commands

```bash
.claude/scripts/backend.sh up        # start (auto-starts Docker Desktop, fetches pagila)
.claude/scripts/backend.sh status    # container state + endpoint probes
.claude/scripts/backend.sh down      # remove the containers, keep the data
.claude/scripts/backend.sh restart   # down, then up: applies an edit to docker-compose.yml
.claude/scripts/backend.sh reset     # DROP the volume and re-run all init SQL
.claude/scripts/backend.sh logs      # compose logs (add -f to follow)
.claude/scripts/backend.sh psql      # interactive psql
.claude/scripts/backend.sh creds     # print URLs and login credentials
```

`up` is idempotent. **First run takes a few minutes** — it pulls two images, runs initdb,
and loads ~3MB of pagila data. Later runs take seconds. `up` does not return until
PostgREST answers, so it is safe to chain.

**One stack per machine, shared by every worktree.** The container names, the ports and the
volume are fixed, so a worktree does not get a backend of its own. `up` never recreates a
container and is safe at any time, from any checkout. `down`, `restart` and `reset` take the
stack away from everybody: check that no other work is using it first.

## What you get

| | |
|---|---|
| PostgREST | **v16.3** on `http://127.0.0.1:3001` — already what `src/data/config.json` points at |
| Postgres | **18-alpine** on `127.0.0.1:5434`, db `postgui`, `postgres`/`postgres` |
| Data | pagila: ~15 tables, real FKs and PKs (film, actor, customer, rental, payment), plus `change_log` |
| Login (edit) | `admin@postgui.local` / `postgui` |
| Login (read) | `read@postgui.local` / `postgui` |

**The PostgREST version is pinned in `.claude/backend/docker-compose.yml`.** Batch 4a moved
it from v12.2.3 to v16.3, the latest stable, and re-verified the whole contract against it:
`login()` (both the bare-object and the one-element-array wire shapes), `foreign_keys()` =
36, `primary_keys()` = 70, `Range`-header pagination, and both `Prefer: count=` modes are
all unchanged. (`primary_keys()` is **71** since batch 11 added the `change_log` table;
see below.) From v14 onward PostgREST only publishes even-numbered majors; v14 is the
maintained older line, v16 the current one.

**Do not downgrade below PostgREST 9 against this stack.** PostgREST 8 and earlier set each
request header as its own PostgreSQL GUC named `request.header.<name>`, and PostgreSQL 14
tightened custom-parameter naming to reject the hyphens those names contain. PostgREST 8.0.0
starts and connects to PostgreSQL 18 happily, then fails *every* request that carries a
hyphenated header — `User-Agent` included, so every browser and every `curl` — with:

```
HTTP 400  {"code":"42602","message":"invalid configuration parameter name \"request.header.user-agent\"",
           "details":"Custom parameter names must be two or more simple identifiers separated by dots."}
```

Batch 4a measured this against a throwaway container.

**Port 5434 is deliberate.** This Mac's d1g1t stacks bind 5432; using the default would
make the two collide. PostgREST must stay on 3001 because `config.json` hardcodes it.

## Verifying it works

```bash
curl -s http://127.0.0.1:3001/ | head -c 200                 # OpenAPI spec
curl -s "http://127.0.0.1:3001/actor?limit=2"                 # table read
curl -s http://127.0.0.1:3001/rpc/foreign_keys | head -c 200  # FK chips in left pane
curl -s http://127.0.0.1:3001/rpc/primary_keys | head -c 200  # enables the edit feature
curl -s -X POST http://127.0.0.1:3001/rpc/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@postgui.local","pass":"postgui"}'       # -> {token}
```

In the UI: tables appear in the left pane, FK chips render, and Login accepts the
credentials above. Pair with the **`browser-test`** skill to screenshot before/after.

## How the database is built

`.claude/backend/sql/` is mounted at `/docker-entrypoint-initdb.d`, so files run **once**,
in filename order, on first boot only. The repository's `scripts/` is mounted beside it. To
re-run either after editing, use `reset`.

| File | Purpose |
|---|---|
| `10/11-pagila-*.sql` | sample schema + data (fetched, gitignored) |
| `20-scripts.sh` | runs `scripts/`, in the README's order, with its placeholders filled in |
| `30-sample.sql` | this database's two logins, and reading without logging in |

**The shipped scripts are not copied, on purpose.** Until December 2026 `sql/` held an edited
copy of them. It granted `authenticator` the two roles `Authentication.sql` had forgotten, and
its `login()` sent a `tokenExpiry` that the shipped one does not, so everything worked here and
an installation made from the README could not log in. Put a fix in `scripts/`; put only what is
about the sample in `30-sample.sql`.

A cold `reset` is therefore an end-to-end test of the shipped scripts:
`curl -s http://127.0.0.1:3001/rpc/primary_keys` must list **71** tables, not `[]` — 70
pagila tables plus `change_log`. PostgREST's own settings are the compose file's, so the
README's `db.conf` is tested by `e2e/shipped-setup.spec.ts` instead.

Also pinned: **pagila is fetched at commit `23f7fe7a1e9f`**, the last revision before it
started requiring `pgvector` and PostgreSQL 18's `uuidv7()`. Override with `PAGILA_REF=...`

## The `change_log` table (added in batch 11)

`scripts/CREATE TABLE change_log.sql` has shipped in this repo since 2018 and `sql/` never
applied it, so `DataTable.postReqToChangeLog` — which POSTs the audit row from inside the
PATCH's `.then()` — got a 404 and the snackbar read **"Error committing CHANGE LOG!"** after
every *successful* write. Batches 4a–10 left it that way because the numbers moved; batch 11
applied the script and moved them. Measured on a cold `reset`:

| | before | after |
|---|---|---|
| `GET /rpc/primary_keys` | 70 | **71** |
| `GET /rpc/foreign_keys` | 36 | 36 (`change_log` has no FKs) |
| `GET /` — **anonymous** `definitions` | 23 | **23** |
| `GET /` — `Authorization: Bearer <edituser>` `definitions` | 23 | **24** |
| `POST /change_log` as edituser | `404` | **`201`** |

**The anonymous document is unchanged, and that is the shipped script's doing, not an
oversight.** It grants `change_log` to `edituser` only (`SELECT, INSERT` — an audit table
you can append to and read but not rewrite) and revokes everything else, so `anon` and
`readuser` cannot see it and PostgREST leaves it out of their OpenAPI document. The table
therefore appears in the schema tree when you log in with edit rights and not before.
`DbSchema` has special-cased it as a first-table candidate since 2019, so it is never the
table the app auto-selects.

It is created *after* `CREATE ROLE.sql` for that reason: that script hands edituser full DML on
every table there is, and creating the audit table first would let the blanket grant re-widen it.

## A stale warning, now retired

Earlier revisions of this file warned that **`GET /` lands on a white screen** against this
stack: pagila's `film.special_features` is `text[]`, PostgREST types it `"array"` in the
OpenAPI document, `lib.getQBFilters` passed that string through unmapped, and
jQuery-QueryBuilder threw `ConfigError: Invalid type "array"`, which took down the React
tree — and `film` is the first key in `definitions` on a fresh `reset`.

Batch 7 replaced the query builder and made the type mapping total (`getQueryFields` in
`src/utils/library.ts`; `src/utils/library.test.ts` pins it), so `/` renders. The warning is
kept here only so that a reader who meets it in an older batch report knows it was fixed
rather than forgotten.

## Troubleshooting

- **Port 5432 conflict** — can't happen by design, but if a d1g1t stack is up and
  something still collides, check `docker ps` for a stray `develop-*` / `v60-*` container.
- **`up` hangs on first run** — it is loading pagila. Watch with `logs -f`.
- **Schema tree still empty** — confirm `config.json` `url` is `http://localhost:3001`.
- **Edited a file in `sql/` or `scripts/` and nothing changed** — initdb only runs on an empty volume.
  Use `reset`.
- **Edited `docker-compose.yml` and nothing changed** — `up` leaves existing containers as
  they are. Use `restart`.
- **The end-to-end suite says the first ten `actor` rows are not 1 to 10** — somebody updated
  one of them, which moves it. Run the `CLUSTER` command in the message.
- **Login fails** — `reset`. The JWT secret is written at init; changing `JWT_SECRET`
  afterwards desynchronises Postgres and PostgREST.

## Housekeeping

`down` preserves data; `reset` destroys it. Leave the stack running between tasks — it is
idle-cheap. Tear it down before starting a d1g1t stack only if you hit a resource limit.
