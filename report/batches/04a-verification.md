---
batch: 4a
name: Interlude — PostgREST 16 and the edit path
phase: B — Framework
status: complete
commits: 61fb14a, c195353
---

## Purpose

Two claims in this programme rested on reasoning rather than evidence, and both were about
to be inherited by batches that cannot afford them to be wrong.

**The first is the server.** Every measurement taken so far — batch 1's authenticated write,
batch 3's Zod fixtures, batch 4's hook tests — came from a local stack pinned to PostgREST
**12.2.3**, a version chosen in batch 1 and never revisited. Three behaviours the client
depends on changed in PostgREST releases *after* the code that reads them was written:

- **PostgREST 9 changed how a composite-returning RPC answers.** `login()` returns
  `basic_auth.jwt_token`, a single composite type. The 5–8 series wrapped that in a
  one-element array, which is why the original `Auth.js` read `rawResp.data[0]`; 9+ returns
  the bare object. `src/api/schemas.ts` handles both through a `z.preprocess`, and the only
  proof that both branches work was two unit tests against hand-written literals.
- **PostgREST 11 made the `Range` header honoured only on GET**, per RFC 9110. PostGUI sets
  `Range` in exactly one place — `fetchRows` — which defaults to GET, so the reasoning said
  it was safe. Nobody had run it.
- **`foreign_keys()` and `primary_keys()` return `json`** — scalar returns, which the 9.0
  change did not touch. Again: reasoned, not measured.

**The second is the edit path.** Batch 1 proved an authenticated write returns 201 at the
API level. Batch 3 proved login now succeeds. But **nobody in this programme has ever
clicked through a row edit**, and editing was broken for every PostGUI deployment for eight
years — `primary_keys()` returned `[]` to any non-owner, so the feature silently never
enabled. There is no prior art saying the click-through works. Batch 4 found that `EditCard`
and `NewRow` only mount when logged in *with editing switched on*, which is exactly why
their legacy lifecycles went unnoticed until then: anything only reachable in that state is
under-tested by definition.

A third, smaller question came from the user: **is staying on PostgREST < 9 viable at all?**
That assumes an old PostgREST binary can talk to a modern PostgreSQL. The local database is
`postgres:18-alpine`; PostgREST 8 predates PostgreSQL 14.

This interlude answers all three. It deliberately does not touch application code — batch 5
(MUI v4 → v7) owns the source tree next and must find it clean.

## Work summary

### The upgrade

`.claude/backend/docker-compose.yml` moves from `postgrest/postgrest:v12.2.3` to
`postgrest/postgrest:v16.3`. That is the whole code change; everything else in this batch is
measurement, plus documentation.

**v16.3 is the current stable tag**, confirmed rather than assumed:

```
$ gh api 'repos/PostgREST/postgrest/releases/latest' \
    --jq '"latest: \(.tag_name)  prerelease=\(.prerelease)  published=\(.published_at)"'
latest: v16.3  prerelease=false  published=2026-09-11T04:14:22Z

$ gh api 'repos/PostgREST/postgrest/releases?per_page=12' \
    --jq '.[] | "\(.tag_name)\tprerelease=\(.prerelease)\tdraft=\(.draft)"'
v16.3	prerelease=false	draft=false
v14.18	prerelease=false	draft=false
v16.2	prerelease=false	draft=false
v14.17	prerelease=false	draft=false
v16.1	prerelease=false	draft=false
v16.0	prerelease=false	draft=false
v14.16	prerelease=false	draft=false
...
```

The even-major claim holds: no `v15.x` appears anywhere in the release list. v14 is the
maintained older line and v16 the current one, released in parallel — `v16.3` and `v14.18`
landed a day apart with identical changelogs.

`backend.sh reset` is clean on the new image, from an empty volume:

```
 Container postgui-db Healthy
 Container postgui-api Starting
 Container postgui-api Started
PostgREST ready at http://127.0.0.1:3001
SERVICE   STATUS                   PORTS
api       Up 1 second              127.0.0.1:3001->3000/tcp
db        Up 4 seconds (healthy)   127.0.0.1:5434->5432/tcp
postgrest   http://127.0.0.1:3001  UP
postgres    127.0.0.1:5434  UP
```

