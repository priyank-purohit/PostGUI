---
batch: 3
name: Type the PostgREST boundary
phase: A — Foundation
status: complete
commits: aa932ae, 00be151, 3d330d8, 2e450c9, 5f389bf, f080e3f
---

## Purpose

Every `any` in this codebase originates at the network boundary. `JSON.parse` is typed as
returning `any` in TypeScript's own lib definitions, so `noImplicitAny` does not catch it —
which is precisely why batch 2 chose type-aware linting over Biome's syntactic checks.

`src/utils/library.ts:6` was the clearest case: `getValueFromConfig` had no return type and
wrapped `JSON.parse(JSON.stringify(file))`, spreading `any` through the whole application
from a single function.

This batch is deliberately placed before the React and MUI upgrades because it is
view-agnostic. Fetching, validating, and typing the PostgREST contract will not be rewritten
by a rendering change, so doing it first avoids doing it twice.

It also carries the three bugs that live at that boundary — a login that granted itself a
session the server never authorised, an error message that had been lying for eight years,
and an XSS sink pointed at somebody else's database.

## Work summary

### The new boundary: `src/api/`

| file | lines | what it owns |
| --- | ---: | --- |
| `src/api/schemas.ts` | 189 | Zod schemas for all five response shapes, plus PostgREST's error body |
| `src/api/client.ts` | 328 | every request, on `fetch` + `AbortController`; parses before returning |
| `src/api/errors.ts` | 93 | `ApiFailure`, a closed set of six failure kinds, and `ApiError` |
| `src/api/messages.ts` | 113 | one sentence per (endpoint, failure) pair — the user-facing copy, in one greppable place |
| `src/api/queries.ts` | 148 | the TanStack `QueryClient`, the cache keys, and cancellation |

Nothing in those files hands out `any`, there is not one `as` in the repository, and the
only escape hatch — an `eslint-disable` with a mandatory justification — is unused.

**The five schemas.** `GET /`, `GET /rpc/foreign_keys`, `GET /rpc/primary_keys`,
`POST /rpc/login`, and table rows. Two decisions in them are load-bearing and easy to
mistake for sloppiness:

- **Objects are loose, not strict.** PostgREST adds keys between versions and a new key is
  not a failure. What matters is that the keys we *read* exist with the type we assume.
- **Empty is valid.** `primary_keys()` returning `[]` parses. Saying "this database reports
  no primary keys" is the *caller's* job, and it is a different sentence from "this database
  has no `primary_keys` function". Conflating those two is the bug below.

**Fixtures, not hand-written examples.** `src/testUtils/fixtures/` holds five captured
responses: the two OpenAPI documents from `origin/v2` (PostgREST 7.0.1, authenticated and
anonymous — cherry-picked per ADR 0001 decision 2), and three captured from the local
PostgREST 12.2.3 + pagila stack while writing this batch. A five-year version spread is the
only honest way to decide how strict the schemas may be, and it immediately paid: see
"Things that surprised us" below.

### The typed client, and the end of `axios`

`axios` and `axios-cancel` are **removed from `package.json`**. Six modules imported axios
directly (`Auth`, `DbSchema`, `RightPane`, `DataTable`, `Downloads`, `NewRow`), every call
returning `AxiosResponse<any>`. All of them now go through `src/api/client.ts`.

Cancellation was the interesting part. `axios-cancel` works by mutating the global axios
instance, and it was installed in exactly one place — `RightPane.js` module scope — which
`DbSchema.componentWillUnmount`'s `axios.cancelAll()` then silently depended on. Batch 2's
`src/setupTests.js` carried an `axiosCancel(axios, …)` call for no reason other than that
rendering `DbSchema` on its own threw without it. That call is gone, and
`src/components/DbSchema.test.tsx` renders `DbSchema` importing no other component, which
is the direct proof the coupling is gone.

### TanStack Query, imperatively

