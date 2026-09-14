---
batch: 4
name: React 16 to React 18
phase: B — Framework
status: complete
commits: aa8c700, de96817, 87abb88, 70d1cfc, e272192, c559301, 7be3ccc, a75e9f0, 117c274
---

## Purpose

React 16.13 blocks the entire UI half of the programme: MUI v5 and newer require React 17 or
newer, and batch 5 cannot start until this lands. This batch takes the first step of the
chain described in the overview.

React 18 is the deliberate stopping point rather than React 19. Unprefixed
`componentWillReceiveProps` and `componentWillMount` still function in React 18 and merely
warn; React 19 removes them. Two of the offending components live **inside `react-table` v6
itself** and cannot be fixed from this repository — they leave with the dependency in batch 6.
Stopping at 18 lets every application component be converted now and defers those two.

The brief listed eight application components to convert. There were **ten**. `EditCard` and
`NewRow`'s `ResponsiveDialog` also use `componentWillReceiveProps`, and they only mount once
you are logged in with editing switched on — so the console capture the list was drawn from,
taken logged out, never saw them. That is the first thing this batch found and it is recorded
first because everything downstream depends on the inventory being right.

## Work summary

### React and its neighbours

| | from | to |
| --- | --- | --- |
| `react` / `react-dom` | 16.14.0 | 18.3.1 |
| `@types/react` / `@types/react-dom` | 16.14.70 / 16.9.25 | 18.3.31 / 18.3.7 |
| `@testing-library/react` | 12.1.5 | 16.3.3 (+ `@testing-library/dom` 10.4.1) |
| `eslint-plugin-react-hooks` | — | 7.1.1 |

Testing Library had to move with React: version 12 renders through `ReactDOM.render`, which
React 18 no longer supports.

**One peer warning disappeared and two remain.** `@tanstack/react-query@5` declares
`react: "^18 || ^19"`, so the warning `pnpm` printed on every install since batch 3 is gone.
`@material-ui/core@4` (wants `^16.8 || ^17`) and `react-table@6` (wants `^15 || ^16`) still
warn. Both are expected, and both are owned by batches 5 and 6 respectively.

### The double mount, which was two different bugs

`src/components/App.tsx` called `ReactDOM.render(<Layout/>, #root)` at module scope, and
`src/index.js` called `ReactDOM.render(<App .../>, #root)` again from a `window.setState`
global. Batches 1 and 2 both found this and both left it here.

Under the React 16 legacy renderer the second call found the existing root and reconciled
into it, so this was a wasted **render**, not a second mount. That is still a real cost: it
fired `componentWillReceiveProps` on every child 25 ms after boot, which is why `RightPane`
destroyed and rebuilt the jQuery query builder on startup for no reason. Measured, with the
lifecycle instrumented (see *Testing proof* for the method):

```text
48.9ms  App.tsx module scope: ReactDOM.render(<Layout/>)
49.0ms  Layout constructor
49.2ms  Layout render
66.0ms  Layout componentDidMount
74.2ms  index.js: ReactDOM.render(<App/>)
74.3ms  Layout render               <- the duplicate
103.7ms  Layout render
146.8ms  Layout render
```

Ported mechanically to `createRoot` — which is what a codemod produces — the same two calls
create two **independent roots on the same container**, and it becomes a genuine double
mount:

```text
146.2ms  App.tsx module scope: createRoot(#root).render(<Layout/>)
147.0ms  index.js: createRoot(#root).render(<App/>)
148.9ms  Layout constructor
149.2ms  Layout render
179.2ms  Layout componentDidMount
189.4ms  Layout constructor         <- a second, independent mount
189.4ms  Layout render
196.2ms  Layout componentDidMount
```

Two constructors, two `componentDidMount`s, two sets of in-flight requests, two jQuery query
builders — and `createRoot` clears the container, so the first root's DOM is discarded while
the first root itself stays mounted and live. `document.body` carried **8** feature-discovery
portal divs where 4 were expected.

`src/index.js` becomes `src/index.tsx`: one `createRoot`, inside `<StrictMode>`. The
`window.setState` machinery it hung off was dead — nothing called it after the initial
invocation, and its only prop, `urlLocation`, was never read, because `App` parses
`window.location.href` itself. The file is TypeScript because it is fifteen lines and the
entry point should be type-checked; that also takes it off the `.js` grace list.

