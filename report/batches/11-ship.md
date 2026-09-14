---
batch: 11
name: Prove and ship
phase: D — Finish
status: complete
commits: e5e9c46, b2cd170, 96933e2, f3c4252, ca770dc, a945f3a, d30357c, 923817f, 1be0817
---

## Purpose

Ten batches of unit tests verify units. Nothing in the programme has ever exercised the
path a real user takes — connect, browse the schema, build a query, read the results, edit
a row, insert one, delete one, export, and open a link somebody sent you. Every batch from
6 onward found defects by *driving the application*, and every one of them found them by
hand, once, and then wrote down what it saw. This batch turns that into something that runs.

It also closes four things the programme has been carrying:

- **The change-log 404.** Every successful write has been followed by
  "Error committing CHANGE LOG!" since batch 4a. A tool that reports failure on every
  successful save is not a shippable final state.
- **The bundle.** 1,550.99 kB in one chunk, grown in six of the seven preceding batches,
  with no budget and nothing watching.
- **Accessibility.** Never audited, by anything.
- **Deployment.** ADR 0001 settled the *shape* of the artifact in batch 1 and nothing ever
  shipped one.

## Work summary

### 1. `change_log`, and the numbers it moves

`scripts/CREATE TABLE change_log.sql` has been in this repository since 2018. The local
backend fixture never applied it, so `DataTable.postReqToChangeLog` — which POSTs the audit
row from inside the PATCH's `.then()` — got a 404 and the snackbar fired after every write
that had in fact landed. Batches 4a, 5, 6, 7, 8 and 10 each recorded it as a known
non-regression and left it, because creating the table moves numbers earlier batches pinned.

`.claude/backend/sql/70-change-log.sql` is that script, vendored verbatim, the same
treatment `30-functions.sql` gives `scripts/CREATE FUNCTION.sql`. It runs at 70, *after*
`60-grants.sql`, on purpose: 60-grants hands `edituser` full DML on every table in the
schema and the shipped script narrows `change_log` to `SELECT, INSERT`, which is the whole
point of an audit table. Applying it first would let the blanket grant re-widen it.

Measured on a cold `backend.sh reset`:

| | before | after |
|---|---|---|
| `GET /rpc/primary_keys` | 70 | **71** |
| `GET /rpc/foreign_keys` | 36 | 36 (`change_log` has no foreign keys) |
| `GET /` `definitions`, anonymous | 23 | **23** |
| `GET /` `definitions`, `Authorization: Bearer <edituser>` | 23 | **24** |
| `POST /change_log` as edituser | `404` | **`201`** |

**Two things in the brief about this were wrong, and both are worth correcting because a
reader will otherwise go looking for work that does not exist.**

**The `definitions` count does not move to 24 for everyone — only for a logged-in edit
user.** The shipped script grants `change_log` to `edituser` alone and revokes the rest, so
`anon` and `readuser` cannot see it and PostgREST leaves it out of their OpenAPI document
entirely. The table appears in the schema tree when you log in with edit rights and not
before. That is the shipped script's decision, not an oversight — its own comment offers
revoking `SELECT` from `edituser` too, so visibility here was always a deployment choice.
(`DbSchema` has special-cased `change_log` as a first-table candidate since 2019, so it is
never the table the application auto-selects. That code has been dead for seven years and
is now live.)

**`src/api/schemas.test.ts`'s `toHaveLength(23)` was never coupled to this at all.** The
brief says the numbers are "pinned across batches 1–10 and `schemas.test.ts`". They are
pinned across the batch reports, which are historical measurements and stay as they are.
The one live assertion reads `openapi-postgrest7-authenticated.json` — a PostgREST **7.0.1**
document captured on the abandoned `origin/v2` branch in 2021, cherry-picked per ADR 0001
decision 2. It has nothing to do with this stack and does not move in either direction. No
test needed changing.

The `backend-dev` skill and `CLAUDE.md` carry the new numbers. The skill's other standing
warning — that `GET /` lands on a white screen — is retired in the same commit: batch 7
fixed it and the note had outlived the bug by four batches.

### 2. The bundle: 46% off the initial load

Two changes, measured separately.

**`lodash`, for a debounce.** Two call sites imported one function: `Navigation`'s search
field (350 ms) and `HistoryPane`'s hover expansion (300 ms). Both use the default
trailing-edge configuration, both call `.cancel()` on unmount, and nothing uses `leading`,
`maxWait`, `flush` or the return value. lodash is CommonJS, so Rollup cannot tree-shake the
namespace object — importing `debounce` pulls the whole library in. `src/utils/debounce.ts`
is twenty lines and `src/utils/debounce.test.ts` pins the three properties the call sites
depend on, including that `cancel()` is idempotent, which StrictMode's double-invoked
cleanup needs and which batch 10's defect 13 (a debounce that was never cancelled at all) is
the reason to check.

