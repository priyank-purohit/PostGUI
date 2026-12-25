# 1. Target stack for the PostGUI modernization

- **Status:** Accepted
- **Date:** 2026-09-13
- **Deciders:** repo owner
- **Supersedes:** the abandoned `origin/v2` rewrite (last commit `fd11e5e`, 2021-06-14)

## Context

PostGUI is a client-side React SPA that puts a query builder, a data grid and a row
editor in front of *any* PostgreSQL database exposed through a
[PostgREST](https://postgrest.org) API. It was last developed in 2019 and has been
dormant since. The code that runs today is Create React App 3.4.1, React 16.13,
Material-UI v4, `react-table@6`, TypeScript 3.9, and a jQuery plugin
(jQuery-QueryBuilder) loaded from a CDN `<script>` tag in `public/index.html`.

The concrete state of the tree at the time of this decision:

| Fact | Evidence |
|---|---|
| The toolchain no longer type-checks in the dev server | CRA 3.x's `fork-ts-checker-webpack-plugin` worker dies on modern Node; the build parks at `Files successfully emitted, waiting for typecheck results...`, so **type errors never surface while developing** |
| Linting is effectively off | No `.eslintrc`, no `eslintConfig` key, no `lint` script. CRA injects `eslint-config-react-app` through `eslint-loader`, and on a fresh install the parser fails to load, so no file is actually linted |
| Node 17+ cannot build it without a flag | webpack 4 hashes with MD4; the build needs `NODE_OPTIONS=--openssl-legacy-provider` |
| The test suite has never run | `src/App.test.js` imported `./App`, but the component is at `src/components/App.tsx`. The single test failed with `Cannot find module './App'` on every invocation, and nothing noticed |
| The codebase is majority untyped | 17 `.js` files / ~5,800 LOC vs 10 `.ts`/`.tsx` files / ~1,850 LOC |
| `any` is pervasive and structural, not incidental | 31 explicit `any` annotations in the TS files alone, plus every `.js` module imported into a `.tsx` file |
| React 18 is blocked | Unprefixed `componentWillReceiveProps` in `DataTable`, `DbSchema`, `Downloads`, `FeatureDiscoveryPrompt`, `HistoryPane`, `Navigation`, `RightPane`, `RightPaneChips` — plus `ReactTable` and `ReactTablePagination` inside `react-table@6` itself, which we do not control |
| A shipped SQL bug silently disabled row editing for eight years | `scripts/CREATE FUNCTION.sql`'s `primary_keys()` read `information_schema.table_constraints`, which is permission-filtered; the `anon`/`readuser` roles PostgREST runs as hold only SELECT, so it returned `[]` for every real deployment. Fixed as part of Batch 1 |

The last row matters for more than itself. The bug surfaced in the UI as the toast
*"Primary keys function does not exist in database"* — a message about the wrong thing
entirely, produced by a `TypeError` in `DbSchema.js` when the response was not the shape
the code assumed. **A wrong-but-well-formed API response was indistinguishable from a
missing endpoint**, and stayed that way for eight years. That is a typing problem at the
PostgREST boundary, not a SQL problem, and it is the single strongest piece of evidence
behind decisions 4, 5 and 6 below.

### Prior art: the `origin/v2` branch

The owner already attempted this migration once. `origin/v2` (31 commits, ending
2021-06-14) converted `library.js` to TypeScript, introduced Recoil for state, adopted
`react-querybuilder@3` and `react-table@7`, restructured components into folders, and
added the repo's only other test. It was abandoned mid-flight: it never replaced the
data table, never finished the js→tsx pass, and — decisively — **kept `react-scripts`**
(4.0.3). Five years later the branch is as unbuildable as `master`, for the same reason.

It is still worth reading. Two things in it are directly reusable:

- `src/components/database-schema/responses/rawDvdRentalsResponse.json` (3,929 lines) and
  `rawUnauthenticatedResponse.json` — captured real PostgREST OpenAPI responses,
  authenticated and not. These are ready-made fixtures for the Zod schemas in Batch 3.
- Its `library.ts` conversion, as a reference for the same conversion done properly.

## Decision

### 1. Stay a client-side SPA. No Next.js, no SSR.

PostGUI's whole premise is that it points at *someone else's* PostgREST instance,
configured at runtime in `src/data/config.json`. There is no server to own: auth is a
JWT minted by the target database's own `login()` function, and every request goes
browser → PostgREST. Adding a Next.js server would mean either proxying every request
through a node process we would then have to deploy and secure, or shipping an SSR
framework and using none of it. The deployable artifact stays a directory of static
files that can sit behind the nginx config already in `scripts/`.

### 2. Mine `origin/v2` for salvage; do not resurrect it.

All work branches from `modernization`. `origin/v2` is read-only archaeology. Its
response fixtures and its `library.ts` conversion get cherry-picked by hand; its branch
history does not get merged. Reviving a five-year-old half-migration on a dead toolchain
would mean paying the CRA→Vite cost anyway, on top of rebasing 31 commits of unfinished
work against a tree that has moved.

### 3. MUI v7 + `@mui/x-data-grid` (MIT tier) replaces Material-UI v4 + `react-table@6`.

`react-table@6` is the single largest React-18 blocker we do not control: the legacy
lifecycle methods are inside the library. It has been unmaintained since 2019 and its
successor (TanStack Table) is a headless library that would still need a UI layer built
on top of MUI. Since the Material-UI v4 → MUI v7 upgrade is unavoidable regardless,
taking the grid from the same vendor collapses two migrations into one and removes a
dependency rather than swapping it. The MIT tier covers what PostGUI actually uses:
sorting, filtering, column visibility, pagination, and cell editing.

> **Update, 2026-12-23 (batch 15).** MUI moved from 7 to 9. The decision stands; only the
> version changed. It raises the supported browsers to Chrome 117, Edge 121, Firefox 121 and
> Safari 17.

Also retired here: jQuery-QueryBuilder, replaced by `react-querybuilder` with the
`@react-querybuilder/material` adapter. It is currently loaded from a CDN `<script>` in
`public/index.html` and reached through `window.$`, which means the app is not importable
without two globals it never declares, breaks offline, and trusts a third-party CDN at
runtime. `origin/v2` reached the same conclusion in 2021.

### 4. Ban `any` strictly, with type-aware enforcement.

`no-explicit-any` alone is not enough, because almost no `any` in this codebase is
written down. It arrives:

- **From `require()` inside TypeScript.** `App.tsx:16`, `DbPicker.tsx:10` and
  `HistoryPane.tsx:21` all do `let lib = require("../utils/library.ts")`. Under
  `strict: true`, every call through `lib` is `any` — the entire utility API is untyped
  at its call sites, inside files that look type-safe.
- **From `JSON.parse`.** Five sites, including `HistoryPane.tsx:54`
  (`let localHistoryArray: any = JSON.parse(localStorage.getItem(...) || "[]")`) and
  `App.tsx:135`, which parses a query straight out of the URL bar.
- **From `.js` files imported into `.tsx` files.** `allowJs: true` with `checkJs: false`
  means all 5,800 lines of untyped JavaScript are `any` the moment a typed file imports
  them — which `App.tsx` does five times.
- **From axios.** `axios.get(...)` returns `AxiosResponse<any>` unless a type argument is
  supplied, and no call site supplies one.

Catching these requires the linter to know the *inferred* type of an expression, not just
its syntax. Hence `no-unsafe-assignment`, `no-unsafe-member-access`, `no-unsafe-call`,
`no-unsafe-argument` and `no-unsafe-return`, all of which need type information.

### 5. ESLint 9 + typescript-eslint `strictTypeChecked`, not Biome. Biome for formatting only.

This follows directly from decision 4. Biome is dramatically faster and its formatter is
excellent, but as of this decision it has no full type-aware linting — it cannot tell you
that `lib.getDbConfig(...)` is `any`, because answering that requires the TypeScript type
checker. Those are precisely the rules that matter here: the `any` in this codebase is
almost never spelled `any` at the point where it does damage.

So: `typescript-eslint` in `strictTypeChecked` mode with `projectService` enabled, for
correctness; Biome for formatting, where speed is the whole point and type information is
irrelevant. We accept running two tools rather than one. The decision is revisitable if
Biome ships type-aware linting.

> **Update, 2026-12-24 (batch 20).** `pnpm typecheck` now runs on TypeScript 7. ESLint still
> runs on TypeScript 6, because typescript-eslint supports nothing above 6.0. Both are
> installed, the way the TypeScript team documents: `@typescript/native` is TypeScript 7 and
> provides `tsc`, and `typescript` is `@typescript/typescript6`, which provides the 6.0 API and
> `tsc6`. Go back to one version when typescript-eslint's stable releases accept TypeScript 7
> ([#10940](https://github.com/typescript-eslint/typescript-eslint/issues/10940)). Its current
> TypeScript 7 backend is experimental and rejects `allowDefaultProject`, which
> `eslint.config.js` uses.

### 6. Ban `as` type assertions, with a machine-enforced escape hatch.

A type assertion is a `any` by another name: it silences the checker at exactly the
boundary where the checker was the only thing standing between a malformed PostgREST
response and a `TypeError` in a component. `primary_keys()` returning `[]` is the
worked example — the app did `response.data[0]["primary_keys"]` on an empty array.

Enforcement is `@typescript-eslint/consistent-type-assertions` with
`assertionStyle: "never"`. Two carve-outs:

- **`as const` is exempt.** It is a const assertion, not a type assertion; it narrows
  rather than widens and cannot lie about a type.
- **`satisfies` is the preferred alternative** wherever an assertion was reaching for
  "check this against a type but keep the literal's narrowness".

Where an assertion is genuinely unavoidable, the escape hatch is an explicit
`// eslint-disable-next-line @typescript-eslint/consistent-type-assertions` carrying a
one-line justification. That makes every remaining assertion greppable and reviewable,
which an ungoverned `as` is not.

## Supporting stack (context, decided alongside the above)

| Concern | Choice |
|---|---|
| Build / dev server | **Vite** (replaces CRA/webpack 4; removes the MD4/OpenSSL workaround and restores in-editor type checking) |
| Package manager | **pnpm** (replaces the npm `--legacy-peer-deps` 2019 peer tree) |
| Unit / component tests | **Vitest** (Jest-compatible API; the Batch 1 suite is written to port cleanly) |
| End-to-end tests | **Playwright**, against the local Docker PostgREST + pagila stack |
| Server state & routing | **TanStack Query** + **TanStack Router** |
| Runtime validation | **Zod** at the PostgREST boundary — the direct answer to the `primary_keys()` class of failure |
| Query builder UI | **react-querybuilder** + `@react-querybuilder/material` |
| React | **React 19** with the **React Compiler** |

## Consequences

**Good**

- The PostgREST boundary gets validated once, in one place, and a malformed response
  becomes a specific error instead of a `TypeError` with a misleading toast.
- `any` and `as` stop being available as escape valves, so the js→ts conversion cannot
  quietly launder untyped code into the typed half of the tree.
- Removing `react-table@6` and jQuery-QueryBuilder removes both dependencies we do not
  control that block React 18/19, and deletes the two CDN `<script>` globals.
- One UI vendor (MUI) instead of three (Material-UI, react-table, jQuery-QueryBuilder).
- Type checking and linting become real gates again, enforced in CI.

**Bad / accepted costs**

- Two tooling vendors for one job: ESLint for correctness, Biome for formatting.
- `strictTypeChecked` is slow — it needs a full type-check per lint run. Acceptable in
  a repo of this size; a reason to keep CI caching honest.
- MUI X's MIT tier has a ceiling. If PostGUI ever needs row grouping, tree data, or
  server-side row models, this decision has to be revisited against either the paid tier
  or TanStack Table.
- Every class component in `src/components/` has to be rewritten, not ported. The legacy
  lifecycle methods, `this.refs` string refs, and module-scope side effects (`App.tsx`
  calls `ReactDOM.render` at import time, and `RightPane.js` installs `axios-cancel` onto
  the global axios instance — which `DbSchema.js` then silently depends on) do not
  survive React 19.
- `origin/v2` stays unmerged. Anything wanted from it must be re-derived deliberately.

## Sequencing

Batch 1 (this one) deliberately touches no application source: it fixes the shipped SQL,
makes the test suite exist and run, and adds CI, so that every later batch has a gate to
fail against. Batch 2 is CRA→Vite. Batch 3 types the PostgREST boundary with Zod. Batch 4
is the React 18/19 lifecycle work listed in the Context table.