### Documentation

- `.claude/skills/backend-dev/SKILL.md` now names **PostgREST v16.3 on PostgreSQL 18**, records
  what was re-verified, carries the PostgREST 8 finding below as a "do not downgrade" warning,
  and adds a section for two pre-existing conditions this exercise surfaced.
- `CLAUDE.md`'s backend section names the version and the same two conditions, because both
  look like breakage on first contact and neither is.
- `src/api/schemas.ts`'s comment on `loginResponseSchema` said "against the 12.2.3 server in
  `.claude/backend/`". It now names 16.3 and records how both branches were proved. Comment
  text only — no behaviour change.

### What was deliberately not done

Three real defects were found and **left alone**, because this is an interlude and each
belongs to a batch that rewrites the component containing it. They are written up under
*Findings* below, precisely enough to be picked up without re-investigation.

## Testing proof

### 1. The contract, before and after

The same probe script ran against 12.2.3 and then against 16.3 on a freshly reset volume.
Every line that matters is identical.

<table>
<tr><th>Probe</th><th>PostgREST 12.2.3</th><th>PostgREST 16.3</th></tr>
<tr><td><code>Server:</code> header</td><td><code>postgrest/12.2.3 (519615d)</code></td><td><code>postgrest/16.3</code></td></tr>
<tr><td><code>POST /rpc/login</code> shape</td><td>BARE OBJECT, keys <code>['token','tokenExpiry']</code></td><td>BARE OBJECT, keys <code>['token','tokenExpiry']</code></td></tr>
<tr><td><code>GET /rpc/foreign_keys</code></td><td>list, <strong>36</strong></td><td>list, <strong>36</strong></td></tr>
<tr><td><code>GET /rpc/primary_keys</code></td><td>list, <strong>70</strong></td><td>list, <strong>70</strong></td></tr>
<tr><td><code>Range: 2-4</code> on GET</td><td><code>206</code>, <code>Content-Range: 2-4/200</code>, ids <code>[3,4,5]</code></td><td><code>206</code>, <code>Content-Range: 2-4/200</code>, ids <code>[3,4,5]</code></td></tr>
<tr><td><code>Range: 0-999</code> on GET</td><td><code>200</code>, <code>0-199/200</code>, 200 rows</td><td><code>200</code>, <code>0-199/200</code>, 200 rows</td></tr>
<tr><td><code>Prefer: count=exact</code></td><td><code>200</code>, <code>0-199/200</code>, <code>Preference-Applied: count=exact</code></td><td><code>200</code>, <code>0-199/200</code>, <code>Preference-Applied: count=exact</code></td></tr>
<tr><td><code>Prefer: count=estimated</code></td><td><code>200</code>, <code>0-199/200</code>, <code>Preference-Applied: count=estimated</code></td><td><code>200</code>, <code>0-199/200</code>, <code>Preference-Applied: count=estimated</code></td></tr>
<tr><td>no <code>Prefer</code></td><td><code>200</code>, <code>0-199/*</code></td><td><code>200</code>, <code>0-199/*</code></td></tr>
<tr><td><code>GET /</code></td><td><code>swagger: 2.0</code>, 23 definitions</td><td><code>swagger: 2.0</code>, 23 definitions</td></tr>
<tr><td>Authenticated <code>PATCH</code> + re-read</td><td><code>200</code>, value persisted</td><td><code>200</code>, value persisted</td></tr>
</table>

The v16.3 run, verbatim:

```
=== server version ===
Server: postgrest/16.3

=== 1. POST /rpc/login (composite return shape) ===
{"token":"eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...","tokenExpiry":1789364791000}
  shape: BARE OBJECT
  keys : ['token', 'tokenExpiry']

=== 2. GET /rpc/foreign_keys (scalar json return) ===
  type: list  count: 36
  first: {"constraint_name": "address_city_id_fkey", "table_name": "address",
          "column_name": "city_id", "foreign_table": "city", "foreign_column": "city_id"}

=== 3. GET /rpc/primary_keys (scalar json return) ===
  type: list  count: 70
  first: {"table": "actor", "primary_keys": ["actor_id"]}

=== 4. Range header on GET (RFC 9110 / PostgREST 11) ===
-- GET /actor with Range: 2-4 --
HTTP/1.1 206 Partial Content
Content-Range: 2-4/200
  rows returned: 3  actor_ids: [3, 4, 5]
-- GET /actor with Range: 0-999 (batched download shape) --
HTTP/1.1 200 OK
Content-Range: 0-199/200
  rows returned: 200

=== 5. Prefer: count=exact vs count=estimated ===
-- count=exact --
HTTP/1.1 200 OK
Content-Range: 0-199/200
Preference-Applied: count=exact
-- count=estimated --
HTTP/1.1 200 OK
Content-Range: 0-199/200
Preference-Applied: count=estimated
-- no Prefer (default) --
HTTP/1.1 200 OK
Content-Range: 0-199/*

=== 6. OpenAPI document (schema tree source) ===
  swagger: 2.0
  definitions: 23
  info.title: standard public schema

=== 7. Authenticated write round trip (PATCH + re-read) ===
-- before --
[{"actor_id":1,"first_name":"PENELOPE","last_name":"GUINESS"}]
-- PATCH --
HTTP/1.1 200 OK
[{"actor_id":1,"first_name":"PROBE","last_name":"GUINESS",...}]
-- re-read --
[{"actor_id":1,"first_name":"PROBE","last_name":"GUINESS"}]
```

`Range` is confirmed working on GET — which is the only method PostGUI ever sets it on
(`src/api/client.ts`, `fetchRows`). `Content-Range` still comes back, which is what
`RightPane.fetchOutput` parses into the "Displaying N of M rows" chip.

### 2. The one apparent difference was a PostgreSQL statistics artefact

The first v16.3 run, taken seconds after `reset`, disagreed with 12.2.3 on exactly one line:

```
-- count=estimated --
HTTP/1.1 206 Partial Content
Content-Range: 0-199/780          <- 12.2.3 said 200 OK, 0-199/200
Preference-Applied: count=estimated
```

That is not a PostgREST change. `count=estimated` reads the planner's row estimate, and on a
table PostgreSQL has never analysed (`reltuples = -1`) the planner guesses from page count.
Autovacuum had analysed `actor` on the three-hour-old 12.2.3 volume and had not yet on the
fresh one.

Settled by running both versions **against the same table at the same time** — a throwaway
12.2.3 container on port 3002 beside the main 16.3 stack on 3001, pointed at one
deliberately un-analysed table:

```
=== COLD-STATS TABLE probe_cold (reltuples=-1), Prefer: count=estimated ===
-- v12.2.3 (throwaway, :3002) --
HTTP/1.1 206 Partial Content
Server: postgrest/12.2.3 (519615d)
Content-Range: 0-199/1270
-- v16.3 (main stack, :3001) --
HTTP/1.1 206 Partial Content
Server: postgrest/16.3
Content-Range: 0-199/1270

=== SAME TABLE after ANALYZE ===
-- v12.2.3 --  HTTP/1.1 200 OK   Content-Range: 0-199/200
-- v16.3   --  HTTP/1.1 200 OK   Content-Range: 0-199/200
```

Identical on both versions, in both states. The throwaway container and the probe table were
dropped afterwards.

### 3. Both `login()` wire shapes, through the real client, against the live 16.3 server

The unit tests in `src/api/schemas.test.ts` prove `loginResponseSchema` accepts both shapes,
but they feed it hand-written literals. This ran `client.login()` — the real function, the
real `/rpc/login` URL, the real `z.preprocess` — against the live server twice, swapping the
database function's return type in between so PostgREST genuinely emitted each shape.

`RETURNS basic_auth.jwt_token` — the composite return, which PostgREST 9+ renders bare:

```
  WIRE SHAPE : BARE OBJECT
  WIRE BODY  : {"token":"eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiZWRpdHVzZXIiL...
  client.login() -> token(3 segments, 169 chars), tokenExpiry=1789364981000
                    (2026-09-14T05:49:41.000Z)
  token accepted by PostgREST: HTTP 200
 ✓ client.login() against the live server > parses whatever shape /rpc/login is returning
```

`RETURNS SETOF basic_auth.jwt_token` — the one-element array the 5–8 series produced:

```
  WIRE SHAPE : ARRAY(len=1)
  WIRE BODY  : [{"token":"eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiZWRpdHVzZXIi...
  client.login() -> token(3 segments, 169 chars), tokenExpiry=1789365003000
                    (2026-09-14T05:50:03.000Z)
  token accepted by PostgREST: HTTP 200
 ✓ client.login() against the live server > parses whatever shape /rpc/login is returning
```

Same code path, same assertions, both shapes, and in each case the returned token was then
used as a `Bearer` credential on a real request to confirm it was not merely well formed.
The composite-returning `login()` was restored afterwards and the probe files deleted.

### 4. Task 2 — a row edit driven through the UI, end to end

Against the live stack, in headless Chrome, on `actor` (see *Finding 1* for why not the
landing view).

<figure>
<img src="assets/04a-01-logged-out.png">
<figcaption>Logged out on PostgREST 16.3. The schema tree is populated, the foreign-key chip
"Ref. by film_ac…" renders on <code>actor_id</code>, and 10 of 200 rows are displayed —
so <code>GET /</code>, <code>rpc/foreign_keys</code> and the row read all work on the new
server.</figcaption>
</figure>

<figure>
<img src="assets/04a-02-login-dialog.png">
<figcaption>The login dialog with the edit credentials filled in.</figcaption>
</figure>

<figure>
<img src="assets/04a-03-logged-in.png">
<figcaption>After login. The header now reads LOGOUT, and the "Edit Table Contents" card has
mounted with its "Enable table edit feature" switch available rather than the "primary keys
were not found" message — so <code>primary_keys()</code> reached the client and matched
<code>actor</code>. This card is the component batch 4 found only mounts in this
state.</figcaption>
</figure>

<figure>
<img src="assets/04a-04-pending-change.png">
<figcaption>A cell edited in place. <code>first_name</code> for <code>actor_id = 2</code> was
changed from NICK to NIKOLAI by typing into the <code>contenteditable</code> cell and
blurring it; the change log records "first_name column changed — From 'NICK' to 'NIKOLAI'
where actor_id = 2". Nothing has been sent yet.</figcaption>
</figure>

<figure>
<img src="assets/04a-05-submitted.png">
<figcaption>After SUBMIT (which requires a second, confirming click within four seconds). The
change log is back to "No unsubmitted changes found…", meaning the PATCH resolved
successfully and <code>deleteChange</code> cleared the entry.</figcaption>
</figure>

**The value actually persisted.** Read back from PostgreSQL directly, not from the UI:

```
=== DB state BEFORE the UI edit ===
 actor_id | first_name | last_name |          last_update
----------+------------+-----------+-------------------------------
        2 | NICK       | WAHLBERG  | 2023-06-20 08:56:33.966744+00
        3 | ED         | CHASE     | 2026-07-01 14:47:47.440506+00

=== DB state AFTER the UI edit (read straight from PostgreSQL, not the UI) ===
 actor_id | first_name | last_name |          last_update
----------+------------+-----------+-------------------------------
        2 | NIKOLAI    | WAHLBERG  | 2026-09-14 04:57:32.245839+00
        3 | ED         | CHASE     | 2026-07-01 14:47:47.440506+00
```

`last_update` moved too, because pagila has an update trigger on the table — a second,
independent witness that a real UPDATE reached PostgreSQL.

The network trace for the whole session:

```
GET    http://localhost:3001/                        [200]   OpenAPI -> schema tree
GET    http://localhost:3001/rpc/foreign_keys        [200]
GET    http://localhost:3001/actor?limit=10          [206]
POST   http://localhost:3001/rpc/login               [200]   <- login
GET    http://localhost:3001/                        [200]   refetched under the token
GET    http://localhost:3001/rpc/foreign_keys        [200]
GET    http://localhost:3001/rpc/primary_keys        [200]   <- only fetched once authenticated
GET    http://localhost:3001/actor?limit=10          [206]
PATCH  http://localhost:3001/actor?and=(actor_id.eq.2)  [200]   <- the edit
POST   http://localhost:3001/change_log              [404]   <- see Finding 2
POST   http://localhost:3001/actor                   [201]   <- the insert
POST   http://localhost:3001/change_log              [404]
```

The three schema reads re-issuing after login is the token-keyed caching batch 4 built into
`postgrestKeys`: a different JWT is a different cache key, so the authenticated view of the
database is fetched rather than served from the anonymous one. `primary_keys` appears only
after login, which is the whole reason the edit feature was dead for eight years.

**Row insert (`NewRow`) also works.**

<figure>
<img src="assets/04a-06-newrow-dialog.png">
<figcaption>The New Row dialog, reachable only from the EditCard with editing enabled. It
names the table's primary key as mandatory — <code>primary_keys()</code> feeding the form,
not a hardcoded list.</figcaption>
</figure>

<figure>
<img src="assets/04a-07-row-inserted.png">
<figcaption>After submitting. Row 9001 / INTERLUDE / FOURA is at the top of the grid.
Note row 2 reads NICK again, not NIKOLAI — see Finding 3.</figcaption>
</figure>

```
=== new row in PostgreSQL? ===
 actor_id | first_name | last_name |          last_update
----------+------------+-----------+-------------------------------
     9001 | INTERLUDE  | FOURA     | 2026-09-14 04:59:17.906219+00
```

`POST /actor` returned **201** and the row is in the database.

**Verdict: the edit path works.** Cell edit → PATCH → persisted, and insert → POST → 201 →
persisted, both driven entirely through the UI, both confirmed by reading PostgreSQL
directly. This is the first time in the programme either has been exercised.

### 5. Task 3 — will an old PostgREST run against PostgreSQL 18?

**No.** It starts and connects, and then fails every real request.

A throwaway `postgrest/postgrest:v8.0.0` container (amd64, emulated — v8 has no arm64 image)
was pointed at the existing `postgres:18-alpine`, on its own port, without disturbing the
main stack.

Startup is clean:

```
=== PG server version ===
PostgreSQL 18.6 on aarch64-unknown-linux-musl, compiled by gcc (Alpine 15.2.0) 15.2.0, 64-bit

=== logs ===
14/Sep/2026:04:47:21 +0000: Attempting to connect to the database...
14/Sep/2026:04:47:21 +0000: Connection successful
14/Sep/2026:04:47:21 +0000: Listening on port 3000
14/Sep/2026:04:47:21 +0000: Config re-loaded
14/Sep/2026:04:47:21 +0000: Listening for notifications on the pgrst channel
14/Sep/2026:04:47:21 +0000: Schema cache loaded
```

It connects, introspects, and caches the schema. Then every endpoint PostGUI uses returns
400:

```
=== GET / (OpenAPI document -- what builds the schema tree) ===   HTTP 400
=== GET /actor?limit=2 (plain table read) ===                     HTTP 400
=== GET /rpc/foreign_keys ===                                     HTTP 400
=== GET /rpc/primary_keys ===                                     HTTP 400
=== POST /rpc/login ===                                           HTTP 400

  body: {"hint":null,
         "details":"Custom parameter names must be two or more simple identifiers separated by dots.",
         "code":"42602",
         "message":"invalid configuration parameter name \"request.header.user-agent\""}
```

**The mechanism**, confirmed by isolating it rather than inferring it. PostgREST 8 exposes
each request header to SQL as its own PostgreSQL GUC, named `request.header.<name>`.
PostgreSQL 14 tightened custom-parameter naming: a name must be simple identifiers separated
by dots, and `user-agent` contains a hyphen. Suppress the `User-Agent` header and the same
server answers perfectly:

```
=== same v8 server, request with NO User-Agent header ===        HTTP 200
  body: [{"actor_id":2,"first_name":"NICK"}, {"actor_id":3,"first_name":"ED"}]

=== ... and with a hyphen-free custom header only ===            HTTP 200
  body: [{"table":"actor","primary_keys":["actor_id"]}, ...]

=== and re-adding any hyphenated header brings the 400 back ===  HTTP 400
  body: {"code":"42602","message":"invalid configuration parameter name \"request.header.x-test-header\"", ...}
```

Every browser and every `curl` sends `User-Agent`. So PostgREST ≤ 8 against PostgreSQL ≥ 14
is not "mostly working with edge cases" — it is unusable by any real client, while looking
perfectly healthy in its own logs. **Staying on PostgREST < 9 is not viable.** Moving
forward, as this batch did, was the only option.

The container was removed afterwards; the main stack was untouched throughout.

### 6. Gates

All four, after the change, on the committed tree:

```
$ pnpm typecheck
$ tsc --noEmit
(no output — clean)

$ pnpm test
$ vitest run
 RUN  v4.1.11 /Users/priyankpurohit/Code/github/PostGUI
 Test Files  11 passed (11)
      Tests  71 passed (71)
   Duration  1.41s

$ pnpm lint
✖ 1474 problems (0 errors, 1474 warnings)

$ pnpm build
dist/assets/index-BRSZde6G.css     18.89 kB │ gzip:   3.98 kB
dist/assets/index-bydVV81E.js   1,033.18 kB │ gzip: 311.24 kB
✓ built in 1.28s
```

The lint ratchet is unmoved at exactly 1474, which is the number batch 4 left it at.

### 7. The stack was left running and healthy

Reset to pristine pagila after the exercise, so batch 5 inherits a clean database:

```
$ .claude/scripts/backend.sh reset
PostgREST ready at http://127.0.0.1:3001
SERVICE   STATUS                   PORTS
api       Up 1 second              127.0.0.1:3001->3000/tcp
db        Up 4 seconds (healthy)   127.0.0.1:5434->5432/tcp
postgrest   http://127.0.0.1:3001  UP
postgres    127.0.0.1:5434  UP

definitions: 23 | first: film
foreign_keys: 36
primary_keys: 70

 actors | actor2
--------+--------
    200 | NICK
```

200 actors, `actor_id = 2` back to NICK, row 9001 gone.

## Findings

Three defects were found and deliberately **not** fixed. Each lives in a component an
already-planned batch rewrites, and repairing them here would have left batch 5 a
half-refactored tree.

### Finding 1 — the landing view is a white screen (batch 7)

`http://127.0.0.1:8771/` renders nothing at all against this backend. The console says:

```
[error] ConfigError: Invalid type "array"
[error] Uncaught ConfigError: Invalid type "array"
```

<figure>
<img src="assets/04a-08-landing-whitescreen.png">
<figcaption>The landing route with a healthy backend behind it. Not a blank state — the React
tree threw during render and unmounted.</figcaption>
</figure>

**Cause.** pagila's `film.special_features` is `text[]`, and PostgREST describes it as
`{"format":"text[]","items":{"type":"string"},"type":"array"}`. `getQBFilters`
(`src/utils/library.ts:264-272`) maps only `number`/`numeric` → `double` and passes every
other OpenAPI `type` through verbatim. jQuery-QueryBuilder's valid types are `string`,
`integer`, `double`, `date`, `time`, `datetime`, `boolean` — `array` is not one, so it throws
a `ConfigError`, which nothing catches.

**Not caused by this upgrade.** Both servers were run side by side against the same database
and emit a byte-identical description:

```
=== film.special_features as each PostgREST version describes it ===
v12.2.3    {"format": "text[]", "items": {"type": "string"}, "type": "array"}
v16.3      {"format": "text[]", "items": {"type": "string"}, "type": "array"}

=== every column either version types as 'array' ===
-- v12.2.3 --   film.special_features ...   total: 1
-- v16.3 --     film.special_features ...   total: 1
```

**Why it only surfaced now.** It fires only when `film` is the first key in the OpenAPI
`definitions`, because the landing view selects the first table. Batch 4's screenshots show
`sales_by_store` there; a fresh `reset` orders `film` first. The bug has been latent, not
absent.

**Impact on batch 5.** MUI v4 → v7 must screenshot the app, and the default route will be
blank. Navigate to a table route — `/db/0/table/actor/` — instead. The one-line fix is to
map unrecognised OpenAPI types to `"string"` in `getQBFilters`, but batch 7 replaces
jQuery-QueryBuilder with react-querybuilder outright and should decide the type mapping once.

### Finding 2 — every successful write reports a false failure (backend fixture)

After a successful PATCH or POST, a snackbar reads **"Error committing CHANGE LOG!"**. The
write itself already succeeded; what failed is the audit row.

`DataTable.postReqToChangeLog` POSTs to `<url>/change_log`, and this backend has no such
table — `scripts/CREATE TABLE change_log.sql` ships in the repo but `.claude/backend/sql/`
never applies it. Both writes in this exercise show it:

```
PATCH  http://localhost:3001/actor?and=(actor_id.eq.2)  [200]
POST   http://localhost:3001/change_log                 [404]
POST   http://localhost:3001/actor                      [201]
POST   http://localhost:3001/change_log                 [404]
```

Left as is on purpose: creating the table would move `primary_keys()` from 70 to 71 and
`definitions` from 23 to 24, and those numbers are pinned in batches 1–4, in
`src/api/schemas.test.ts`, and in the `backend-dev` skill. It is recorded in both docs so it
is not re-diagnosed as a regression.

### Finding 3 — mark-a-row-for-deletion is dead, and the grid does not refresh (batch 6)

Two separate problems in `DataTable.js`, both landing on batch 6 (react-table 6 →
`@mui/x-data-grid`).

**3a. The delete checkbox throws.** Clicking a row's checkbox does nothing visible: it stays
unchecked and no change is logged. The console holds the reason:

```
[error] Uncaught TypeError: e.join is not a function
```

`react-table@6.10.0/src/hoc/selectTable/index.js` builds the checkbox id as
`` id: `select-${row[keyField]}` `` (line 37, `keyField` defaulting to `_id`) and invokes the
handler with that **string**:

```js
props.onClick(props.id, shiftKey, props.row)     // line 15 -- id is "select-9001"
```

`src/components/DataTable.js:636` assumes an array:

```js
toggleSelection = (primaryKey, shift, row) => {
  let changedRowPkStr = primaryKey.join("");    // TypeError: string has no .join
```

The handler dies on its first statement, so no row is ever marked and the `deleteRows` branch
of `submitChanges` is unreachable from the UI. This is almost certainly original — the
signature has never matched.

**3b. The grid redisplays stale rows after a write.** Immediately after the PATCH, the grid
showed `actor_id = 2` as NICK again while PostgreSQL held NIKOLAI. `getDerivedStateFromProps`
re-derives `state.data` from `props.data` on the next parent render, and `props.data` is
still the last query's result — nothing invalidates or refetches the rows after a mutation.
Rows are fetched imperatively through `queryRows` with `staleTime: 0` rather than through a
`useQuery` an invalidation could reach, which `src/api/queries.ts` already flags as
deliberate until the owning component is rewritten. Data correctness is unaffected: the
database is right and the next Submit re-reads it. Batch 6 should wire the mutation to a
cache invalidation.

## What could not be done

- **The delete path could not be exercised end to end**, because of Finding 3a — the failure
  is upstream of any DELETE request, so `client.deleteRows` remains unproven from the UI. It
  is proven at the API level by batch 1.
- **Confirming buttons could not be driven by two separate CDP clicks.** `EditCard`'s SUBMIT
  and `NewRow`'s Submit require a second click within a four-second window, and a round trip
  through the MCP browser server exceeds that. Both clicks were issued from a single
  in-page script instead, which fires the same React handlers; the confirming label
  ("Are you sure?") was asserted between them.