`src/setupTests.js` loses its `ensureRootElement()` call, which existed only because
importing `App.tsx` used to render.

### The ten lifecycle conversions

Two rules make these behaviour-preserving, and both are documented at every call site,
because getting either wrong is silent:

1. **`componentWillReceiveProps` fired *only* when the parent re-rendered.** Its two
   replacements also fire after the component's own `setState`. React reuses the same props
   object for a self-inflicted re-render, so `props === state.lastProps` (in
   `getDerivedStateFromProps`) or `prevProps === this.props` (in `componentDidUpdate`) is
   the exact test for "did the parent send this?". Without it, every keystroke in `NewRow`'s
   form would wipe the inputs, and every cell edit in `DataTable` would discard `state.data`.
2. **Inside the old lifecycle, `this.props` was the old props and `this.state` the
   pre-update state** — but `this.props` inside a `setState` *callback* was already the new
   one, because the callback runs after the commit. So callback bodies move unchanged and
   method bodies do not.

| component | to | why |
| --- | --- | --- |
| `RightPaneChips` | `getDerivedStateFromProps` | four props copied into state |
| `Navigation` | `getDerivedStateFromProps` | opens the login prompt once |
| `EditCard` | `getDerivedStateFromProps` | props into state + primary-key lookup |
| `NewRow` | `getDerivedStateFromProps` | resets the form when the table changes |
| `DataTable` | `getDerivedStateFromProps` | props into state + primary-key lookup |
| `Downloads` | `componentDidUpdate` | callback runs `createFileName`, which `setState`s |
| `HistoryPane` | `componentDidUpdate` | writes `localStorage` |
| `RightPane` | `componentDidUpdate` | rebuilds a jQuery plugin, issues a request |
| `DbSchema` | `componentDidUpdate` | calls three parent callbacks |
| `FeatureDiscoveryPrompt` | `componentDidUpdate` | opens/closes a child instance |

`DataTable` was the one batch 3 flagged as hard, and the reason is an ordering that is easy
to "fix" into a behaviour change. `addPkAsId(newProps.data)` was evaluated inline, so it
keyed rows with the **previous** table's primary keys; the second `setState` then replaced
them. Selecting a table for the first time therefore produces rows whose `_id` is `[]`, and
the keys only line up from the next props change onward. `addPkAsId` is a pure function
taking the keys as a parameter now, and it is still handed `state.tablePrimaryKeys` — the
pre-update value — so the quirk is preserved rather than quietly corrected. Batch 6 should
key rows properly when `@mui/x-data-grid` replaces the component.

`HistoryPane` needs no guard: its condition already compares state against the prop by value,
and each branch copies the prop into that field, so a second pass is a no-op by construction.

### `FeatureDiscoveryPrompt` had a second React renderer inside it

`componentDidMount` appended a bare `<div>` to `document.body` and `renderCircle()` called
`ReactDOM.render(<Circles/>, thatDiv)`, with `unmountComponentAtNode` on the way out. React
18 deprecates both: the console carried four *"ReactDOM.render is no longer supported in
React 18"* errors, one per mounted prompt, plus one for `unmountComponentAtNode`. It is
`createPortal` now, so the circles are part of this component's own tree and unmount with it.

`Circles` reached its anchor element with `findDOMNode(this.props.element)`, where `element`
was the whole `FeatureDiscoveryPrompt` instance. React 18 reports that twice — once as a
plain deprecation and once as *"findDOMNode was passed an instance of
FeatureDiscoveryPrompt which is inside StrictMode"*. The parent now clones the featured child
with a `ref` to the same node `findDOMNode` used to walk to. Every child this component is
ever given — `IconButton`, `Button`, `TextField`, `Chip` — is a Material-UI v4 component that
forwards its ref.

**StrictMode found two real leaks here**, both invisible while the app mounted once and never
unmounted:

- The portal `<div>` was never removed. `componentWillUnmount` unmounted the React tree
  inside it and set `this.portal = null` without ever calling `removeChild`.
