---
kind: overview
---

PostGUI is a client-side React single-page application that front-ends any PostgreSQL
database through a PostgREST API. It was written as a Masters project around 2018 for the
biology community and has been dormant since roughly 2019. This report records the work
done to bring it onto a stack that is maintainable in 2026 and beyond.

The codebase at the start of the programme: **7,624 lines across 26 source files**, 16 of
them still plain JavaScript, one test that had never executed, no CI, and no lint
configuration.

## Target stack, and what was delivered

Every row was reached. Batches 1 to 11 were the programme; batches 12 to 23 are the follow-up
that closed most of what batch 11 left open. The versions below are the ones installed after
batch 23.

| Concern | From (2019) | Planned | Delivered | Batch |
| --- | --- | --- | --- | --- |
| Build | Create React App 3.4.1, webpack 4 | Vite | **Vite 7.3.8** | 2, 14 |
| Package manager | npm (with `npm` itself as a dependency) | pnpm | **pnpm 11.29.1**, lockfile committed, `--frozen-lockfile` in CI | 2, 14 |
| UI framework | React 16.13 | React 19 + React Compiler | **React 19.3.1**, compiler on, 29 functions compiled and none refused, no class components | 10, 12, 16 |
| Components | Material-UI v4 (JSS) | MUI v7 (emotion) | **MUI 9.6.0** | 5, 15 |
| Table | react-table 6.10 | `@mui/x-data-grid` (MIT) | **`@mui/x-data-grid` 9.20.0** | 6, 14 |
| Query builder | jQuery-QueryBuilder (a CDN `<script>`) | react-querybuilder | **react-querybuilder 8.23.1** + the Material adapter | 7 |
| Data fetching | axios + axios-cancel | fetch + TanStack Query | **`fetch` + `AbortController` + TanStack Query 5.108.9** | 3, 4 |
| Validation | none | Zod at the boundary | **Zod 4.6.7** — the PostgREST boundary, saved queries, the URL, `localStorage`, and the deployment config | 3, 7, 9, 11 |
| Routing / state | ad-hoc state in `App.tsx` | TanStack Router, URL-as-state | **TanStack Router 1.171.0**, every view addressable | 9 |
| Language | TypeScript 3.9, mixed with JS | strict, no `any`, no `as` | **TypeScript 7.1.2**, with 6.0.3 kept for the linter only, `strict` + `noUncheckedIndexedAccess`, no `.js` left in `src/`, zero `any`, zero `as` | 10, 14, 20 |
| Unit tests | jest (one file that never ran) | Vitest | **Vitest 5.1.2 — 30 files, 352 tests** | 1–18 |
| End-to-end | none | Playwright | **Playwright 1.66.1 — 33 tests against real PostgreSQL + PostgREST** | 11, 13, 17, 18 |
| Lint | none (ESLint present but inert) | ESLint 9 + `strictTypeChecked` | **ESLint 10.17.0, `--max-warnings 0`**, one rule off with a written reason | 2, 10, 14 |
| Export path | `json2csv`, `js2xmlparser`, `downloadjs` | — | **owned in-tree**, byte-identical output, streamed | 8 |
| Accessibility | never audited | — | **axe-core in CI, zero violations across six states** | 11, 17 |
| Deployment | a sample nginx config with four `// TODO`s | — | **a Docker image, runtime-configurable** (ADR 0002) | 11 |

## Sequencing

The batch order was forced by a dependency chain rather than by preference. React 19 removes
the unprefixed legacy lifecycles that `react-table` v6 uses internally, so React 19 requires
replacing the table. Its replacement, `@mui/x-data-grid`, requires MUI v5 or newer. MUI v5+
requires React 17 or newer.

That looks circular. It resolves because unprefixed `componentWillReceiveProps` still
*works* in React 18 and only warns. Stepping to React 18 first lets each link resolve in
turn: React 18 → MUI v7 → x-data-grid → React 19.

(One correction the programme made to its own reasoning: **React 19 does not remove the
legacy lifecycles either.** Batch 10 probed the installed React directly — they are still
supported, still deprecated, still reported through `console.warn`. The chain above still
holds, because `react-table` v6 was unmaintained and blocked the grid regardless; but the
reason to leave it was maintenance, not a hard removal.)

## Ground rules

- All work happened on the `modernization` branch. `master` was never touched.
- Commits were unrestricted; **nothing was ever pushed** to github.com. The repository is
  local. Publishing is the owner's decision.
- Every batch had to leave typecheck, lint, test and build green before it was done.
- Behavioural changes were verified against a real local PostgreSQL + PostgREST stack seeded
  with pagila, and visually with headless-Chrome screenshots.

## Baseline

The application as it stood before the programme began — React 16 and Material-UI v4,
running against the local PostgreSQL and PostgREST stack seeded with the pagila sample
database. This is the visual reference that every later batch is compared against.

<figure>
<img src="assets/baseline-app.png">
<figcaption>PostGUI at the start of the modernization programme: schema tree populated from
pagila, 51,061 rows available in the selected table.</figcaption>
</figure>