ADR 0001 picks TanStack Query for server state. It arrives here at the imperative surface —
`queryClient.query` and `cancelQueries` — because every component in `src/components` is
still a React 16 class and hooks cannot be called from one. What it already buys: request
deduplication (`DbSchema` and `RightPane` both want the OpenAPI document; one round trip
serves both), a cache that survives a database switch, and per-request `AbortSignal`s that
replaced the global plugin. `QueryClientProvider` is mounted in `App.tsx` so batch 4 can
switch to `useQuery` by deleting code rather than adding wiring.

**Recorded honestly:** `@tanstack/react-query@5` declares `peerDependencies: { react:
"^18 || ^19" }`, and its hooks call `React.useSyncExternalStore`, which React 16.13 does not
have. The imperative client and the provider do not, which is why this is safe today and
why `CLAUDE.md` now says no `useQuery` may be added before batch 4.

### `config.json` is a boundary too

Batch 2's finding was that converting `require("../utils/library.ts")` into a real import
revealed no types, because `library.ts` had none to give. `config.json` is parsed once
against a Zod schema in `src/data/models/configModel.ts`, and the five accessors are generic
over that schema's *declared* keys:

```ts
export function getDbConfig<K extends DatabaseConfigKey>(
  dbIndex: number,
  option: K,
): NonNullable<IConfigDatabase[K]> | null
```

`getDbConfig(0, "url")` is `string | null`; `getDbConfig(0, "foreignKeySearch")` is
`boolean | null`; `getDbConfig(0, "nonsense")` is a compile error. `library.ts` went from
114 lint findings to 0 and left the legacy grace list.

### Converted to TypeScript

| | from | to |
| --- | --- | --- |
| `Auth` | `Auth.js`, 121 lines | `Auth.ts`, 197 lines |
| `DbSchema` | `DbSchema.js`, 1,036 lines | `DbSchema.tsx`, 950 lines |

`DbSchema` needed a state restructure before it could be typed at all. It used to write the
*contents of somebody else's database* into React state as keys —
`this.setState({ [tableName]: columns })`, plus one
`this.state[table + column + "Visibility"]` entry per column. Those are now two plain
records, `columnsByTable` and `hiddenColumns`.

`RightPane.js` was touched only where this batch required: the axios import, the
`axiosCancel(axios)` module-scope call, `fetchOutput`, and the two cancel sites. Its 16
string refs (`this.refs.queryBuilder`) were not touched — batches 4 and 7 own those lines.

## The three bugs

### 1 — `Auth.js` granted itself a session the server never authorised

The shipped code:

```js
let data = rawResp.data[0];
this._setStatusTokenExpiry(true, data.token, data.tokenExpiry);
// ...
this.jwtTokenExpiry = expiry >= 0 ? expiry : Date.now() + 60 * 60 * 1000;
```

`scripts/Authentication.sql` declares `login()` as returning `basic_auth.jwt_token`, which
is a one-column composite: `(token text)`. **It has never returned `tokenExpiry`.** So
`data.tokenExpiry` was `undefined`, `undefined >= 0` is `false`, and the client awarded
itself a one-hour session on the strength of a field the server never sent.

`api/client.login()` now validates against `loginResponseSchema`, which requires
`tokenExpiry` to be a number, and `Auth` separately rejects a well-formed expiry that is
already in the past. `App` carries the resulting sentence in state and shows it.

### 2 — every `.catch` in `DbSchema.js` conflated four different failures

`DbSchema.js` attached one `.catch` to each of its three requests and wrote a fixed sentence
from inside it. All three sentences claimed the endpoint was missing. So:

| what actually happened | what the user was told |
| --- | --- |
| the server was not running | "Foreign keys function does not exist in database." |
| `primary_keys()` was not installed | "Primary keys function does not exist in database." |
| `primary_keys()` returned `[]` | "Primary keys function does not exist in database." |
| `primary_keys()` returned the wrong shape | "Primary keys function does not exist in database." |

