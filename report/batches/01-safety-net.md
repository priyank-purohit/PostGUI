---
batch: 1
name: Safety net and ground truth
phase: A — Foundation
status: complete
commits: 89634bf, cb29479, 52d81df, 76a5eee, cdf1ec2, f833b39
---

## Purpose

Nothing else in the programme is verifiable until the repository has a working quality gate.
At the start of this batch the only functioning check was `npx tsc --noEmit`. The single test
file, `src/App.test.js`, imported `./App` — but the App component lives at
`src/components/App.tsx`, so the suite had **never run**. There was no CI.

This batch deliberately changes no application source. It exists to make every later batch
provable.

## Work summary

- `docs/adr/0001-stack.md` — an architecture decision record capturing the six locked stack
  decisions: stay a client-side SPA; mine the abandoned `origin/v2` branch without
  resurrecting it; MUI v7 + `@mui/x-data-grid`; ban `any`; ESLint 9 + typescript-eslint in
  preference to Biome; ban `as` except through a documented escape hatch.
- Repaired the broken import in `src/App.test.js` and added render smoke tests for `App`,
  `LeftPane`, `RightPane`, `DataTable`, and `LoginDialog`.
- Added `.github/workflows/ci.yml` running typecheck, tests, and a production build on a
  Node 20 / Node 24 matrix.
- Declared `eslint@6.8.0` as a devDependency — see *CI* below.
- Fixed two bugs in the shipped deployment SQL that have been live since the project shipped.

## The `primary_keys()` bug, measured

`scripts/CREATE FUNCTION.sql` shipped a `primary_keys()` function reading
`information_schema.table_constraints`. That view is **permission-filtered**: PostgreSQL only
returns rows from it to a role holding some privilege *other than* `SELECT`. PostGUI's `anon`
and `readuser` roles hold only `SELECT`.

Measured against the live pagila database, where 70 tables have a primary key:

| | owner | readuser | anon | `GET /rpc/primary_keys` |
| --- | --- | --- | --- | --- |
| **before** | 133 | 0 | 0 | `[]` |
| **after** | 70 | 70 | 70 | 70 tables |

Row editing has therefore been silently disabled for every PostGUI deployment since release.
It went unnoticed because the failure surfaces as the *wrong* error: `DbSchema.js:492` throws
a `TypeError` on the empty array, and the catch reports "Primary keys function does not exist
in database" — an installation error for what is really a permissions condition.

**The owner's 133 was also wrong**, which was not anticipated. The old query grouped by
`table_name` with no schema filter, so `information_schema` contributed
`public|70, pg_catalog|62, basic_auth|1` — even a superuser got 62 `pg_catalog` tables leaked
into the application's primary-key map. The replacement reads `pg_catalog` directly and
filters `nspname = 'public'`.

## The `CREATE ROLE.sql` bug was worse than a syntax error

A comment written with a leading `#` rather than `--` is invalid SQL. Run against a clean
cluster, it does not merely warn — it aborts `CREATE ROLE edituser`, and **the seven
statements after it never execute**, including both `GRANT EXECUTE` calls. So even on a
deployment with working primary keys, the role the edit feature depends on did not exist.

Confirmed by running the pre-fix file in a throwaway `postgres:18-alpine` container.

## Testing proof

The local backend fixture (`.claude/backend/sql/35-primary-keys-fix.sql`) was **deleted** and
`30-functions.sql` re-vendored as a verbatim copy of the repaired shipped script, so a cold
`backend.sh reset` now exercises the file real deployments use rather than a local override.
Both repo scripts were then run in a clean cluster under `ON_ERROR_STOP=1`; both exit 0.

Proof that the test suite genuinely never ran — the old import path, restored:

```
$ npx react-scripts test --env=jsdom --watchAll=false
Cannot find module './App' from 'App.test.js'
Tests:       0 total
```

Independently re-verified after the batch reported, with `node_modules/.cache` cleared and
`CI=true` set, which is how GitHub Actions runs it:

```
$ npx tsc --noEmit
(clean)

$ CI=true npx react-scripts test --env=jsdom --watchAll=false
Test Suites: 5 passed, 5 total
Tests:       10 passed, 10 total

$ CI=true NODE_OPTIONS=--openssl-legacy-provider npx react-scripts build
Compiled successfully.
The build folder is ready to be deployed.

$ curl -s -X POST http://127.0.0.1:3001/rpc/primary_keys -d '{}'
tables: 70
sample: {'table': 'actor', 'primary_keys': ['actor_id']}
```

That last call is made **unauthenticated, as `anon`** — the role that previously received an
empty array.

No screenshots accompany this batch: it changed no application source, so there is no rendered
UI delta to capture. The visual baseline is the figure in the programme overview.

## A caching trap worth recording

`eslint-loader` caches per file under `node_modules/.cache`, so a second build succeeds on
cached results **even when the parser cannot load**. This produced a false green during the
batch. Any build used as evidence must be preceded by `rm -rf node_modules/.cache`.

## CI required a change beyond the brief

`npm ci` followed by `npm run build` fails on a clean checkout, and GitHub Actions makes it
worse: `CI=true` promotes CRA's warnings to errors, so
`Failed to load parser '@typescript-eslint/parser': Cannot find module 'eslint'` becomes a
hard build failure. `eslint@6.8.0` — the exact version `react-scripts@3.4.1` already resolves,
not an upgrade — was declared as a devDependency. `CLAUDE.md` previously documented this as an
undeclared hoist that could not be fixed; that section was rewritten, since it now described
the opposite of reality.

Node 20.19.5 and 24.15.0 both pass all four gates from a clean `npm ci`, so the workflow runs
a matrix of both rather than pinning a guess.

## Findings carried forward

Three latent defects surfaced while writing the smoke tests. None are fixed here; each is
assigned to the batch that owns the relevant code.

- **`RightPane.js` calls `window.$` unguarded in `componentWillUnmount`.** jQuery arrives from
  a `<script>` tag in `public/index.html`, so unmounting RightPane throws anywhere that global
  is absent. → batches 2 and 7.
- **`DbSchema.componentWillUnmount` calls `axios.cancelAll()`**, but `axios-cancel` is only
  installed at `RightPane.js` module scope. DbSchema silently depends on RightPane having been
  imported first, through a mutated global axios instance. → batch 3.
- **`components/App.tsx` calls `ReactDOM.render` into `#root` at module scope**, which
  `index.js` then does again. The application renders itself twice on boot. → batch 4.