**Two `lazy()` boundaries, at the weight.** A per-package inventory of the single chunk:

| | raw |
|---|---|
| `@mui/x-data-grid` + x-virtualizer + x-internals + `@mui/utils`@9 | 407.0 kB |
| `@mui/material` + system + utils + popper + transition-group + emotion | ~380 kB |
| `react-dom` | 209.3 kB |
| `react-querybuilder` + core + material adapter + RTK/immer/reselect/redux | 132.3 kB |
| application code | 111.3 kB |
| `zod` | 97.0 kB |
| `lodash` | 72.0 kB |
| TanStack Router (+ history, store) | 75.3 kB |
| TanStack Query | 35.4 kB |

The grid and the query builder are the two the application can defer, and
`src/components/RightPane.tsx` now does. `src/components/QueryBuilderPane.tsx` is
`RightPane`'s `<QueryBuilder>` block lifted out unchanged so that it can be its own module;
`src/components/ChunkPlaceholder.tsx` is the `<Suspense>` fallback, which reserves the
height it is holding so the card does not jump and announces itself through `role="status"`
/ `aria-live` so the swap is not silent to a screen reader.

**A route-level split would have bought nothing**, and that is worth saying because it is
the obvious first idea: batch 9's addresses all resolve to the same three-pane shell, and
this pane is inside every one of them. And the honest caveat in the other direction: both
leaves are *visible* on the landing route, so this does not make the grid appear sooner.
What it does is let the shell — app bar, schema tree, card, row-limit controls, Submit —
parse and paint from a 47%-smaller entry chunk while the two fetch in parallel instead of
behind them.

**The budget is a Vite plugin, not a script.** `BUNDLE_BUDGET` in `vite.config.ts`, enforced
in `closeBundle`, so `pnpm build` fails when the initial load grows past it and CI gets it
through the Build step it already runs. It measures the initial load the way a browser
experiences it — the entry script and stylesheet `dist/index.html` actually references, plus
any `modulepreload` — and *not* the size of `dist/`, because counting a lazily-imported
chunk would make a split look like a regression. A second `totalGzip` budget catches weight
added and then hidden behind a `lazy()`. It writes `dist/bundle-report.json` and fails with
the offending number.

Rollup's own `chunkSizeWarningLimit` goes to 600 kB. Its advice is to code-split, this build
now has, and `DataTable` is 511.95 kB precisely *because* it is a chunk the initial load does
not pay for; a build that always prints a warning is a build whose output nobody reads.

### 3. Accessibility

Audited with `@axe-core/playwright`. Seven violation types on `/db/0/table/actor`, plus two
findings axe cannot see. All nine are fixed; `e2e/a11y.spec.ts` scans five states and
asserts zero, **with no suppression list** — the moment a rule is switched off, nothing
distinguishes "we decided this is acceptable" from "this broke and nobody noticed".

| rule | impact | what it was |
|---|---|---|
| `button-name` | critical | the Submit FAB: an icon, no name. The control that runs the query announced as "button". |
| `aria-input-field-name` | serious | the query builder's combinator, column and operator `Select`s. The combinator between two rules announced as "AND, combobox" with nothing saying what it combined. |
| `color-contrast` | serious | the app bar's search field 3.53:1, the LOGIN button **1.32:1**, the row-count Chip 4.18:1 |
| `list` | serious | `<ul>` full of `<div role="button">`, in the schema tree and the database picker |
| `landmark-one-main` | moderate | no `<main>` anywhere |
| `region` | moderate | 38 nodes outside any landmark |
| `page-has-heading-one` | moderate | no `<h1>`; every heading in the tree was an `<h6>` |
| *(not an axe rule)* | — | **36 duplicate DOM ids**, which cost the login form its field labels |
| *(not an axe rule)* | — | `Circles`: no role, no name, no keyboard dismissal, and readable while invisible |

Five of them are worth more than a line.

**The LOGIN button was white on `#e0e0e0` — 1.32:1, the worst contrast in the application,
on the control a first-time visitor needs most.** The comment beside it, written in batch 5,
says MUI 7's `containedInherit` reproduces v4's `default` "exactly". Three quarters true:
v4 drew `grey[300]` with *dark* contrast text; MUI 7's `colorInherit` resolves the
foreground to `inherit`, which inside an `AppBar` is white. `sx={{ color: "text.primary" }}`
is what v4 drew.

**The search field.** MUI's default `text.primary` on indigo. Getting the fix right took
three attempts and the first two were measured failing: `sx={{ color }}` on the `TextField`
is on the `FormControl` root and is overridden, a colour on `.MuiInputBase-input` is
inherited over by `currentColor`, and the one that works is `.MuiInputBase-root`, which is
where MUI sets it.