- `injectStyle` appended a fresh `<style>` element on every `Circles` construction.

Both are fixed, and both are measured below.

### TanStack Query on hooks

Batch 3 wrote the imperative layer (`queryClient.query`) because every component was a React
16 class and v5's hooks call `React.useSyncExternalStore`. React 18 lands, so this is mostly
the deletion batch 3 predicted.

`src/api/hooks.ts` adds `useOpenApiDocument`, `useForeignKeys` and `usePrimaryKeys`, each
returning a `Read<T>`:

```ts
export type Read<T> =
  | { status: "skipped" }
  | { status: "pending" }
  | { status: "success"; data: T }
  | { status: "failure"; error: unknown };
```

`skipped` is the state TanStack Query has no word for and this application needs. `config.json`
can switch the foreign-key and primary-key endpoints off entirely, and a database that was
never asked has not failed, is not loading, and must not produce a message — but a disabled
query reports `pending` forever. Collapsing that into `pending` would make a switched-off
endpoint indistinguishable from a hung server, which is precisely the class of confusion
batch 3 exists to have removed.

A class cannot call a hook, and rewriting 950 lines of tree rendering in the same batch that
moves React versions is not a reviewable diff. So `DbSchema` splits: a small function
component calls the three hooks, and the class — `DbSchemaView` — receives their results as
ordinary props. What that **deleted** from the class:

- the manual refetch when `dbIndex` or `token` changed. Both are part of the cache key.
- `componentWillUnmount`'s `cancelDatabaseQueries(url)`. TanStack aborts a fetching query's
  signal when its last observer unmounts.
- the `mounted` flag, set in `componentDidMount` and checked before every `setState` so a
  late response could not write to an unmounted component.
- `getDbSchema` and the three `loadX` methods. What is left is outcome classification and the
  one-cause-one-sentence reporting, unchanged.

`queryOpenApiDocument`, `queryForeignKeys`, `queryPrimaryKeys` and `cancelDatabaseQueries`
are **deleted** rather than left as a second way to ask the same question. Their tests moved
to `hooks.test.tsx`, against the call sites that make those requests today.

`queryRows` stays imperative deliberately. Rows are fetched when the user presses Submit,
against a URL the query builder has just composed, with `staleTime: 0` so pressing it twice
asks the server twice. That is a command, not a subscription — `useMutation` is the closer
fit — and batch 7 rewrites `RightPane` wholesale for react-querybuilder, so converting it
here would mean converting it twice.

`vite.config.ts` loses `test.server.deps.inline`, exactly as batch 3 predicted: it existed
only because React 16.14 predates the `exports` field, so Vitest's Node resolver could not
find `react/jsx-runtime` for TanStack.

### String refs: a deliberate deviation from the brief

The brief said to leave `RightPane.js`'s sixteen `this.refs.queryBuilder` reads for batch 7
"unless React 18 forces it". Enabling StrictMode forces it — React logs

```text
Warning: Component "div" contains the string ref "queryBuilder". Support for string refs
will be removed in a future major release.
```

on every mount, and a console clean apart from `react-table` is this batch's stated finish
line. The replacement is mechanical: `createRef()`, `ref={this.queryBuilder}`, and `.current`
at each of the sixteen reads. Batch 7 deletes all of it along with jQuery-QueryBuilder
itself. It is also the largest single lint reduction in this batch: `RightPane` **−37**.

### `eslint-plugin-react-hooks`

Batch 2 deferred this here because the codebase contained no hooks at all. `src/api/hooks.ts`
and the `DbSchema` wrapper are the repository's first hook call sites.

**Only `rules-of-hooks` and `exhaustive-deps` are enabled.** Version 7 of the plugin folded
the React Compiler's lint rules — `immutability`, `purity`, `static-components`,
`set-state-in-render`, and ten more — into the same `recommended` preset. They describe a
target this codebase has not reached and fire in the hundreds on 2019 class components that a
React version bump does not rewrite. ADR 0001 puts the React Compiler in batch 10, which is
also where the `.js` grace list is deleted.

Both enabled rules find **nothing** today, so the plugin did not raise the warning count. The
brief asked for a rise from new rules to be reported separately; there is none to report.

## Testing proof

