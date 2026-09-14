---
name: backend-dev
description: Start, stop, reset and inspect the local PostGUI backend — PostgreSQL plus PostgREST, seeded with the pagila DVD-rental sample database. Use whenever work needs real data in the UI, the schema tree, foreign-key chips, the query builder, row editing, or login, instead of the empty offline state.
---

# Local backend (PostgreSQL + PostgREST)

PostGUI is only a front end. Without a backend the UI loads but the schema tree is empty
and a "Foreign keys function does not exist in database" toast appears. That is the
expected *offline* state — not a bug. Start this stack whenever you need real data.

## Commands

```bash
.claude/scripts/backend.sh up        # start (auto-starts Docker Desktop, fetches pagila)
.claude/scripts/backend.sh status    # container state + endpoint probes
.claude/scripts/backend.sh down      # stop, keep data
.claude/scripts/backend.sh reset     # DROP the volume and re-run all init SQL
.claude/scripts/backend.sh logs      # compose logs (add -f to follow)
.claude/scripts/backend.sh psql      # interactive psql
.claude/scripts/backend.sh creds     # print URLs and login credentials
```

`up` is idempotent. **First run takes a few minutes** — it pulls two images, runs initdb,
and loads ~3MB of pagila data. Later runs take seconds. `up` does not return until
PostgREST answers, so it is safe to chain.

## What you get

| | |
|---|---|
| PostgREST | `http://127.0.0.1:3001` — already what `src/data/config.json` points at |
| Postgres | `127.0.0.1:5434`, db `postgui`, `postgres`/`postgres` |
| Data | pagila: ~15 tables, real FKs and PKs (film, actor, customer, rental, payment) |
| Login (edit) | `admin@postgui.local` / `postgui` |
| Login (read) | `read@postgui.local` / `postgui` |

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
  -d '{"email":"admin@postgui.local","pass":"postgui"}'       # -> {token, tokenExpiry}
```

In the UI: tables appear in the left pane, FK chips render, and Login accepts the
credentials above. Pair with the **`browser-test`** skill to screenshot before/after.

## How the database is built

`.claude/backend/sql/` is mounted at `/docker-entrypoint-initdb.d`, so files run **once**,
in filename order, on first boot only. To re-run them after editing, use `reset`.

| File | Purpose |
|---|---|
| `00-extensions.sql` | pgcrypto (password hashing + HMAC for JWT) |
| `05-config.sh` | stores the JWT secret as a database setting |
| `10/11-pagila-*.sql` | sample schema + data (fetched, gitignored) |
| `20-jwt.sql` | pure-SQL `sign()`, vendored from the repo's own RDS alternative |
| `30-functions.sql` | `foreign_keys()` / `primary_keys()`, vendored verbatim from `scripts/` |
| `40-roles.sh` | anon / readuser / edituser / authenticator |
| `50-auth.sql` | `basic_auth` schema + `login()` + dev users |
| `60-grants.sql` | table and function grants (runs last — needs the tables) |

Deliberate deviations from the SQL in `scripts/`, all noted in the file headers:

1. **JWT secret** comes from `current_setting('app.jwt_secret')`. The shipped
   `Authentication.sql` hardcodes a secret that is public in this repo's git history.
2. **`login()` returns `tokenExpiry`.** `Auth.js:85` reads `data.tokenExpiry`, but the
   shipped function only ever returned `{token}` — so it was always `undefined` and
   `Auth.js` silently substituted its own 1-hour default. The client still does not
   validate the response; that is what the planned Zod work is for.
3. **`CREATE ROLE` moved ahead of user inserts.** `check_role_exists` is a constraint
   trigger that rejects users whose role has no matching `pg_role`. (The shipped
   `CREATE ROLE.sql` also used a `#` comment, which is not valid SQL and aborted the
   script before `edituser` was ever created. That is fixed upstream now too.)
No longer a deviation: **`primary_keys()`**. It used to be overridden here because the
shipped version read `information_schema.table_constraints`, which Postgres filters to
tables the caller owns or holds a privilege *other than SELECT* on — so it returned `[]`
to `anon`/`readuser` and the edit feature silently stayed disabled. That is now fixed in
`scripts/CREATE FUNCTION.sql` itself, and `30-functions.sql` is a verbatim copy again.
A cold `reset` therefore doubles as an end-to-end test of the shipped script:
`curl -s http://127.0.0.1:3001/rpc/primary_keys` must list **70** pagila tables, not `[]`.

Also pinned: **pagila is fetched at commit `23f7fe7a1e9f`**, the last revision before it
started requiring `pgvector` and PostgreSQL 18's `uuidv7()`. Override with `PAGILA_REF=...`

## Troubleshooting

- **Port 5432 conflict** — can't happen by design, but if a d1g1t stack is up and
  something still collides, check `docker ps` for a stray `develop-*` / `v60-*` container.
- **`up` hangs on first run** — it is loading pagila. Watch with `logs -f`.
- **Schema tree still empty** — confirm `config.json` `url` is `http://localhost:3001`.
- **Edited a file in `sql/` and nothing changed** — initdb only runs on an empty volume.
  Use `reset`.
- **Login fails** — `reset`. The JWT secret is written at init; changing `JWT_SECRET`
  afterwards desynchronises Postgres and PostgREST.

## Housekeeping

`down` preserves data; `reset` destroys it. Leave the stack running between tasks — it is
idle-cheap. Tear it down before starting a d1g1t stack only if you hit a resource limit.