The third row is the one that mattered. Before batch 1's SQL fix, `primary_keys()` read the
permission-filtered `information_schema.table_constraints` and returned `[]` to every
non-owner role — i.e. to every real deployment. `response.data[0]["primary_keys"]` on `[]`
threw a `TypeError`, the catch blamed the installation, and the actual permissions bug was
invisible from 2017 to 2025.

Failures are now a closed set (`src/api/errors.ts`): `unreachable`, `missing` (404),
`unauthorized` (401/403), `http`, `malformed` (Zod rejected it), `aborted`. "Valid but
empty" is deliberately *not* in that set — it is a success, and `describeEmpty()` covers it.
When the server is unreachable, `DbSchema` now says so **once**, rather than letting three
requests fail for the same reason and race three wrong sentences into the same snackbar.

### 3 — `DataTable.js` rendered database values as markup

`renderEditableCell` painted each cell with
`dangerouslySetInnerHTML={{ __html: this.state.data[i][col] }}` — raw column values from a
database PostGUI exists to point at, injected into the DOM as markup. It is a React text
child now, and the read side moved from `e.target.innerHTML` to `e.target.textContent`.
That also removes a silent round trip: the old code wrote markup in and read markup back
out, so a value containing `&` or `<` was rewritten on every edit.

## Testing proof

### All four gates, from a clean state

`node_modules/` and `dist/` were deleted first.

```text
$ node --version
v24.15.0
$ pnpm --version
11.1.3

$ pnpm install --frozen-lockfile
Done in 4.1s using pnpm v11.1.3
--- exit 0 ---

$ pnpm typecheck
$ tsc --noEmit
--- exit 0 ---

$ pnpm lint
$ eslint . --max-warnings 1491
✖ 1491 problems (0 errors, 1491 warnings)
--- exit 0 ---

$ pnpm test
$ vitest run
 RUN  v4.1.11 /Users/priyankpurohit/Code/github/PostGUI
 Test Files  10 passed (10)
      Tests  64 passed (64)
   Duration  1.50s
--- exit 0 ---

$ pnpm build
$ vite build
vite v7.3.6 building client environment for production...
✓ 861 modules transformed.
dist/index.html                     0.44 kB │ gzip:   0.29 kB
dist/assets/index-BRSZde6G.css     18.89 kB │ gzip:   3.98 kB
dist/assets/index-B4wpBC-7.js   1,012.44 kB │ gzip: 303.83 kB
✓ built in 1.26s
--- exit 0 ---
```

### The lint ratchet: 2,072 → 1,491

**−581 findings, −28%.** `--max-warnings` is lowered to 1491 and two files left the legacy
TypeScript grace list, so they are now held to the full `strictTypeChecked` standard from
their first line.

| file | before | after | |
| --- | ---: | ---: | ---: |
| `src/components/DbSchema.js` → `.tsx` | 335 | **0** | −335 |
| `src/utils/library.ts` | 114 | **0** | −114 |
| `src/components/DataTable.js` | 379 | 355 | −24 |
| `src/components/Auth.js` → `.ts` | 24 | **0** | −24 |
| `src/components/HistoryPane.tsx` | 136 | 119 | −17 |
| `src/components/LeftPane.tsx` | 17 | **0** | −17 |
| `src/components/RightPane.js` | 280 | 266 | −14 |
| `src/components/Navigation.js` | 37 | 26 | −11 |
| `src/components/App.tsx` | 43 | 36 | −7 |
| `src/components/DbPicker.tsx` | 16 | 10 | −6 |
| everything else | 691 | 679 | −12 |

By rule — the `no-unsafe-*` family is the point, and it is where the reduction landed:

| rule | before | after | |
| --- | ---: | ---: | ---: |
| `no-unsafe-member-access` | 642 | 483 | −159 |
| `no-unsafe-assignment` | 410 | 307 | −103 |
| `prefer-const` | 284 | 207 | −77 |
| `restrict-plus-operands` | 129 | 75 | −54 |
| `no-unsafe-call` | 154 | 103 | −51 |
| `no-unsafe-argument` | 133 | 102 | −31 |
| `no-unnecessary-condition` | 48 | 17 | −31 |
| `no-explicit-any` | 34 | 18 | −16 |
| `no-unsafe-return` | 25 | 11 | −14 |

Removed from `legacyTypeScriptFiles`: `src/utils/library.ts`, `src/components/LeftPane.tsx`.
Removed from `legacyTypeScriptRules`: `@typescript-eslint/no-unused-vars`.

### The happy path did not change

Captured with the `browser-test` skill at 1440×900 against the live pagila stack, logged in
as `admin@postgui.local`, on the batch-2 dev server before and the batch-3 dev server after.

<figure>
<img src="assets/03-after-00-normal.png">
<figcaption>The normal logged-in state after the batch. The before shot is
byte-identical — both files are SHA-1 01789a3c880b49009dc68901085fd86d75303309, and a
pixel-by-pixel comparison reports 0 differing pixels out of 1,296,000.</figcaption>
</figure>

The query builder, the `Content-Range` row count and the CSV export all go through the new
client. Exercised end to end against the live backend:

<figure>
<img src="assets/03-after-08-querybuilder.png">
<figcaption>A rule built in jQuery-QueryBuilder (first_name equal PENELOPE), submitted
through <code>api/client.fetchRows</code>: "Displaying 4 of 4 rows", parsed from the
Content-Range header the typed client now returns verbatim.</figcaption>
</figure>

CSV export, with `URL.createObjectURL` instrumented to capture the blob:

```text
{ type: "text/plain", size: 284,
  head: "\"actor_id\",\"first_name\",\"last_name\",\"last_update\"\n
         1,\"PENELOPE\",\"GUINESS\",\"2026-09-14T03:36:04.849829+00:00\"\n
         54,\"PENELOPE\",\"PINKETT\",\"2022-07-22T00:37:55.453234+00:00\"..." }
```

Console after a clean load: one pre-existing Material-UI ref warning from `Help.js` and the
two legacy-lifecycle warnings batch 2 recorded. No new errors.

### Bug 2, demonstrated: four states, four sentences

Each state was produced on the live backend and photographed. The "before" runs are the
batch-2 commit (`77619bb`) with `node_modules` reinstalled at that lockfile.

#### The server is not running (`docker stop postgui-api`)

<figure>
<img src="assets/03-before-04-server-down.png">
<figcaption>Before — nothing is listening on :3001 at all, and PostGUI reports "Foreign
keys function does not exist in database." This is the message CLAUDE.md used to document
as the expected offline state.</figcaption>
</figure>

<figure>
<img src="assets/03-after-04-server-down.png">
<figcaption>After — "Cannot reach the database at http://localhost:3001/. The server may be
down, or the URL in config.json may be wrong." One sentence, not three: the foreign-key and
primary-key requests failed for the same reason and are suppressed.</figcaption>
</figure>

#### `primary_keys()` exists and returns `[]`

<figure>
<img src="assets/03-before-02-pk-empty.png">
<figcaption>Before — the function is installed, callable, and answered <code>[]</code>.
PostGUI says "Primary keys function does not exist in database." This is exactly the state
every real deployment was in from 2017 to 2025.</figcaption>
</figure>

<figure>
<img src="assets/03-after-02-pk-empty.png">
<figcaption>After — "This database reports no primary keys, so row editing stays
disabled."</figcaption>
</figure>

#### `DROP FUNCTION primary_keys()`

<figure>
<img src="assets/03-before-03-pk-missing.png">
<figcaption>Before — the function really is gone and PostgREST answers 404. PostGUI says
"Primary keys function does not exist in database."</figcaption>
</figure>

**This screenshot and the `[]` one above are byte-identical**, SHA-1
`6acae5e5f81be6d8a773966b9cbf5688ba769910` both. Two completely different backend states,
one pixel-for-pixel identical screen. That is the bug, photographed.