### All four gates, from a clean install

`node_modules/` and `dist/` were deleted first.

```text
$ node --version
v24.15.0
$ pnpm --version
11.1.3

$ pnpm install --frozen-lockfile
Done in 3.8s using pnpm v11.1.3
--- exit 0 ---

$ pnpm typecheck
$ tsc --noEmit
--- exit 0 ---

$ pnpm lint
$ eslint . --max-warnings 1474
✖ 1474 problems (0 errors, 1474 warnings)
--- exit 0 ---

$ pnpm test
$ vitest run
 RUN  v4.1.11 /Users/priyankpurohit/Code/github/PostGUI
 Test Files  11 passed (11)
      Tests  71 passed (71)
   Duration  1.50s
--- exit 0 ---

$ pnpm build
$ vite build
vite v7.3.6 building client environment for production...
✓ 864 modules transformed.
dist/index.html                     0.44 kB │ gzip:   0.29 kB
dist/assets/index-BRSZde6G.css     18.89 kB │ gzip:   3.98 kB
dist/assets/index-bydVV81E.js   1,033.18 kB │ gzip: 311.24 kB
✓ built in 1.25s
--- exit 0 ---
```

### The app mounts once — shown, not asserted

Method: a temporary probe pushing `performance.now()` plus an event name into
`window.__probeLog` from `Layout`'s constructor, `render`, `componentDidMount` and
`componentWillUnmount`, and from each `render`/`createRoot` call site. Applied, read out of
the live page, and reverted; the two "before" logs are in the *Work summary* above. Read out
of the finished dev build:

```text
49.5ms  index.tsx: createRoot(#root).render(<StrictMode><App/></StrictMode>)
50.7ms  Layout constructor
50.7ms  Layout constructor
50.8ms  Layout render
50.9ms  Layout render
69.5ms  Layout componentDidMount
70.8ms  Layout componentWillUnmount
71.8ms  Layout componentDidMount
```

**That is StrictMode, not the bug, and the difference is visible in the log itself.** One
`createRoot`. The paired constructor and render are StrictMode's double-invocation, checking
that rendering is pure. The `componentDidMount → componentWillUnmount → componentDidMount`
sequence is StrictMode simulating a remount, checking that mounting is idempotent — one root
tearing its own tree down and putting it back. The bug was two roots doing it independently,
with **no unmount between the two mounts** and two separate `createRoot` lines.

StrictMode is development-only. The same probe against the production build (`pnpm build`
plus `pnpm preview`):

```text
54.3ms  index.tsx: createRoot(#root).render(<StrictMode><App/></StrictMode>)
55.5ms  Layout constructor
55.7ms  Layout render
75.3ms  Layout componentDidMount
```

One constructor, one render, one mount, no unmount.

Read off the live page in the same three states, as a second, independent check:

| | two roots (mechanical port) | one root + StrictMode (dev) | production |
| --- | ---: | ---: | ---: |
| `<header>` in `#root` | 1 | 1 | 1 |
| `.bodyDiv` in `#root` | 1 | 1 | 1 |
| `#query-builder` | 1 | 1 | 1 |
| feature-discovery portal divs on `<body>` | **8** | **4** | **4** |

The DOM counts stay at 1 in the broken case because `createRoot` clears the container: the
second root's tree replaces the first root's, which is exactly what makes the bug hard to see
from a screenshot. The portal divs are the tell, because they are appended to `document.body`
rather than to the root, so nothing clears them.

### The two leaks StrictMode found, measured

Both read out of the live page at `/db/0/table/actor/`, with four feature-discovery prompts
mounted.

| | before | after |
| --- | ---: | ---: |
| fixed-position portal `<div>`s appended to `<body>` | 8 | **4** |
| `@keyframes innerPulse` / `outerPulse` rules in `<head>` | 32 | **2** |

The second number was taken by restoring the old `injectStyle` for one page load and counting
again, so it is a measurement rather than an inference. Thirty-two is four prompts × two
rules × four `Circles` constructions, which is what StrictMode's double-invoked constructor
and simulated remount produce between them.

### Console: before and after, against the live backend