---

## Where it ended

### Lint: 2,072 → 0

ESLint arrived in batch 2 with typescript-eslint's `strictTypeChecked` rules switched on at
`warn` for code no batch had rewritten yet, and `--max-warnings` as a ratchet. The number is
the whole inventory of what type-aware linting finds in 2019 JavaScript, and what came off
it is a fair summary of what each batch actually did:

| after batch | warnings | what came off |
| --- | --- | --- |
| 2 | 2072 | — (the baseline) |
| 3 | 1491 | `library.ts`, `LeftPane.tsx` |
| 4 | 1474 | |
| 5 | 1473 | |
| 6 | 1108 | `DataTable.js` (365) |
| 7 | 874 | `RightPane.js` (229), `src/vendor/jquery.js` |
| 8 | 586 | `Downloads.js` (235), `WebWorker.js` (53) |
| 9 | 434 | `HistoryPane.tsx` (117), `App.tsx`'s class (35) |
| 10 | **0** | the last eleven `.js` files, and both grace lists deleted |
| 11 | **0** | — and the `e2e/` suite added under the same rules |
| 12–18 | **0** | — |

There is one rule set, it applies to every file, and every finding is an error. **One rule
is switched off rather than obeyed** — `react-hooks/set-state-in-effect`, eight sites, named
in `eslint.config.js` with all eight listed, deliberately not done in batch 11 and explained
there. No `any`, no `as`, and no `eslint-disable` for either.

### Tests: 1 that never ran → 352 unit + 33 end-to-end

`src/App.test.js` imported `./App`; the component is at `src/components/App.tsx`. The single
test failed with `Cannot find module './App'` on every invocation and nothing noticed,
because nothing ran it.

| | files | tests |
| --- | --- | --- |
| before | 1 | 1 (broken) |
| after batch 11, Vitest | 21 | 258 |
| after batch 18, Vitest | 30 | 352 |
| after batch 23, Vitest | 32 | **558** |
| after batch 23, Playwright | 8 | **45** |

Six of the unit tests are regression pins rather than coverage — they exist because a
specific bug was found and must not come back. `App.test.tsx` reads React's captured
legacy-lifecycle warnings and asserts they name *no* component; `DataTable.test.tsx` pins
how rows are keyed across a table switch; `DbSchema.test.tsx` and `RightPane.test.tsx` each
count calls to catch a `setState` loop that no update-depth guard can see (the symptom was a
test run that never returned); `library.test.ts` pins the column-type mapping whose gap was
a white screen. The Playwright suite is the other half: a real browser, a real database, and
the whole user path.

Most of the 94 tests added between batches 11 and 18 pin what the last four class components did, and were
passing against the classes before those were converted.

### Bundle: up for six batches, then down 46%

| after batch | raw | gzipped | what moved |
| --- | --- | --- | --- |
| 2 | 907.23 kB | 273.95 kB | the CRA → Vite baseline |
| 3 | 1,012.44 kB | 303.83 kB | Zod, TanStack Query |
| 4 | 1,033.18 kB | 311.24 kB | React 18 |
| 5 | 1,116.86 kB | 337.43 kB | MUI 7 + emotion |
| 6 | 1,550.85 kB | 469.06 kB | `@mui/x-data-grid` in, `react-table` out |
| 7 | 1,510.75 kB | 456.33 kB | react-querybuilder in, jQuery out |
| 8 | 1,378.78 kB | 422.19 kB | the export libraries deleted |
| 9 | 1,456.79 kB | 449.52 kB | TanStack Router |
| 10 | 1,550.99 kB | 481.40 kB | React 19 (+81 kB) and the compiler (+21 kB) |
| **11, initial load** | **828.15 kB** | **259.68 kB** | lodash out; the grid and the builder deferred |
| 11, total shipped | 1,502.24 kB | 460.22 kB | |
| 12, initial / total | 828.15 / 1,507.51 kB | 259.68 / 462.52 kB | `Downloads.tsx` compiled |
| 14, initial / total | 828.16 / 1,534.83 kB | 260.04 / 471.69 kB | dependency updates, mostly the grid |
| 15, initial / total | 842.57 / 1,552.41 kB | 267.08 / 479.70 kB | MUI 9 |
| 16, initial / total | 846.28 / 1,558.81 kB | 268.89 / 482.72 kB | the last four classes compiled |
| 17, initial / total | 846.99 / 1,559.51 kB | 269.14 / 482.98 kB | four display fixes |
| 18, initial / total | 846.99 / 1,559.57 kB | 269.14 / 483.01 kB | the filter typing fix |
| 21, initial / total | 848.02 / 1,562.30 kB | 269.66 / 484.40 kB | the download and filter fixes |
| **23, initial / total** | **849.95 / 1,568.70 kB** | **270.51 / 487.03 kB** | edits and deletes reach the right row |