<figure>
<img src="assets/03-after-03-pk-missing.png">
<figcaption>After — "This database has no primary_keys() function — it answered 404. Install
it from scripts/CREATE FUNCTION.sql, or switch it off in config.json." The only state that
now makes this claim is the one where it is true.</figcaption>
</figure>

#### `primary_keys()` returns `[{"table":"actor"}]`

<figure>
<img src="assets/03-after-07-pk-malformed.png">
<figcaption>After — a fourth state that had no message of its own before: "The database
answered for primary key information in a shape PostGUI does not understand
(0.primary_keys: Invalid input: expected array, received undefined)." The Zod path names
the offending field.</figcaption>
</figure>

The same four distinctions are asserted in `src/components/DbSchema.test.tsx`, and
`src/api/messages.test.ts` asserts that no two of them share a sentence and that only the
404 case claims a missing function.

### Bug 1, demonstrated

**The historical case.** PostgREST 5–8's wire shape (a one-element array) plus
`scripts/Authentication.sql`'s `login()`, which returns only `{token}` — which is what
`Auth.js` was actually talking to:

<figure>
<img src="assets/03-before-06-login-no-expiry.png">
<figcaption>Before — the header reads LOGOUT and the edit card is present: the app believes
it is logged in. No message anywhere. This is the invented one-hour session.</figcaption>
</figure>

<figure>
<img src="assets/03-after-06-login-no-expiry.png">
<figcaption>After — "The database answered for the login response in a shape PostGUI does
not understand (tokenExpiry: Invalid input: expected number, received undefined)." The
header correctly reads LOGIN. The pink prompt is the feature-discovery overlay reappearing
because the app now knows it is not authenticated.</figcaption>
</figure>

**The case nobody had noticed.** `Auth.js` read `rawResp.data[0]`, which assumes the
PostgREST 5–8 habit of wrapping a composite return in a one-element array. PostgREST 9+
returns the bare object, so `data[0]` is `undefined` and `data.token` throws a `TypeError`
that the catch logged to the console and nowhere else:

<figure>
<img src="assets/03-before-01-login-silent.png">
<figcaption>Before, against the stock local PostgREST 12.2.3 backend — correct credentials
were submitted and accepted by the server. The header still reads LOGIN. Nothing is shown,
nothing is logged where a user would see it. <strong>The shipped PostGUI cannot log in to
any PostgREST 9 or later at all.</strong></figcaption>
</figure>

<figure>
<img src="assets/03-after-01-login-works.png">
<figcaption>After — the same credentials against the same server. LOGOUT, and the edit card
is present. <code>loginResponseSchema</code> accepts both PostgREST wire shapes.</figcaption>
</figure>

### Bug 3, demonstrated

`UPDATE actor SET first_name = '<img src=x title="payload" onerror="window.__xss=true;
document.title=…">' WHERE actor_id = 1`, then log in and switch on "Edit Table Contents".

<figure>
<img src="assets/03-before-05-xss.png">
<figcaption>Before — the first_name cell of row 1 renders a broken-image placeholder,
because the markup was injected into the DOM.</figcaption>
</figure>

Read out of the live page at that moment:

```text
cellInnerHTML : <img src="x" title="payload" onerror="window.__xss=true;document.title=…">
injectedImages: 1
window.__xss  : true
document.title: "XSS!"
```

<figure>
<img src="assets/03-after-05-xss.png">
<figcaption>After — the same row, the same edit mode. The payload renders as text.</figcaption>
</figure>

```text
cellInnerHTML : &lt;img src=x title="payload" onerror="window.__xss=true;document.title=…"&gt;
cellTextContent: <img src=x title="payload" onerror="window.__xss=true;document.title=…">
injectedImages: 0
window.__xss  : false
document.title: "DVD Rentals"
```

### Unit tests

64 tests in 10 files, up from 10 in 5. The new ones:

- **`src/api/schemas.test.ts`** — all three captured OpenAPI documents parse; `[]` parses
  for both RPC endpoints; a PostgREST error body served with a 200 does not; a login
  response with no `tokenExpiry` does not, and the failure path is `["tokenExpiry"]`.
- **`src/api/client.test.ts`** — one test per failure kind, with `fetch` stubbed: a thrown
  `fetch` is `unreachable`, 404 is `missing`, 403 is `unauthorized` carrying the server's
  own message, 502 is `http`, a 200 of the wrong shape is `malformed`, an aborted request is
  `aborted`, and `[]` is **not** a failure.
- **`src/api/messages.test.ts`** — the four `primary_keys` states produce four different
  sentences, and only the 404 one says the function is missing.
- **`src/api/queries.test.ts`** — `cancelRowQueries` / `cancelDatabaseQueries` abort the
  `AbortSignal` the query function was handed; two concurrent requests for the same document
  make one round trip; the cache is keyed by token so logging in refetches.
- **`src/components/DbSchema.test.tsx`** — renders `DbSchema` importing no other component.

The fake PostgREST in `src/testUtils/postgrest.js` moved from swapping axios's `adapter` to
swapping `globalThis.fetch`. It is still deliberately framework-agnostic — no `vi.mock`, no
msw — which is the property CLAUDE.md asks to keep.

### Bundle size

| | raw | gzipped |
| --- | ---: | ---: |
| after batch 2 | 926,120 | 277,002 |
| after batch 3 | 1,031,327 | 306,529 |
| change | **+105,207 (+11.4%)** | **+29,527 (+10.7%)** |

Stated plainly: this batch made the bundle **bigger**. `zod` and `@tanstack/react-query`
cost more than `axios` and `axios-cancel` saved. That is the price of validating every
response at runtime, and it is the trade ADR 0001 chose deliberately. Two mitigations are
already visible for later batches: Zod 4's `zod/mini` entry point exists if the cost becomes
a problem, and batch 8 removes `json2csv`, `js2xmlparser` and `dot`, which are worth more
than this together.

## Things that surprised us

- **The shipped PostGUI cannot log in to any PostgREST 9 or later.** `rawResp.data[0]`
  assumes a wire shape PostgREST stopped emitting in 2021. Against the local 12.2.3 stack
  the login dialog accepts correct credentials, the server mints a valid JWT, and the UI
  silently stays logged out. Nobody had noticed, because the only trace is a `console.error`.
  This is not the bug the brief described — it is a second one hiding behind it. Every
  "before" screenshot downstream of login in this report had to be taken against a
  deliberately restored PostgREST 5–8 response shape, because otherwise the 2019 code could
  not get far enough to fail interestingly.

- **A valid PostgREST OpenAPI document can have no `definitions` key at all.** The
  `rawUnauthenticatedResponse.json` fixture salvaged from `origin/v2` is exactly that: an
  anonymous role that can see no tables gets a document with `paths` and nothing else. The
  old code did `for (let i in data.definitions)` over `undefined`, which is legal JavaScript
  and iterates zero times, so the left pane was silently blank. That is now a fifth reported
  state: "The database exposes no tables to you. If it is not public, log in for full
  access." Nothing in the brief predicted this; the fixture found it.

- **`addForeignKeyResults` had a crash in it.** Two adjacent branches: one guarded on
  `_.find(columnArray, someString) === -1`, which is Lodash's matches-property shorthand
  over an array of strings and therefore always `undefined` — dead code — and the one next
  to it did `results[t]["columns"] = results[t]["columns"].push(x)` on a value it had just
  established was `undefined`. That path is reachable: search for a term that matches a
  table by name *and* matches a column whose foreign key points at that same table. Both are
  gone, rewritten rather than ported. `push()` also returns a length, so even the
  non-throwing version assigned a number where an array was expected.