Captured with the `browser-test` skill at 1440×900 with the pagila stack up, **logged in as
`admin@postgui.local` with the edit card mounted**, so `EditCard` and `NewRow` are in the
tree. Before, React named ten components:

```text
Warning: componentWillMount has been renamed ...
Please update the following components: ReactTable2

Warning: componentWillReceiveProps has been renamed ...
Please update the following components: DataTable, DbSchema, Downloads,
FeatureDiscoveryPrompt, HistoryPane, Navigation, ReactTable2, ReactTablePagination2,
RightPane, RightPaneChips

Warning: componentWillReceiveProps has been renamed ...
Please update the following components: EditCard

Warning: componentWillReceiveProps has been renamed ...
Please update the following components: ResponsiveDialog
```

After, in the same state:

```text
Warning: componentWillMount has been renamed ...
Please update the following components: ReactTable2

Warning: componentWillReceiveProps has been renamed ...
Please update the following components: ReactTable2, ReactTablePagination2
```

**That is the batch's definition of done, met.** The full list of what the console still
carries, and who owns each:

| message | origin | owner |
| --- | --- | --- |
| `componentWillMount has been renamed … ReactTable2` | inside `react-table@6` | batch 6 |
| `componentWillReceiveProps has been renamed … ReactTable2, ReactTablePagination2` | inside `react-table@6` | batch 6 |
| `Material-UI: The withMobileDialog function is deprecated` | MUI v4, from `NewRow.js` | batch 5 |
| `Invalid prop children supplied to ForwardRef(Modal2) … at Help` | MUI v4 | batch 5 |
| `findDOMNode is deprecated` (stack: `ButtonBase2`) | react-transition-group inside MUI v4's ripple | batch 5 |
| `findDOMNode is deprecated in StrictMode … an instance of Transition2` | react-transition-group inside MUI v4's `Fade`/`Modal` | batch 5 |

The first two were the target. The next two are pre-existing and were recorded by batches 2
and 3. The last two are **new**, and they are honest new noise: React 16 did not warn about
`findDOMNode` at all, and StrictMode sharpens the second one. Neither comes from this
repository's code — the one that did, `Circles`'s `findDOMNode(this.props.element)`, is gone.
MUI v7 drops `findDOMNode` entirely, so batch 5 clears both.

No errors, and no unhandled rejections.

### Before / after screenshots: all five byte-identical

Captured with the `browser-test` skill at 1440×900 against the live pagila stack, on the
batch-3 dev server before and the batch-4 dev server after, both at `http://127.0.0.1:8771`.
The feature-discovery prompt is dismissed with a `mousedown` on `document.body` before each
shot, which is what makes the comparison deterministic.

| view | differing pixels | |
| --- | --- | --- |
| initial load, schema tree | 0 / 1,296,000 | identical, SHA-1 `c253226b…` |
| `actor` table, 200 rows | 0 / 1,296,000 | identical, SHA-1 `f998fa6f…` |
| query builder, filtered result | 0 / 1,296,000 | identical, SHA-1 `61b920db…` |
| login dialog | 0 / 1,296,000 | identical, SHA-1 `9a28ee52…` |
| logged in, edit card (full page) | 0 / 2,341,202 | identical, SHA-1 `99c27fde…` |

Every pair has the same SHA-1, so only the "after" of each is reproduced below. Even the
login dialog matched exactly this time — batch 2's 19-pixel caret difference was avoided by
blurring the focused field before the shot.

<figure>
<img src="assets/04-01-initial.png">
<figcaption>Initial load at /, schema tree populated from pagila, 51,061 rows in the
auto-selected view. Byte-identical to the batch-3 capture.</figcaption>
</figure>

<figure>
<img src="assets/04-02-table-rows.png">
<figcaption>Deep link to /db/0/table/actor/, 10 of 200 rows, foreign-key chip on actor_id.
The schema tree here is drawn from <code>useOpenApiDocument</code> and
<code>useForeignKeys</code> rather than the imperative <code>queryClient.query</code>, and the
result is pixel-for-pixel the same.</figcaption>
</figure>

<figure>
<img src="assets/04-03-querybuilder.png">
<figcaption>A rule built in jQuery-QueryBuilder (first_name equal PENELOPE) and submitted:
4 of 4 rows. This is the path that exercises RightPane's converted
<code>componentDidUpdate</code> and its sixteen refs, now <code>createRef</code>.</figcaption>
</figure>