**`secondary.main` is `pink.A400` (#f50057), which is 4.18:1 on white** — fine as a surface
(the FAB, where it is the background and the icon only has to clear 3:1 as a graphic) and a
fail as text. Two theme `styleOverrides` point the outlined Chip and text Buttons at
`secondary.dark` (`pink.A700`, #c51162, 5.79:1), a shade the theme already declares.
Changing `secondary.main` itself was rejected: it repaints the FAB and stops matching
`Navigation.tsx`'s hardcoded `pink[500]` overlays, which is the exact trap the comment above
that block warns about.

**Lists took two tries, and the wrong one is instructive.** `component="li"` on the
`ListItemButton` makes the button *be* the `<li>` — and an `<li role="button">` is not a
list item, so `list` still fails and `aria-allowed-role` joins it. A real `<li>` around a
real button is the fix (`<ListItem disablePadding>`), and `disablePadding` means nothing
moves. The same shape bit the history pane's `<Divider>` twice more: `component="li"` gives
`<li role="separator">`, `role="presentation"` on top of that is also refused, and a bare
`<li>` containing the `<hr>` is what axe accepts.

**36 duplicate DOM ids, one of them load-bearing.** `DbSchema` used the raw table and column
name as the element `id`, so a column name like `last_update` or `film_id` occurs a dozen
times, and pagila's `customer.email` and `staff.email` both produce `id="email"` — as does
`LoginDialog`'s email field. HTML resolves `<label for="email">` to the *first* element with
that id and drops the association entirely when it is not a labelable element, so **the
login form's Email Address and Password fields had no accessible name at all**, and clicking
either label focused a row in the left pane. Found because `e2e/login.spec.ts` could not
find the field by its label. The ids are `schema-table-<name>` and
`schema-column-<table>-<name>` now, and the spec asserts the document has no duplicates.

**`Circles`**, batch 10's hand-over item, had three separate problems with three different
answers. Closed, it is only `opacity: 0` and `pointerEvents: none`, both of which a screen
reader ignores, so the three prompts `Navigation` mounts put "Welcome to PostGUI", "Search
Tables and Columns" and "Private Database" permanently into the document — three of the
eight headings axe found. Open, it was anonymous. And open, focus stayed behind a 900 px
overlay covering the control it described. It is `aria-hidden` when closed;
`role="dialog"` with `aria-labelledby`/`aria-describedby` when open; it takes focus on open
and returns it on close; and **Escape dismisses it**, which is new — until this batch the
only way past one of these was a mouse click somewhere outside it.

It is deliberately **not** `aria-modal` and deliberately **not** focus-trapped, and the
reasoning is in the source: `Navigation` mounts three and `RightPaneChips` two more, several
can be open at once, and `aria-modal="true"` on one of several concurrent overlays tells a
screen reader the rest of the page does not exist. A trap would be worse — the overlay has
no focusable content and no close button, so it would leave a keyboard user with nowhere to
go but the Escape key they did not know about.

#### Found and not fixed

- **The Cancel affordance is a `<div onClick>` wrapping the Submit FAB.** Pressing Enter on
  the focused FAB does fire a click that bubbles to it, so it is reachable from the
  keyboard and is not a trap — but it has no role, no name, and no way to be discovered.
  Untangling "the button runs the query and the box around it cancels it" is a design
  change to a 2019 affordance, not a lint fix.
- **The data grid's own keyboard model is `@mui/x-data-grid`'s** and was not audited beyond
  axe finding nothing in it. Cell editing, the checkbox column and pagination all report
  clean; whether the *experience* of editing 250,000 rows from the keyboard is good is not
  something axe can answer and not something this batch measured.
- **No screen-reader run.** Everything here is axe plus scripted keyboard traversal. VoiceOver
  or NVDA would find things neither does, and saying so is better than implying coverage
  this does not have.
- **Contrast was audited at the default theme only.** There is no dark mode to audit.

### 4. The Playwright suite

29 tests across six files, against the real stack — PostgreSQL 18, PostgREST v16.3, pagila,
real JWTs — and against the **production build**: `webServer` runs `pnpm preview` over
`dist/`, which is the only way to exercise the two `lazy()` boundaries as Rollup emitted
them rather than as a dev server resolves them out of a module graph it already has.

| file | n | what it covers |
|---|---|---|
| `e2e/browse.spec.ts` | 4 | the schema tree from the live OpenAPI document, FK chips from `rpc/foreign_keys`, the ten-row preview, a view with no primary key, and the landing route rendering at all |
| `e2e/login.spec.ts` | 4 | a real JWT from the database's own `login()`, a refused password, the read-only user, logout |
| `e2e/query.spec.ts` | 5 | building a rule by hand, a shared link opened cold, a truncated `?query=`, Back through the queries that were run, and the exact filter read off the wire |
| `e2e/edit.spec.ts` | 3 | insert, cell edit, delete — each asserting the row in PostgreSQL, the audit row in `change_log`, and that no snackbar said "Error committing CHANGE LOG!" |
| `e2e/export.spec.ts` | 3 | the CSV bytes, JSON and XML, and an export that follows the query |
| `e2e/a11y.spec.ts` | 10 | axe over five states, plus keyboard traversal, focus and the overlay by hand |

Four things about it are worth knowing.

**Navigating beats clicking, and batch 9 is why.** Reaching `film` with a two-rule filter
used to mean opening the tree, finding the table, adding a rule, choosing a field, choosing
an operator, typing a value and pressing Submit. It is one `page.goto` now. The suite drives
the builder by hand only in `query.spec.ts`, where the builder is what is under test.

**The export assertions use batch 8's recipe.** A page-initiated download is inert in a
headless sandbox, so waiting for Playwright's `download` event would hang. `addInitScript`
instruments `URL.createObjectURL`, replaces `HTMLAnchorElement.prototype.click`, and hashes
the blob — which also sees the exact bytes and the `Blob.type` the application chose rather
than whatever a browser wrote to a temporary directory.

**Batch 8's hashes cannot be re-asserted, and the test does not pretend they can.** pagila
randomises `last_update` when the data file is loaded, so the 605-byte CSV and its SHA-256
in `08-exports.md` §3 are facts about *that* load of the database; this backend has been
`reset` since. The test hides `last_update` through the schema tree — which CSV honours and
JSON and XML deliberately do not, and both halves of that are asserted — and pins the exact
text of the other three columns, which is fixed data.

**`e2e/globalSetup.ts` checks the two preconditions it cannot create** — PostgREST
answering, and `change_log` existing — and fails with the command to run, rather than
letting a missing backend surface as a selector timeout twenty lines into the first spec.

`e2e/` and `playwright.config.ts` are in `tsconfig.json`'s `include`, so `pnpm typecheck`
checks the suite and `pnpm lint` holds it to the same `strictTypeChecked` rules as the
application. **That cost four real fixes rather than being a formality**: `no-unsafe-*` on
the login response (which now goes through the application's own `loginResponseSchema`, so
the helper doubles as a check that batch 3's schema still matches the live server), the `as`
ban at the captured-blob boundary, an unbound prototype method, and a misused spread.

CI gets a second job rather than a fifth step, because it needs a database the four gates
deliberately do not. `.claude/scripts/backend.sh` grew a `uname` check so `need_docker` does
not reach for `open -a Docker` on a Linux runner.

### 5. Four defects, three of them found by the suite

| # | where | defect |
|---|---|---|
| 1 | `RightPane` | **The ten-row preview could overwrite a query's results.** Two requests run for one table by design — a preview while `columns` is empty, the real query when they arrive — and a `useMutation` does not cancel its predecessor. Logging in makes it visible: the OpenAPI document is keyed on the token, so a login refetches the schema, the effect re-runs, and a second preview goes out; if it lands after the query, ten unfiltered rows replace the results **while the address bar still says the query**. Right link, wrong rows — the mirror image of the bug batch 9's `selectTable` guard fixed. Reproduced about one run in six. Fixed with `latestRequestUrl`, a ref holding the current request's URL, which `onSuccess` and `onError` check. |
| 2 | `DataTable` | **Logging out left row editing switched on.** The card's absence before login was an accident of load order, not a check: `DbSchema` does not ask for primary keys without a token, so `dbPkInfo` is empty. Log in and out again and it stays — card, Submit, New Row dialog and the grid's checkbox column all remained, `token()` quietly returned `null`, and the next write went out as `anon` and came back 401 with no hint that the session was the reason. |
| 3 | `NewRow` | **Every row inserted through the New Row dialog was audited as `public`.** `postReqToChangeLog` took the user name as its ninth parameter; two call sites passed `this.props.userName` and `NewRow` passed the literal `"public"`. The parameter is gone — `DataTable` reads it itself — because a parameter every caller must fill in with the same value is a parameter waiting to be filled in with something else. |
| 4 | `DbSchema` | **36 duplicate DOM ids**, costing the login form its accessible field names. §3. |

Defect 3 is the one this batch is most pleased to have caught, because it is invisible from
the outside: the write succeeds, the snackbar is silent, and the audit trail quietly records
the wrong person. It needed a test that read the row back out of PostgreSQL.

### 6. Deployment

`docs/adr/0002-deployment.md`. **A Docker image: `dist/` served by nginx.**

```bash
docker build -t postgui .
docker run --rm -p 8080:8080 -e POSTGUI_CONFIG="$(cat my-config.json)" postgui
```

`node:24-alpine` builds, `nginx:1.27-alpine` serves, and the container runs as the
unprivileged `nginx` user on 8080 so it needs no added capability to bind its port. The
bundle budget runs inside the image build, so an image over budget fails to build rather
than shipping.

**The configuration is decided at `docker run`, not at `docker build`,** and that took a
small change to the application. `src/data/config.json` is a build-time import — right for
the type safety batch 2 bought, wrong for an artifact whose whole premise is that it points
at *someone else's* PostgREST. `index.html` now loads `/postgui-config.js` as a **classic**
script: classic scripts run before deferred module scripts, so `window.__POSTGUI_CONFIG__`
is set before `configModel.ts` evaluates and nothing had to become asynchronous.
`public/postgui-config.js` in the repository sets nothing, so `pnpm build` and every test
behave exactly as before; `docker/entrypoint.sh` rewrites it at container start from
`POSTGUI_CONFIG` or a mounted `/config.json`. `resolveConfig` validates the injected object
against the same Zod schema as the bundled one and **falls back to the bundle** when it does
not match — an operator's typo must not take down a deployment that was working a minute
earlier — and `src/data/models/configModel.test.ts` pins the precedence and both fallbacks.

`docker/nginx.conf` is derived from `scripts/Sample NGINX Config File.txt`, which is where
`try_files $uri /index.html` comes from: the SPA fallback batch 9's routes need was written
down in this repository in 2019. Four parts of the sample are deliberately dropped, and the
file says why: TLS termination, the PostgREST reverse proxy, rate limiting, and `expires 3h`
for everything. The last is a real bug fix — Vite fingerprints assets, so those want a year
and `index.html` wants `no-store`; one policy for both meant a deploy took up to three hours
to reach a browser *and* that fingerprinted assets were re-fetched for no reason.

`docker/security-headers.conf` is a separate file because of one nginx rule that is silent
when you get it wrong: **`add_header` is inherited from the enclosing block only when the
current block declares none.** The first version put the three security headers in `server`
and a `Cache-Control` in each `location`, and the effect was that every HTML response
carried no security headers at all. Caught with `curl -I`.

Rejected, with reasons, in the ADR: a tarball plus the nginx sample (unreproducible), GitHub
Pages / Netlify (the databases this tool is pointed at are usually inside an institutional
network; a hosted page that cannot reach the database is not a deployment), a Node server (a
runtime and a CVE feed to do what nginx does in a config file), and Caddy (simpler TLS,
which this container should not be terminating anyway).

Nothing is published. Building the image is one command; publishing it is the owner's
decision, as ADR 0001's ground rules require.

## Testing proof

### The four gates, from a clean state

```
$ pnpm typecheck
> tsc --noEmit
(no output)

$ pnpm lint
> eslint . --max-warnings 0
(no output)          exit 0

$ pnpm test
> vitest run
 Test Files  21 passed (21)
      Tests  258 passed (258)

$ pnpm build
✓ 1767 modules transformed.
✓ built in 2.32s

bundle budget
  initial load (what dist/index.html references)
    assets/index-C-D_nTp1.js                       826.16 kB  gzip:  258.79 kB
    assets/index-DO8hFj0R.css                        1.02 kB  gzip:    0.34 kB
    postgui-config.js                                0.96 kB  gzip:    0.54 kB
    = initial                                      828.15 kB  gzip:  259.68 kB  budget 275 kB
  deferred (fetched on demand, not part of the initial load)
    assets/DataTable-CcH6STSi.js                   511.95 kB  gzip:  155.77 kB
    assets/QueryBuilderPane-CxWF7Us-.js            129.66 kB  gzip:   39.26 kB
    assets/QueryBuilderPane-CznClldK.css            22.75 kB  gzip:    2.23 kB
    assets/Switch-B5CcASQx.js                        9.73 kB  gzip:    3.29 kB
    = total shipped                               1502.24 kB  gzip:  460.22 kB  budget 490 kB
```

258 tests, up from batch 10's 249: `src/utils/debounce.test.ts` (4) and
`src/data/models/configModel.test.ts` (5). Nothing was removed or weakened. Two assertions
in `RightPane.test.tsx` became `findByText` instead of `getByText`, which waits for the
query builder's chunk and changes nothing about what is asserted.

### The bundle, before and after

Every figure is a clean `pnpm build` with `node_modules/.vite` and `dist/` removed.

| | raw | gzipped |
| --- | --- | --- |
| batch 10, one chunk (JS + CSS) | 1,574.76 kB | 483.92 kB |
| − `lodash` | 1,497.95 kB | 455.30 kB |
| **initial load, after splitting** | **828.15 kB** | **259.68 kB** |
| deferred | 674.09 kB | 200.55 kB |
| total shipped | 1,502.24 kB | 460.22 kB |

**Initial-load gzip is down 46.3% against batch 10** (483.92 → 259.68 kB); raw is down 47.4%.
Total shipped is within 5 kB of where it started, which is the point — nothing was deleted
except lodash, the weight moved.

The budget fails the build. Lowering `initialGzipKb` from 275 to 250 and rebuilding:

```
Error: Bundle budget exceeded:
  initial load, gzipped: 258.32 kB exceeds the 250 kB budget

Either find the weight (dist/bundle-report.json lists every chunk) or raise the budget in
vite.config.ts deliberately, with a note saying what bought the bytes.
[ELIFECYCLE] Command failed with exit code 1.
```

And the split is real rather than a rearrangement of the manifest: loading
`/db/0/table/actor` from the deployed container fetches four scripts, and `dist/index.html`
references only the first.

```
postgui-config.js, index-C-D_nTp1.js, QueryBuilderPane-CxWF7Us-.js,
Switch-B5CcASQx.js, DataTable-CcH6STSi.js
```

### The change log, measured on a cold reset

```
$ .claude/scripts/backend.sh reset
$ curl -s http://127.0.0.1:3001/rpc/primary_keys | jq length
71
$ curl -s http://127.0.0.1:3001/ | jq '.definitions | length'
23
$ TOK=$(curl -s -X POST .../rpc/login -d '{"email":"admin@postgui.local","pass":"postgui"}' | jq -r '.token')
$ curl -s http://127.0.0.1:3001/ -H "Authorization: Bearer $TOK" | jq '.definitions | length'
24
$ curl -s -o /dev/null -w '%{http_code}' -X POST http://127.0.0.1:3001/change_log -H "Authorization: Bearer $TOK" ...
201
```

And through the UI, which is what actually matters. `e2e/edit.spec.ts` arms a
`MutationObserver` before each write and collects every snackbar that appears while it is in
flight, then asserts `"Error committing CHANGE LOG!"` is not among them — and reads the
audit row back out of PostgreSQL:

```
✓ a new row is inserted, appears in the grid, and is written to the change log
✓ a cell edit reaches PostgreSQL, and is audited with its old and new value
✓ a row selected for deletion is deleted on Submit
```

The cell-edit test checks `column_changed`, `old_value` and `new_value` against
`BEFORE`/`AFTER`, and the insert test checks `user_name` against `admin@postgui.local` —
which is how defect 3 was found, because it read `public`.

### The end-to-end suite

```
$ pnpm test:e2e
Running 29 tests using 1 worker
  ✓  1 [chromium] › e2e/a11y.spec.ts:73:1 › the table route has no axe violations (1.4s)
  ✓  2 › the login dialog has no axe violations (1.0s)
  ✓  3 › a built query has no axe violations (1.5s)
  ✓  4 › the edit card, the grid's checkbox column and the New Row dialog have no axe violations (2.3s)
  ✓  5 › the history pane has no axe violations (1.0s)
  ✓  6 › the login form's fields have accessible names (272ms)
  ✓  7 › the document has one h1 and a heading outline under it (419ms)
  ✓  8 › the keyboard reaches the schema tree, the builder and Submit (803ms)
  ✓  9 › the Submit button can be reached and pressed from the keyboard (473ms)
  ✓ 10 › a feature-discovery overlay is announced, is dismissible with Escape, and is silent when closed (853ms)
  ✓ 11 [chromium] › e2e/browse.spec.ts › the schema tree lists pagila's tables, from the live OpenAPI document (467ms)
  ✓ 12 › selecting a table shows its columns, its foreign-key chips and ten preview rows (937ms)
  ✓ 13 › a table with no primary key loads, and says the rows are read-only (472ms)
  ✓ 14 › the landing route renders, which is the white-screen regression (535ms)
  ✓ 15 [chromium] › e2e/edit.spec.ts › a new row is inserted, appears in the grid, and is written to the change log (1.2s)
  ✓ 16 › a cell edit reaches PostgreSQL, and is audited with its old and new value (917ms)
  ✓ 17 › a row selected for deletion is deleted on Submit (877ms)
  ✓ 18 [chromium] › e2e/export.spec.ts › the CSV export writes the bytes, quirks and all (731ms)
  ✓ 19 › JSON and XML export whole rows, including the columns CSV was told to hide (935ms)
  ✓ 20 › the export follows the query, not the table (669ms)
  ✓ 21 [chromium] › e2e/login.spec.ts › a valid password logs in, and the edit feature appears with the session (632ms)
  ✓ 22 › a wrong password is refused and the session stays logged out (299ms)
  ✓ 23 › the read-only user gets a session but no edit rights (616ms)
  ✓ 24 › logging out drops the session and disables editing again (687ms)
  ✓ 25 [chromium] › e2e/query.spec.ts › a rule built in the builder becomes a filter, an address and a row count (1.6s)
  ✓ 26 › a shared link opened cold reproduces the query, the rows and the builder (473ms)
  ✓ 27 › a truncated ?query= opens the table with an empty builder and says so (440ms)
  ✓ 28 › Back steps through the queries that were run (694ms)
  ✓ 29 › the query that is run reaches PostgREST as the filter the builder composed (535ms)

  29 passed (25.1s)
```

The filter assertion is an exact string read off the wire, quotes and all:

```
http://localhost:3001/film?and=(rating.eq."PG-13",length.gt.150)&limit=25000
```

And the CSV assertion is the exact bytes, with `last_update` hidden so the fixture is stable:

```
"actor_id","first_name","last_name"
1,"PENELOPE","GUINESS"
2,"NICK","WAHLBERG"
…
10,"CHRISTIAN","GABLE"
```

244 bytes, `text/csv`, every string cell quoted whether it needs it or not, the numeric
primary key bare, and no trailing newline — every quirk batch 8 preserved.

### Accessibility, before and after

The landing route, axe with no suppressions:

```
before                                                            after
[critical] button-name          1 node                            (none)
[serious]  aria-input-field-name 1 node
[serious]  color-contrast        3 nodes
[serious]  list                  2 nodes
[moderate] landmark-one-main     1 node
[moderate] page-has-heading-one  1 node
[moderate] region               38 nodes
```

The two contrast fixes that are visible:

<figure>
<img src="assets/11-before-appbar.png">
<figcaption>Before. The LOGIN button is white on grey — 1.32:1, which is very close to
invisible — and the search field's placeholder and typed text are MUI's near-black
<code>text.primary</code> on indigo, 3.53:1.</figcaption>
</figure>

<figure>
<img src="assets/11-after-appbar.png">
<figcaption>After. LOGIN is dark on grey, which is what Material-UI v4 actually drew before
MUI 7 changed what <code>color="inherit"</code> resolves to; the search field inherits the
app bar's white.</figcaption>
</figure>

<figure>
<img src="assets/11-before-chip.png">
<figcaption>Before: the row-count chip in <code>pink.A400</code>, 4.18:1 on
white.</figcaption>
</figure>

<figure>
<img src="assets/11-after-chip.png">
<figcaption>After: the same chip in <code>pink.A700</code>, 5.79:1. A shade the theme
already declared, so it is still recognisably the same pink.</figcaption>
</figure>

<figure>
<img src="assets/11-before-logindialog.png">
<figcaption>Before. The two fields here had <em>no accessible name at all</em> — pagila has
a <code>customer.email</code> column, the schema tree gave its list item
<code>id="email"</code>, and this input's <code>&lt;label for="email"&gt;</code> resolved to
that list item instead. The LOGIN action is <code>#f50057</code> on white.</figcaption>
</figure>

<figure>
<img src="assets/11-after-logindialog.png">
<figcaption>After. Identical apart from the LOGIN label's darker pink — the important
change is invisible: the ids are namespaced, so the labels reach the inputs and
<code>getByLabel("Email Address")</code> finds a field.</figcaption>
</figure>

<figure>
<img src="assets/11-after-landing.png">
<figcaption>The whole landing route at the end of the programme: <code>actor</code> from the
live pagila database, the schema tree with its foreign-key chips, the query builder, the
ten-row preview, and the download pane.</figcaption>
</figure>

### The deployment, verified against a running container

```
$ docker build -t postgui .            # bundle budget runs inside the build
$ docker run -d -p 8080:8080 -e POSTGUI_CONFIG='{"databases":[{"title":"Deployed pagila", …}]}' postgui

postgui: configuration written to /usr/share/nginx/html/postgui-config.js
         from the POSTGUI_CONFIG environment variable.

$ docker exec … id
uid=101(nginx) gid=101(nginx) groups=101(nginx)

$ curl -sI http://127.0.0.1:8080/
HTTP/1.1 200 OK
Server: nginx
X-Content-Type-Options: nosniff
X-Frame-Options: DENY
Referrer-Policy: strict-origin-when-cross-origin
Cache-Control: no-store

$ curl -sI http://127.0.0.1:8080/assets/index-C-D_nTp1.js
HTTP/1.1 200 OK
X-Frame-Options: DENY
Cache-Control: public, max-age=31536000, immutable

$ curl -o /dev/null -w '%{http_code}' 'http://127.0.0.1:8080/db/0/table/actor/?query=%7B%7D'
200                                    # the SPA fallback
$ curl -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/assets/nope.js
404                                    # and not for a missing asset

$ docker run -v ./config.json:/config.json:ro …
window.__POSTGUI_CONFIG__ = {"databases":[{"title":"From a mounted file", …}]};

$ docker run -e POSTGUI_CONFIG='{not json' …
postgui: the configuration in the POSTGUI_CONFIG environment variable does not look like
         a JSON object. Refusing to start.
```

And in a real browser against the image, with the configuration injected at `docker run`:

<figure>
<img src="assets/11-deployed.png">
<figcaption>PostGUI served by the nginx container on :8080, pointed at the local PostgREST
by <code>POSTGUI_CONFIG</code> — the app bar reads "Deployed pagila", which is a title that
exists nowhere in the bundle. Zero console errors; the four chunks fetched separately.
</figcaption>
</figure>

### Console

The production build, driven through the whole journey — load a table, log in, enable
editing, open and cancel the New Row dialog, build and run a query, open the history pane,
open Help, type in the search field, change an export option, log out:

```
(no console output at all)
```

The same journey on the dev server:

```
[debug] [vite] connecting...
[debug] [vite] connected.
[info]  Download the React DevTools for a better development experience: https://react.dev/link/react-devtools
```

**Zero errors, zero warnings, zero failed requests.**

### `set-state-in-effect`, re-measured

Still exactly eight, in the same five files. Switching the rule to `"error"` and running
`eslint .`:

```
src/components/Downloads.tsx:209:5
src/components/HistoryPane.tsx:166:5
src/components/NewRow.tsx:159:7
src/components/RightPane.tsx:400:5
src/components/RightPane.tsx:455:7
src/components/RightPane.tsx:479:7
src/components/Screen.tsx:169:5
src/components/Screen.tsx:325:7
✖ 8 problems (8 errors, 0 warnings)
```

Batch 10 handed these to batch 11 and **batch 11 is not doing them**, which is a decision
rather than an omission. See "What is left undone" below.

## What is left undone

Written plainly, because a final report that reads as if everything was finished is worth
less than one that says where the edges are.

- **`react-hooks/set-state-in-effect`, eight sites, still off.** Batch 10 named them and
  assigned them here. They are all "a prop changed, so reset the state derived from it", and
  the rule is right that an effect is not the best expression of that — React's answers are
  a `key` or deriving during render. But `RightPane`'s three and `Screen`'s two *are* the
  address-keyed architecture of batches 7 and 9, pinned by `RightPane.test.tsx`'s re-render
  guard and `router.test.tsx`. Re-expressing them is a design change to how this application
  decides what is on screen, and doing it in the same batch as an end-to-end suite, an
  accessibility pass, a code split and a deployment would be doing it badly. It is a batch of
  its own and it now has 29 end-to-end tests to be checked against, which it did not before.
- **MUI stays on 7.3.11.** Batch 10 confirmed v7 already declares React 19 support, so the
  v7 → v9 interlude has no forcing function. It stays deferred.
- **No PostgREST < 9 compatibility profile, and there never can be one.** Worth recording
  once more so nobody re-opens it: PostgREST 8 and earlier set each request header as its own
  PostgreSQL GUC named `request.header.<name>`, and PostgreSQL 14 tightened custom-parameter
  naming to reject the hyphens those names contain. PostgREST 8.0.0 starts against
  PostgreSQL 18 happily and then fails *every* request carrying a hyphenated header —
  `User-Agent` included, so every browser and every `curl` — with
  `42602 invalid configuration parameter name "request.header.user-agent"`. A live old-server
  profile is **impossible**, not merely unbuilt. The client still accepts both response
  shapes PostgREST 7 and 12+ produce and `src/api/schemas.test.ts` tests that against
  documents captured five years apart, which is the part that can be true.
- **`Downloads.tsx` is still the one component the React Compiler skips**, for a `finally`
  clause it cannot lower yet. Worth re-checking when `babel-plugin-react-compiler` implements
  it rather than contorting the code now.
- **`zod` is 97 kB raw / 27 kB gzipped of the entry chunk** and is the largest single thing
  left in it after React and MUI. `zod/mini` would cut it substantially and means rewriting
  every schema in the repository — the boundary work batches 3, 7 and 9 built. Measured and
  named, not attempted.
- **The four class components remain** — `DataTable` (950 lines), `DbSchema`'s class half,
  `FeatureDiscoveryPrompt` and `Circles`. None blocks anything and all four are invisible to
  the React Compiler.
- **No screen-reader testing, and the grid's keyboard model is unaudited beyond axe.** §3.
- **A tree-wide Biome reformat has still not been run.** `pnpm format:check` reports
  unformatted files and no gate depends on it, exactly as batch 2 left it.
- **The image is not published anywhere**, and neither is anything else in this programme.

## What the brief got wrong

Every batch from 5 onward found something wrong in its brief, and this one keeps the streak.

- **"creating it moves … `definitions` 23 → 24"** — only for an authenticated edit user. The
  anonymous document is unchanged, because the shipped SQL grants the table to `edituser`
  alone. §1.
- **"those numbers are pinned across batches 1–10 and `schemas.test.ts`"** — not
  `schemas.test.ts`. Its `toHaveLength(23)` reads a PostgREST 7.0.1 document captured on
  `origin/v2` in 2021, which has nothing to do with the local stack and does not move. §1.
- **"Circles … paints a full-screen overlay"** — close enough to act on, and not literally
  what it does. `styles.root` is a zero-size positioning context whose only property is a
  `z-index`; the 900 px circle is an absolutely positioned child. That matters in practice:
  Playwright reports the prompt's root as *hidden* even while the overlay is on screen, so
  `e2e/a11y.spec.ts` asserts `toBeAttached` on the dialog and `toBeVisible` on the caption.