- **`publicDBStatus` was declared `Function` in two components** and has always been a
  string. Typing `library.ts`'s accessors turned it into a compile error. `Function` is
  `any` with extra steps, and there are more of them: `LeftPane` alone had seven.

- **Batch 2's own test fixture described an impossible login.** `LOGIN_RESPONSE.tokenExpiry`
  was `3600` — neither a millisecond epoch nor a duration the code understood, and already
  in the past since 1970. It parsed, so nothing complained. Requiring the field is what made
  the wrong value visible.

- **TanStack Query rejects with its own `CancelledError`, not with the client's
  `aborted`.** Both happen, and missing either one produces an unhandled rejection in the
  console on every unmount. `isCancellation()` in `src/api/queries.ts` exists for exactly
  that; the first version of this batch shipped without it and the test suite caught it.

- **Vitest hands externalised dependencies to Node's resolver**, and React 16.14 predates
  the `exports` field, so `@tanstack/react-query`'s `import "react/jsx-runtime"` fails to
  resolve there while working fine in Vite. `test.server.deps.inline` fixes it; the entry
  can be deleted when batch 4 lands React 18.

## Things deliberately not done

- **`RightPane.js`'s string refs are untouched** (16 occurrences of
  `this.refs.queryBuilder`). Batches 4 and 7 own those lines.
- **No `useQuery`.** React 16.13 has no `useSyncExternalStore`. See batch 4.
- **`DataTable.js`, `Downloads.js`, `NewRow.js` and `EditCard.js` are still JavaScript.**
  They were edited where the client migration required it and nowhere else; they carry 823
  of the remaining 1,491 findings, and batch 10 owns them.
- **The row-level `JsonValue` type is as narrow as it can get** without generating a schema
  per table at runtime. `rows[0].foo` is `JsonValue | undefined`, not `any`, which is the
  property that matters.
- **`componentWillReceiveProps` survives in `DbSchema.tsx`.** Converting the file to
  TypeScript and rewriting its lifecycle in the same batch would have made the diff
  unreviewable. ADR 0001 assigns it to batch 4.

## Findings carried forward

- **Batch 4 (React 16→18).** `QueryClientProvider` is already mounted, so the switch from
  `queryClient.query` to `useQuery` is a deletion. Three things should be dropped at the same
  time: the `test.server.deps.inline` entry in `vite.config.ts`, the React-16 caveat in
  `src/api/queries.ts`'s header, and the `@tanstack/react-query` peer-dependency warning
  `pnpm` prints on install. `DbSchema.tsx`'s state is now plain records rather than dynamic
  keys, which makes `getDerivedStateFromProps` tractable there; the same is **not** yet true
  of `DataTable.js`.
- **Batch 6 (react-table → x-data-grid).** `renderEditableCell`'s `contentEditable` div is
  the thing being replaced, and it is where bug 3 lived. Whatever replaces it must not
  reintroduce an HTML round trip: read `textContent`, never `innerHTML`. `api/schemas.ts`'s
  `TableRow` (`Record<string, JsonValue>`) is the row type the grid should be typed against
  — it already exists and is validated.
- **Batch 9 (TanStack Router).** `App.tsx:parseURL()` still parses `window.location.href`
  with five hand-written regexes and calls `JSON.parse` on a query string straight out of the
  URL bar with no validation — the last unguarded `JSON.parse` in the application. It should
  become a Zod-validated route search schema, which TanStack Router supports natively. The
  schema for the jQuery-QueryBuilder rules object does not exist yet; it belongs with batch 7,
  which replaces that library.
- **Batch 8 (exports).** `Downloads.fetchOutput` now receives validated `TableRow[]` instead
  of `AxiosResponse<any>.data`, so the CSV/JSON/XML/FASTA writers have a real input type to
  be rewritten against.
- **The remaining 1,491 findings are concentrated in four `.js` files** — `DataTable` 355,
  `RightPane` 266, `Downloads` 239, `NewRow` 122. That is 66% of the total in four files, and
  it is batch 10's shape.