<figure>
<img src="assets/04-04-login.png">
<figcaption>The login dialog over the actor table.</figcaption>
</figure>

<figure>
<img src="assets/04-05-loggedin.png">
<figcaption>Logged in as admin@postgui.local, full page. EditCard and NewRow are mounted
here — the two components the batch brief's list was missing, and the state the console
capture above was taken in.</figcaption>
</figure>

### Unit tests: 64 → 71, in 10 → 11 files

Two of the new ones are regression pins rather than coverage.

**`src/App.test.js` asserts the lifecycle inventory.** `src/setupTests.js` used to drop
React's legacy-lifecycle warnings on the floor with the note *"the migration off them is
tracked separately; the warnings are noise here"*. That migration is this batch, so they
stopped being noise and became the thing to check. `src/testUtils/lifecycleWarnings.ts`
captures them and keeps the component names:

```js
expect(sawLifecycleWarning()).toBe(true);
const names = offendingComponents().map((name) => name.replace(/\d+$/, ""));
expect(names).toEqual(["ReactTable", "ReactTablePagination"]);
```

The first line exists so that a capture that silently stops working cannot pass as success.
Reintroduce `componentWillReceiveProps` in an application component and this fails by name.

**`DbSchema.test.tsx`'s "selecting the first table settles"** pins a bug this batch
introduced and then fixed, which is worth writing down in full because of *how* it failed.

The first version of `DbSchema`'s `componentDidUpdate` conversion had no
`prevProps === this.props` guard. `handleTableClick` sets `state.table` and *then*, from the
`setState` callback, tells the parent through `changeTable`. Between those two there is one
render carrying the new state and the old prop — and `componentDidUpdate`, unlike
`componentWillReceiveProps`, runs on it. The two values then chased each other:

```text
click(actor) state.table=""      props.table=""
click("")    state.table="actor" props.table=""
click(actor) state.table=""      props.table="actor"
click("")    state.table="actor" props.table=""
...
```

Every turn of that loop went through a `setState` callback rather than a render, so React's
"Maximum update depth exceeded" guard never tripped and **nothing failed**. The test run
simply stopped finishing while a worker sat at 100% CPU — a `vitest` process with no output
and no timeout, because an infinite chain of microtasks starves the timers that would have
fired one. It was found by instrumenting every component's `render` with a counter and a
threshold, which showed the whole tree re-rendering in lockstep 235 times, and then by
logging the arguments of `handleTableClick`.

The test renders `DbSchema` under `StrictMode` beneath a parent that mirrors `changeTable`
back into the `table` prop, exactly as `App` does, and counts the calls. Removing the guard
again turns it red: `expected 50 to be less than or equal to 4`.

**`src/api/hooks.test.tsx`** covers the four `Read<T>` states, plus the three properties that
used to be asserted against the deleted imperative wrappers: deduplication (two callers, one
round trip), token-keyed caching (logging in refetches), and — the claim that let
`componentWillUnmount` stop cancelling by hand — that unmounting the last observer aborts the
in-flight request's signal.

### The lint ratchet: 1,491 → 1,474

**−17, −1.1%.** `--max-warnings` is lowered to 1474. No file left the legacy grace lists this
time; `src/index.js` left by ceasing to exist.

| file | before | after | |
| --- | ---: | ---: | ---: |
| `src/components/RightPane.js` | 266 | 229 | **−37** |
| `src/testUtils/postgrest.js` | 17 | 6 | −11 |
| `src/components/Downloads.js` | 239 | 235 | −4 |
| `src/index.js` → `src/index.tsx` | 3 | **0** | −3 |
| `src/components/DataTable.js` | 355 | 365 | **+10** |
| `src/components/FeatureDiscoveryPrompt/FeatureDiscoveryPrompt.js` | 31 | 41 | **+10** |
| `src/components/FeatureDiscoveryPrompt/Circles.js` | 34 | 41 | +7 |
| `src/components/EditCard.js` | 107 | 112 | +5 |
| `src/components/NewRow.js` | 122 | 125 | +3 |
| `src/components/RightPaneChips.js` | 28 | 31 | +3 |