The figures to batch 10 are one chunk, which is also the initial load; from batch 11 the initial
load is what `dist/index.html` actually references. Batch 13 changed no application code.
**Initial-load gzip is 44% below batch 10 and 1.3% below the batch-2 baseline**, on an
application that gained a data grid, a query builder, a router, a validation layer and several
major versions in between. A budget in `vite.config.ts` fails the build if it grows back. The
budgets, 275 and 490 kB, have not been raised, and 4.5 and 3.0 kB of them are left.

### Defects

Forty-five defects are named across the reports of batches 1 to 11, every one of them found by this
programme rather than reported by a user, because there were no users. Counting only what
each report enumerates under its own defect or findings heading:

| batch | n | character |
| --- | --- | --- |
| 1 | 3 | found while writing the first tests; deferred to the batch owning the code |
| 3 | 3 | at the PostgREST boundary — including `Auth.js` granting itself a session the server never authorised |
| 4 | 2 | the double `ReactDOM.render`, which was two different bugs |
| 4a | 3 | found by driving the app against PostgREST 16; deferred |
| 6 | 3 | + the three batches 1–5 had deferred into `DataTable.js` |
| 7 | 3 | found by driving the query path |
| 8 | 3 | found by exporting real data at 259,025 rows |
| 9 | 4 | declared rather than smuggled — including a share button that opened the query it was copying |
| 10 | 17 | in `EditCard` and `NewRow`, which only mount when logged in against a table with a primary key |
| 11 | 4 | found by the end-to-end suite, in a real browser against a real database |

Plus the one batch 1 *fixed* rather than deferred, which is the reason the programme has an
ADR at all: **`primary_keys()` read `information_schema.table_constraints`, which Postgres
permission-filters, so it returned `[]` to the roles PostgREST actually runs as and row
editing was silently disabled for eight years.** It surfaced in the UI as "Primary keys
function does not exist in database" — a message about the wrong thing entirely, produced by
a `TypeError` on an empty array. A wrong-but-well-formed API response was indistinguishable
from a missing endpoint, and that single observation is what decisions 4, 5 and 6 of ADR
0001 were written around.

The follow-up batches found more, and their reports describe them. The ones that matter most: a
confirmed Submit wrote every change twice in development, a write that finished after a table
switch was audited under the wrong table (both batch 16), and two buttons announced a fixed
label in place of the value they showed (batch 14).

The shape of the list is itself a finding. **Nine of batch 10's seventeen are in two files
that only mount when a user is logged in against a table with a primary key** — a state no
unit test had ever been in, and which batch 11's `e2e/edit.spec.ts` now enters on every run.

### Accessibility

Never audited before batch 11. Seven axe violation types on the landing route, plus two
things axe cannot see — 36 duplicate DOM ids that cost the login form its field labels, and
a feature-discovery overlay with no role, no keyboard dismissal and captions a screen reader
read whether or not they were on screen. All fixed; `e2e/a11y.spec.ts` scans six states in
CI with no suppression list. What was *not* done is written down in batch 11: no
screen-reader run, and the data grid's own keyboard model is unaudited beyond axe finding
nothing in it.

### Deployment

ADR 0001 settled the shape in batch 1 — a client-side SPA, no server of PostGUI's own.
ADR 0002 ships it: a Docker image, `dist/` behind nginx, running unprivileged, configurable
at `docker run` rather than at `docker build`. The SPA fallback it needs is the one line
`scripts/Sample NGINX Config File.txt` has carried since 2019.

### What is still open

Batches 12 to 16 closed the dependency updates (30 security advisories before, none after),
MUI 9, the component the React Compiler could not compile, and the class components. The
tree-wide Biome reformat was done just before them. What is left:

- **An edit can still reach the wrong row in one rare case:** a decimal key with more digits than a
  browser keeps, next to a row whose key is the rounded number and is not on screen. Batch 23 fixed
  the common cases and describes this one.
- **Accessibility, in states the automated scan does not open.** The field for editing a grid
  cell has no label, which axe rates critical. The Help dialog has no name, the Downloads list
  has a button directly inside a `<ul>`, and an open menu sits outside every landmark. There has
  been no screen-reader testing.
- **CI has never run on GitHub.** The workflow was exercised in clean Linux containers on Node
  24 and 26; the first push is its first real run.
- **No browser but Chromium has been tested.** MUI 9 supports Chrome 117, Edge 121, Firefox 121
  and Safari 17, and nothing refuses an older one.
- **The seven `set-state-in-effect` sites**, a design change to how the address decides what is
  on screen rather than a cleanup. Batch 16 lists five reducer dispatches the rule cannot see.
- **"Incomplete query" also appears when there are no filters at all.** Seen while recording the
  feature videos, and left as it is by decision.
- **Small faults kept as they were**, listed at the end of batch 16. They mostly concern a
  deployment with two databases.
- **Upgrades held back on purpose:** Vite 8, `@vitejs/plugin-react` 6 and newer
  `react-querybuilder` releases. Batch 14 gives the reasons.
- **ESLint still runs on TypeScript 6**, because typescript-eslint supports nothing newer. Type
  checking moved to TypeScript 7 in batch 20.
- **`zod`**, about 27 kB gzipped of the entry chunk.

Nothing has been pushed.