The rises are stated plainly because they are real. Every one is in a `.js` file that batch 10
owns, and every finding in them is the same `any`-flavoured kind those files produce per line
of code: under `checkJs: false`, an untyped module hands out `any`, so `this.circlesRef.current`
and `entry["primary_keys"]` each cost a `no-unsafe-member-access` whether they are new lines
or old ones. The conversions are net *longer* in `DataTable`, `EditCard`, `NewRow` and
`RightPaneChips`, because a guarded `getDerivedStateFromProps` says explicitly what a
`componentWillReceiveProps` said implicitly. `FeatureDiscoveryPrompt` and `Circles` rose
because `createPortal` plus two refs is more code than `ReactDOM.render` plus `findDOMNode`.

Two things that did **not** contribute:

- **`eslint-plugin-react-hooks` found nothing**, so the brief's "a rise caused by better
  linting" does not apply. If it had, it would be reported here as a separate number rather
  than folded into the ratchet.
- **Every new `.ts`/`.tsx` file in this batch is at zero**: `src/index.tsx`,
  `src/api/hooks.ts`, `src/api/hooks.test.tsx`, `src/testUtils/lifecycleWarnings.ts`. They are
  held to the full `strictTypeChecked` standard, not the grace list.
  `src/testUtils/lifecycleWarnings` was written as `.js` first and converted to `.ts` for
  exactly that reason; it went from 6 findings to 0.

By rule, the largest single move is `@typescript-eslint/no-deprecated` **19 → 3**: that is the
legacy lifecycle methods themselves ceasing to be deprecated API.

### Bundle size

| | raw | gzipped |
| --- | ---: | ---: |
| after batch 3 | 1,031,327 | 306,529 |
| after batch 4 | 1,052,066 | 313,892 |
| change | **+20,739 (+2.0%)** | **+7,363 (+2.4%)** |

Measured with `gzip -c \| wc -c` on `dist/assets/*.js` and `*.css`, the same method batches 2
and 3 used. React 18's `react-dom` is larger than React 16's — it carries the concurrent
renderer and the new root API — and `@tanstack/react-query`'s hook surface is now in the
graph where only its provider and imperative client were before. Nothing was removed that
would offset it. The three dependencies that will move this number meaningfully are
`react-table` (batch 6), jQuery + jQuery-QueryBuilder (batch 7) and `json2csv` +
`js2xmlparser` + `dot` (batch 8).

## Things deliberately not done

- **`queryRows` is still imperative**, in `RightPane.js` and `Downloads.js`. See the hooks
  section above: it is a command rather than a subscription, and batch 7 rewrites `RightPane`
  wholesale. `useMutation` is the right target and belongs with that rewrite.
- **No component was converted to a function component.** `DbSchema` gained a function
  wrapper so it could call hooks; the 950-line class underneath is untouched apart from its
  lifecycles. Converting classes wholesale is batch 10's work, after the UI libraries have
  been replaced — doing it now would mean rewriting components that batches 5, 6 and 7 are
  about to delete.
- **The React Compiler is not enabled.** `@vitejs/plugin-react` exposes it through its `babel`
  option and ADR 0001 wants it, but it requires React 19 and rules the codebase does not yet
  satisfy. Batch 10.
- **No `useSyncExternalStore`, `useTransition`, `useDeferredValue` or `Suspense`.** React 18's
  concurrent features are available now; nothing in this batch needed them, and adopting them
  speculatively before the UI is rewritten would be work done twice.
- **The `.js` grace list is unchanged.** Ten of the fifteen remaining `.js` files were edited
  here; none was converted to TypeScript, because a lifecycle change and a typing change in
  the same diff is unreviewable — the same reasoning batch 3 used for `DbSchema`.

## Things that surprised us

- **The brief's list of components was two short.** `EditCard` and `NewRow`'s
  `ResponsiveDialog` also used `componentWillReceiveProps`. They mount only when logged in
  with editing switched on, so a console capture taken logged out — which is what the list in
  ADR 0001 and every batch report since was drawn from — never saw them. Twelve components
  used the lifecycle, not ten. **The general lesson is that a console inventory is only as
  complete as the states you visited**, and that is worth remembering for batch 5: MUI
  deprecation warnings will have the same blind spot.

- **The double mount was not a double mount until `createRoot`.** Under the legacy renderer,
  `ReactDOM.render` twice into one container is an update, so the app mounted once and merely
  rendered twice. Had this batch fixed the two call sites without measuring, the report would
  have claimed a bug that did not exist in the form described — and had it ported to
  `createRoot` without fixing them, it would have shipped a real double mount that no
  screenshot would reveal, because `createRoot` clears the container and the second tree
  simply replaces the first.

- **An infinite loop of `setState` callbacks is invisible to React and to the test runner.**
  React's "Maximum update depth exceeded" guard counts *nested renders*; a loop that goes
  through `setState` callbacks and promise resolutions never trips it. And an unbroken chain
  of microtasks starves the macrotask queue, so Vitest's per-test timeout never fires either.
  The failure mode was a test command that produced no output and never returned. Anything
  that converts `componentWillReceiveProps` to `componentDidUpdate` should assume this is
  waiting for it.

- **StrictMode is a leak detector.** Both bugs it found in `FeatureDiscoveryPrompt` — a portal
  `<div>` never removed and a `<style>` element per construction — are unmount-path bugs that
  an application which mounts once and never unmounts can carry forever. Neither was caused
  by the React upgrade; both were found by it. That is the argument for turning StrictMode on
  ahead of the UI batches rather than after them.

- **`@testing-library/react@12` was a hidden React-version pin.** It renders with
  `ReactDOM.render`, so it had to move to v16 in the same commit. Nothing in the brief or in
  batches 1–3 flagged it, because it only breaks at the moment React 18 arrives.

- **Two tests had to grow a `QueryClientProvider`**, and that is the proof the hooks are real
  rather than cosmetic: `DbSchema` and `LeftPane` now fail with *"No QueryClient set, use
  QueryClientProvider to set one"* when rendered bare. An imperative `queryClient.query`
  needs no context and would have kept passing.

## Findings carried forward

- **Batch 5 (MUI v4 → v7).** React 18 is in, so the version constraint is satisfied and the
  batch is unblocked. Four console messages are waiting for it, two of them new in this batch:
  `withMobileDialog` is deprecated (from `NewRow.js`), `Help.js` supplies a `children` a
  `Modal` cannot ref, and **two `findDOMNode` deprecations coming from react-transition-group
  inside MUI v4's `ButtonBase` ripple and its `Fade`/`Modal`**. MUI v7 drops `findDOMNode`, so
  all four should clear together. Be aware that MUI's own deprecation warnings will only
  appear in the states where the components mount — see the `EditCard` finding above.
- **Batch 6 (react-table → x-data-grid).** The two remaining lifecycle warnings are its
  entire remit, and `src/App.test.js`'s assertion is the thing to flip to an empty list when
  the dependency goes. Carry `DataTable`'s `_id` quirk across deliberately rather than by
  accident: rows are keyed with the *previous* table's primary keys, which is documented at
  `getDerivedStateFromProps` in `src/components/DataTable.js`. The grid should key rows from
  `props.dbPkInfo` directly and the quirk should die with the component.
- **Batch 7 (query builder).** `RightPane.js`'s string refs are already gone — one
  `createRef()` named `queryBuilder`, sixteen `.current` reads — so that part of the brief is
  done and batch 7 inherits a slightly smaller job. Its `componentDidUpdate` is where the
  jQuery destroy/rebuild lives, and it carries the `prevProps === this.props` guard; whatever
  replaces it must keep an equivalent, or submitting a query will rebuild the builder
  underneath the user. `queryRows` should become `useMutation` as part of that rewrite.
- **Batch 10 (close the types).** Fifteen `.js` files remain and four of them —
  `DataTable` 365, `Downloads` 235, `RightPane` 229, `NewRow` 125 — still hold 64% of the
  1,474 findings. The React Compiler's lint rules are sitting in `eslint-plugin-react-hooks`
  v7's `recommended` preset, disabled with a comment pointing here; switching from
  `reactHooksRules` to the full preset is the one-line start of that work.
