# PostGUI

React 19 single-page app (Vite 7, pnpm, MUI 9, TypeScript throughout) that front-ends any PostgreSQL
database via a PostgREST API. Dormant since ~2019; now being revived.

## Branch policy

**Never commit to `master`.** Cut a topic branch from it, and come back through a pull
request. (The `modernization` branch was merged in December 2026 and is finished.)

**Commit as often as the work warrants — but never push.** Do not run `git push`, create
pull requests, or publish anything to github.com. Everything stays local; publishing is
the user's call, every time.

## Batch numbers

Comments, commit messages and this file refer to numbered batches. They are the steps of the
modernization, 1 to 23. Their write-ups are kept outside this repository.

## Running the app

```bash
pnpm install                            # pnpm, not npm; see below
.claude/scripts/devserver.sh start      # -> http://127.0.0.1:8771  (or: pnpm dev)
```

Batch 2 replaced Create React App with Vite, and the two environment flags that used to be
load-bearing (`CI=true`, `NODE_OPTIONS=--openssl-legacy-provider`) are gone with it. Host,
port and `strictPort` live in `vite.config.ts`, so `pnpm dev` and `devserver.sh` cannot
drift apart. `devserver.sh` exists for detached, scripted use — it writes a pid and a log
under `.claude/.run/` and knows how to wait for a rebuild.

**Several worktrees of this repository run on one machine, and the tooling assumes it**
(batch 13). `POSTGUI_PORT` moves the dev server, `preview`, `devserver.sh` and the Playwright
suite together; the default is 8771. `devserver.sh` only touches the server its own checkout
started: `start` fails and names the holder when anything else has the port, and `stop`
leaves that process alone. Before batch 13 `stop` killed whatever was on the port and `start`
reported somebody else's server as its own.

`pnpm build` writes `dist/`; `pnpm preview` serves it on the same port. `pnpm build` also
enforces the bundle budget -- see "Code splitting" below -- so it fails when the initial load
grows.

### pnpm specifics worth knowing

- **The Node floor is 24.15, and it was measured** (batch 14; `engines.node` is
  `^24.15.0 || >=26.0.0`). pnpm 11 cannot start on Node 20 at all, and on 22 the tests
  that read a blob back fail (13 now, in `download.test.ts` and `Downloads.test.tsx`).
  Node 26 needs Vitest 5: under Vitest 4, 43 tests fail there. pnpm only warns about an
  unsupported engine; it installs anyway.
- **Some versions are held back on purpose.** `react-querybuilder` and its Material adapter
  stay at 8.23.1 (moving them costs about 5.5 kB gzipped for no fix this application needs),
  and **only the lockfile holds them**, so a bare `pnpm update` moves them.
  `@vitejs/plugin-react` stays at 5, because 6 requires Vite 8 and drops the `babel` option
  the React Compiler is configured through. After any update run `pnpm dedupe --check`:
  `pnpm update` will happily put a second copy of a shared package in the bundle.
- **There are two TypeScripts, on purpose** (batch 20). `@typescript/native` is TypeScript 7
  and provides `tsc`. `typescript` is an alias for `@typescript/typescript6`, provides
  `tsc6`, and is what typescript-eslint loads, because it accepts nothing from 6.1 up. So
  ESLint reads `tsconfig.json` with TypeScript 6: keep options only 7 knows out of it, since
  ESLint ignores one without a word. Go back to one version when a stable typescript-eslint
  accepts 7 (their issue #10940).
- **`packageManager` is pinned** in `package.json`, and `pnpm-lock.yaml` is committed. CI
  installs with `--frozen-lockfile`.
- **`pnpm-workspace.yaml` carries install policy**, not workspace members: pnpm 10+ reads
  `allowBuilds` (esbuild's postinstall) and `patchedDependencies` from there rather than
  from `package.json`.
- **There are no patches and no vendored globals any more.** Batch 2 carried
  `patches/jQuery-QueryBuilder@2.5.2.patch` and `src/vendor/{jquery,queryBuilder}.js`,
  which existed to make a jQuery plugin importable by a bundler and to publish
  `window.$` for its UMD wrapper. Batch 7 removed the plugin, so `patchedDependencies`
  is gone from `pnpm-workspace.yaml` along with all three files.

## Type checking is a separate step, on purpose

Vite does not type-check. That is a design decision on its part, not a breakage: esbuild
strips types without reading them, so builds stay fast and `tsc` owns correctness.

```bash
pnpm typecheck        # tsc --noEmit, on TypeScript 7; about 0.8s, currently clean
```

It runs in CI ahead of lint, test and build. Run it yourself whenever you touch `.ts`/`.tsx`
— nothing in the dev server will tell you.

(This replaces a worse situation. CRA 3.x ran `fork-ts-checker-webpack-plugin` in a worker
that died on modern Node, so the build parked at `Files successfully emitted, waiting for
typecheck results...` forever and type errors were silently never reported at all.)

**In a worktree under `.claude/worktrees/`, a clean typecheck does not prove an import
exists.** Node module resolution walks up, so a package this checkout does not have is found
in the main checkout's `node_modules` instead. Batch 15 hit it: MUI 9 had removed an icon,
the build failed, and `tsc` said nothing because it was reading MUI 7 from next door. After
changing a dependency, this has to print nothing:

```bash
pnpm exec tsc --noEmit --listFiles | grep '^/' | grep -v "^$(pwd)/"
```

`tsconfig.json` is `strict` with `noUncheckedIndexedAccess`. `allowJs` and `checkJs` are
gone — batch 10 converted the last eleven `.js` files, so there is no unchecked JavaScript
left to allow. The one file that is still `.js` is `eslint.config.js`, which is no longer
in `include`; typescript-eslint reaches it through
`parserOptions.projectService.allowDefaultProject` so that it is still linted with type
information rather than being the one unlinted file in the repository. One setting
there is load-bearing at runtime: **`useDefineForClassFields: false`**. esbuild reads it
from `tsconfig.json`, and it decides whether class property initializers compile to
assignment (what babel-preset-react-app did) or `Object.defineProperty`. No class component
is left to care (batch 16), but `Auth`, `ApiError` and `ExportError` are still classes.

## Linting and formatting

```bash
pnpm lint             # eslint . --max-warnings 0
pnpm format           # biome format --write .
```

ESLint 10 flat config (`eslint.config.js`), typescript-eslint in **`strictTypeChecked`** mode
with `projectService`, so the rules that matter here (`no-unsafe-assignment`,
`no-unsafe-member-access`, `no-unsafe-call`, `no-unsafe-argument`, `no-unsafe-return`) have
real type information. Biome is configured for **formatting only** -- `linter.enabled` is
`false` in `biome.json` -- because it cannot yet answer "what is the inferred type of this
expression". ADR 0001, decisions 4 and 5.

Four things about it are worth knowing:

- **`--max-warnings 0`, and there is no grace list.** Batch 2 introduced two: a
  `**/*.{js,jsx,cjs,mjs}` block that re-declared every rule at `warn`, and an explicit
  `legacyTypeScriptFiles` naming the pre-2026 `.tsx` files and the rules they tripped.
  They kept the inventory visible and counted without blocking the batch that had to fix
  it, and `--max-warnings` ratcheted the number down: 2072 after batch 2, 1491 after
  batch 3, 1474 after batch 4, 1473 after batch 5, 1108 after batch 6 (`DataTable.js`,
  365), 874 after batch 7 (`RightPane.js`, 229, plus `src/vendor/jquery.js`), 586 after
  batch 8 (`Downloads.js`, 235, plus `src/components/WebWorker.js`, 53), 434 after
  batch 9 (`HistoryPane.tsx`, 117, and `App.tsx`'s class, 35), and **0** after batch 10.
  Both lists and the two helper functions that built them are deleted. There is one rule
  set, it applies to `**/*.{ts,tsx,js}`, and every finding is an error. A change that
  adds a warning fails `pnpm lint`.
- **`eslint-plugin-react-hooks` runs the full v7 `recommended` preset**, which folds in
  the React Compiler's own rules -- `immutability`, `purity`, `refs`, `globals`,
  `static-components`, `preserve-manual-memoization`, `set-state-in-render` and seven
  more. Batch 10 turned them on with the compiler, as ADR 0001 said it would.
- **One rule in this repository is switched off rather than obeyed**, and it is
  `react-hooks/set-state-in-effect`. It flags seven sites -- three in `RightPane.tsx`,
  two in `Screen.tsx`, one each in `NewRow.tsx` and `HistoryPane.tsx` -- every one of
  them "a prop changed, so reset the state derived from it". The rule is
  right that an effect is not the best expression of that, but the first two are the
  load-bearing architecture of batches 7 and 9, pinned by `RightPane.test.tsx` and
  `router.test.tsx`. The sites are listed in `eslint.config.js`. It is named once there
  rather than disabled seven times at the call sites, so that it reads as one piece of
  outstanding work rather than seven local decisions. **Batch 11 was assigned it and did
  not do it**, on the grounds that re-expressing those five as a `key` or as derived state
  is a design change to how this application decides what is on screen, not a lint fix --
  and batch 11 was already doing four other things. There were eight until batch 21, when
  `Downloads.tsx` began to compare its props with `seen` while rendering. Whoever picks up
  the rest has 56 end-to-end tests to check against, which batch 11 did not. The rule does
  not recognise a reducer's `dispatch`, so five more places are outside the count:
  `eslint.config.js` names them.
- **`as` is banned** (`consistent-type-assertions`, `assertionStyle: "never"`). `as const`
  is exempt -- the rule skips const assertions -- and `satisfies` is the preferred
  alternative. The escape hatch is an `eslint-disable` comment, and
  `eslint-comments/require-description` makes the `-- <justification>` mandatory, so every
  surviving assertion is both greppable and explained. There are currently none.

**The tree-wide Biome reformat has now been run**, and `pnpm format:check` exits 0. It was
deliberately deferred from batch 2 onward — it would have buried the toolchain swap in a
whole-repo whitespace diff — and the count recorded here drifted from 24 to 62 as the
`e2e/` suite arrived. It was done in one commit of its own, separate from any behaviour
change, and `typecheck`, `lint`, the 258 tests and the build were all green across it with
the bundle bytes unchanged to the decimal.

Two things format this repository now, and they must agree or files churn:

- **Biome runs after every Claude `Write` and `Edit`**, as a `PostToolUse` hook in
  `.claude/settings.json`, on the one file just written.
- **VS Code formats on save with Biome**, via `.vscode/settings.json`.

Three things are worth knowing about that pair:

- **`.vscode/settings.json` turns `editor.formatOnSave` *off* at the workspace root and
  back on per language**, for the seven Biome handles (`javascript`, `javascriptreact`,
  `typescript`, `typescriptreact`, `json`, `jsonc`, `css`). It has to be per-language:
  user-level settings pin `editor.defaultFormatter` per language — five to Prettier, and
  `[typescript]` to the built-in TS formatter — and a bare top-level default does not
  outrank those. Markdown, Python, YAML and shell are therefore not formatted on save at
  all, which is the point: Biome cannot format them, so anything that did would be a
  formatter this repo has not chosen. This is workspace-scoped; Prettier remains the
  default in every other project.
- **`importSorter.generalConfiguration.sortOnBeforeSave` is `false`, and its 30 lines of
  ordering rules are deleted.** The extension was reordering imports on every save with a
  2019 rule set that still ranked `^@material-ui` — a library batch 5 removed — and it
  hoisted `import React` above a file's docblock in `DbPicker.tsx`. Biome's own import
  sorting is `assist`, still disabled in `biome.json`; turn that on rather than
  reintroducing a second tool.
- **The hook cannot stray.** Biome refuses anything outside its own `biome.json` scope — an
  unknown extension, an excluded directory (`dist/`, `public/`), a path outside
  the repository — with exit 1 and no write. The hook ends in `2>/dev/null || true`, so a
  refusal is silent and never looks like a failed edit.

Both are formatters only, exactly as `pnpm format` is. `linter.enabled` is still `false` in
`biome.json`; ESLint remains the only thing that reads types. See ADR 0001, decisions 4 and 5.

## Tests

```bash
pnpm test               # vitest run
pnpm test:watch         # vitest
```

Vitest with jsdom, configured in the `test` block of `vite.config.ts`. **35 files, 649
tests** (count with a run: `vitest list` prints each `it.each` once) -- and a separate
Playwright suite, `pnpm test:e2e`, which is described further down. The Vitest suite needs
no backend and the Playwright one needs nothing else: render smoke tests for `App`,
`LeftPane`, `RightPane` and `LoginDialog`, batch 6's `DataTable.test.tsx` (row keying, the
no-primary-key fallback, read-only cells), batch 3's boundary suite --
`src/api/schemas.test.ts` (the Zod schemas against captured real PostgREST responses),
`client.test.ts` (the failure taxonomy), `messages.test.ts`, `queries.test.ts` (row
cancellation, and since batch 21 which row requests may share an answer) and
`src/components/DbSchema.test.tsx` -- batch 4's `src/api/hooks.test.tsx` (the four `Read<T>`
states, deduplication, token-keyed caching, abort-on-unmount), and batch 7's
`src/utils/queryRules.test.ts` (107: the saved-query schema against 20 kinds of malformed
input, the jQuery-QueryBuilder conversion, and the composed PostgREST filter) and
`src/utils/library.test.ts` (the column type mapping), and batch 8's
`src/utils/exportFormats.test.ts` (51: every quirk of the CSV, XML, JSON, FASTA and
clipboard output, and the file-name generator) and `src/utils/download.test.ts` (8), and
batch 9's `src/router.test.tsx` (10, which render the whole application and then read
`window.location`), `src/utils/appSearch.test.ts` (18), `src/utils/queryHistory.test.ts`
(22) and `src/components/HistoryPane.test.tsx` (11), and batch 11's
`src/utils/debounce.test.ts` (4) and `src/data/models/configModel.test.ts` (5, the
runtime-configuration precedence -- see "Deployment"), and batch 12's
`src/components/Downloads.test.tsx` (37: every way a download or a copy can end, the batch
window, FASTA and the column picker), and batch 16's seven files, written around the last
four class components before they were converted: `DbSchema.parent.test.tsx` (21: what the
schema tree tells its parent, and in what order), `DataTable.edit.test.tsx` (22: staging,
discarding and submitting, through the real grid), `DataTable.races.test.tsx` (8: a table
switch or a render while a write is in flight), `DataTable.strict.test.tsx` (3: one
confirmed press is one write), `RightPane.edit.test.tsx` (2),
`src/router.databases.test.tsx` (1: switching between two databases; `config.json` names
only one) and `FeatureDiscoveryPrompt.test.tsx` (13), and batch 17's `Navigation.test.tsx`
(5: the search field's colour, and what empties it), and batch 21's
`RightPane.batch.test.tsx` (4: what the downloads pane is told about the total), and batch
23's `DataTable.address.test.tsx` (88: which row a write reaches, judged by what a fake
database holds afterwards), and `Auth.test.ts` (8: what a login may answer. The `login()` in
`scripts/` sends no `tokenExpiry`, so this is the only test of an answer that has one), and
2.0.1's `src/utils/cellValue.test.ts` (what typed text becomes, by the kind of column) and
`NewRow.test.tsx` (that the dialog uses those rules, and sends nothing it cannot read).

Five of them are regression pins worth knowing about before you touch a lifecycle, the grid
or the query builder. (For the address bar it is `src/router.test.tsx`; see "Routing".)

- **`src/App.test.tsx` asserts that React's legacy-lifecycle warning names *no*
  component.** `src/setupTests.ts` captures those warnings through
  `src/testUtils/lifecycleWarnings.ts` instead of printing them, and the test reads the
  captured component list. It named ten components before batch 4 and two
  (`ReactTable`, `ReactTablePagination`, both inside `react-table@6`) until batch 6
  removed that dependency. Batch 9 made the three tests in that file `await` the shell:
  `RouterProvider` resolves its first match after mount rather than during it, so a
  synchronous `render(<App/>)` now returns an empty container -- which would have made
  the assertion pass by measuring a tree that had not been built. Because an empty list is also what a *broken* capture
  produces, the test feeds the module React's own message shape as a canary and clears it
  again -- so the empty reading stays a reading. Reintroduce `componentWillReceiveProps`
  anywhere and this fails by name.
- **`src/components/DataTable.test.tsx` asserts how rows are keyed**, on mount and across
  a table switch. Until batch 6 the grid keyed rows with the *previous* table's primary
  keys, which gave every row on a freshly selected table the same id. The comment on that
  test carries the old readings.
- **`DbSchema.test.tsx`'s "selecting the first table settles"** counts `changeTable`
  calls under `StrictMode`. It exists because the first version of batch 4's
  `componentDidUpdate` conversion made `state.table` and `props.table` chase each other
  forever through `setState` callbacks -- which React's update-depth guard never catches,
  because no render is involved. The symptom was a hung test run, not a failure.
- **`RightPane.test.tsx`'s "the re-render guard"** counts row reads. It is the same class
  of loop one component down, and until batch 7 nothing pinned it: the guard was
  `if (prevProps === this.props) return;` in `RightPane.componentDidUpdate`, and the only
  test that fails when a guard of this kind is removed was `DbSchema`'s. The guard is two
  dependency arrays now. Widen one and "does not re-read rows when its own state changes"
  fails with `expected 2 to be 1`; remove one entirely and the run hangs, exactly as batch
  4's did.
- **`library.test.ts`'s type mapping** pins the fix for the white screen. Every OpenAPI
  type that is not one of the four it recognises -- including a column PostgREST gives no
  `type` at all -- has to read as text. Pass one through unmapped and `/` stops
  rendering.

They need no backend: `src/setupTests.ts` installs the fake PostgREST in
`src/testUtils/postgrest.ts` by swapping `globalThis.fetch`. That is deliberately
framework-agnostic -- no `vi.mock`, no msw -- which is why the suite moved from jest to
Vitest without a rewrite. Keep it that way. (Batch 2 swapped axios's `adapter` instead;
batch 3 replaced axios with `fetch`, so the hook moved but the principle did not.)

## The PostgREST boundary lives in `src/api/`

Everything that crosses the network goes through `src/api/client.ts` (`fetch` +
`AbortController`), is validated by `src/api/schemas.ts` (Zod), fails as one of the six
kinds in `src/api/errors.ts`, and is explained to the user by `src/api/messages.ts`.

TanStack Query sits on top in two layers. `src/api/hooks.ts` is the one to reach for:
`useOpenApiDocument`, `useForeignKeys` and `usePrimaryKeys` return a `Read<T>` -- one of
`skipped | pending | success | failure`. `skipped` is the state TanStack has no word for
and this application needs, because `config.json` can switch the foreign-key and
primary-key endpoints off entirely, and a database that was never asked has not failed.
`src/api/queries.ts` keeps the `QueryClient`, the cache keys, and `queryRows` /
`queryRowBatch` / `cancelRowQueries` / `invalidateRowQueries`. Rows are the one read that
is not a subscription: they are fetched on a button press against a freshly composed URL,
which is a command, so `RightPane` wraps `queryRows` in a `useMutation` rather than a `useQuery`.
Going through `queryRows` rather than `fetchRows` is what keeps the request in TanStack's
cache with a signal TanStack owns, so `cancelRowQueries()` can abort it.

**`postgrestKeys.rows` holds everything that can change the answer**: the address, the token,
the kind of count and the `Range`. It was the address alone until batch 21, so a batch asked
for while another was loading was saved with the other one's rows. A new option on
`fetchRows` belongs in that key too.

**A write is for one row, and its answer has to be read** (batch 23). `patchRow` and `deleteRow`
send `Prefer: handling=strict, max-affected=1`, so PostgREST 12.2 and later refuse a write that
would reach a second row (`PGRST124`). 12.0 refuses the preference itself (`PGRST122`), and the
write is sent once more without it. A write that matched nothing is still `200 []`, not an
error: `missOf` in `DataTable.tsx` compares the answer with the row that was picked, and only a
change that happened goes in the change log.

`DbSchema.tsx` is two components. `DbSchema` calls the three hooks and `DbSchemaView` gets
the `Read<T>`s as props. Batch 4 split them because a class cannot call a hook, and batch 16
kept the split after the class was gone: the wrapper decides what to ask the database, the
view decides what the answers mean, and a test can hand the view an answer.

`axios` and `axios-cancel` are gone. If you need a new endpoint, add it to `client.ts` with
a schema; do not call `fetch` from a component.

## React 19, the Compiler, StrictMode, and lifecycles

`src/index.tsx` is the entry point: one `createRoot`, wrapped in `<StrictMode>`, around
`components/App.tsx` -- which is 180 lines of theme, `QueryClientProvider` and
`RouterProvider`, and nothing else. (Batch 9 moved the three-pane shell out of it into
`components/Screen.tsx`, a function component, and the routing into `src/router.tsx`.
The router is built per mount rather than at module scope, because every test in
`src/App.test.tsx` renders `<App/>`.) Before
batch 4 there were two `ReactDOM.render` calls into `#root` -- one at module scope in
`components/App.tsx` and one here -- which the legacy renderer merged into a wasted
full-tree render, and which `createRoot` would have turned into two independent roots.
Do not render from module scope again.

**StrictMode double-invokes renders and simulates a mount/unmount/mount in development.**
That is not a bug and it is not the double mount above; it is React checking that
mounting is idempotent. It found two real leaks in this codebase (a portal `<div>` that
was never removed, and a `<style>` element injected per construction), so treat anything
it surfaces as a genuine finding rather than noise. Production mounts once.

Batch 10 moved this to **React 19**, and no source change was needed. That is the point:
ADR 0001 scheduled React 19 for the first batch at which nothing in the tree used an API
React 19 removes. `ReactDOM.render`, `unmountComponentAtNode` and `findDOMNode` went in
batch 4; string refs in batch 7; `propTypes` earlier in batch 10, when the last files
carrying them became TypeScript. `prop-types` is no longer a dependency.

**React 19 did *not* remove the legacy lifecycles**, and it is worth knowing before anyone
decides `src/App.test.tsx` is obsolete. `componentWillReceiveProps`, `componentWillMount`
and `componentWillUpdate` still work exactly as they did in 18 -- supported, deprecated,
and reported through the same `console.warn`. Probed against the installed React with a
throwaway class, `offendingComponents()` returns `["Legacy"]`. That test is still the only
thing watching for a reintroduced lifecycle, and it is still a warning capture rather than
an error. (They were gone from this tree already: batch 4 for the eight application
components, batch 6 for `react-table@6`'s two.)

Two smaller React 19 rules that did bite, both now fixed and commented where they were:

- **A ref callback's return value is its cleanup function.** `ref={(node) => (this.node =
  node)}` returns the node. Ref callbacks get block bodies here.
- **`theme.components`' `defaultProps` in `App.tsx` is MUI's mechanism**, not React's
  `Component.defaultProps`, and is unaffected by React 19 removing the latter.

**The React Compiler is on**, through `@vitejs/plugin-react`'s `babel` option with
`target: "19"` -- which is also what turns Babel back on for `src/` at all. It is silent
by default, so `vite.config.ts` carries an env-gated logger to make it checkable:

```bash
REACT_COMPILER_LOG=/tmp/compiler.log pnpm build   # one record per function
curl -s http://127.0.0.1:8771/src/components/RightPaneChips.tsx | head -20
```

The second command is the end-to-end proof: a compiled module opens with an import of
`react/compiler-runtime` and `const $ = _c(28)`. Twenty-nine functions compile and none is
refused. `pnpm build` prints both counts and **fails when the compiler refuses a function**
(`compilerCoverage` in `vite.config.ts`, batch 12); accepting a refusal means naming the
file in `COMPILER_EXCEPTIONS` with the reason. Five things are worth knowing:

- **A `finally` anywhere inside a component or hook drops the whole component.** The
  compiler cannot lower it (`category: "Todo"`, its own limitation), and as of December
  2026 no published build can. `Downloads.tsx` went uncompiled from batch 10 for exactly
  this. The answer is `whileBusy` in that file: a plain module-level function holds the
  `try/catch/finally` and the handlers pass it the work. Do not swap `finally` for a
  trailing statement instead -- 1.0.0 also refuses a conditional inside a `try` block.
- **The lint plugin and the build do not run the same compiler.**
  `eslint-plugin-react-hooks` bundles its own, newer copy. They agree on this tree and not
  in general, so a clean lint is not evidence that a component compiled. The build is.
- **A class component is skipped entirely** and logs nothing, so the gate cannot see one.
  There are none since batch 16. Do not add one.
- **A `function` declared inside a component is not hoisted once it is compiled.** Calling
  it above its declaration throws `Cannot access 'x' before initialization` at run time, and
  `tsc` and ESLint say nothing. Declare it first, or move it out of the component.
- **A compiled component re-reads nothing that is not a prop, state or context.** Reading
  `window.innerWidth` while rendering keeps the first answer. `Circles` holds it in state.

It also found one real rules-of-React violation, in `Screen.tsx`: the lazily-initialised
ref batch 9 wrote (`authRef.current ??= new Auth(activeDb)`) reads a ref during render.
It is `useState<Auth>(() => new Auth(activeDb))` now. Expect the compiler to be right
about this class of thing; report what it finds rather than working around it.

**There are no class components.** Batch 16 converted the last four (`Circles`,
`FeatureDiscoveryPrompt`, `DbSchemaView` and `DataTable`). What their lifecycles turned into
is worth copying, because each one replaced something that had been got wrong here before:

- **State that follows a prop is reconciled while rendering**, never in an effect: compare
  the prop with the copy of it last acted on, and dispatch if they differ. An effect commits
  one frame of the new prop beside the old state, which in `DataTable` is a grid with
  duplicate row ids. Compare the *named* value. `getDerivedStateFromProps` could only ask
  "did the parent render?", so a render that brought no new rows undid what a write had just
  done to them.
- **An effect that reacts to a change lists what changed**, and reads everything else through
  `useEffectEvent`. `componentDidUpdate` also ran after a component's own `setState`, which
  is how batch 4 got a loop that never ended. `react-hooks/exhaustive-deps` checks the list.
  `RightPane.tsx` is the worked example, and `RightPane.test.tsx` pins it.
- **What a promise reads when it settles is a choice.** `this.props` was always the newest and
  a closure is always the oldest. `DataTable` keeps the table and database a write was made in,
  and reads the session and the refresh from a ref called `latest`.
- **Nothing happens inside a `setState` updater but arithmetic.** `StrictMode` runs one twice.
  `EditCard`'s confirming buttons called their action from one, so in development every
  confirmed Submit wrote everything twice, audit rows included.

The four are pinned by tests that ran against the classes first.

## The data grid is `@mui/x-data-grid`, and seven things about it are load-bearing

Batch 6 replaced `react-table@6` with `@mui/x-data-grid` 9 (MIT tier) and converted
`src/components/DataTable.js` to `DataTable.tsx`.

- **The rows are derived again when `data`, `dbPkInfo` or `table` is a new value, and always
  into a new array.** The grid looks at its rows again only when it is handed one. Logging in
  brings primary keys for rows that are already on screen, so `data` is the same array and
  the rows still have to be keyed again. An owner that wants the grid to change has to send a
  new array too, which is why `RightPane.insertNewRow` does not splice.
- **`key={table}` on the `DataGrid` is not cosmetic.** Selecting a table replaces
  `columns`, replaces `rows` and flips `checkboxSelection` off in one render, and the grid
  logs `The prop colDef is marked as required in GridHeaderCheckbox, but its value is
  undefined` when all three happen together. Remounting also drops a sort model that named
  the previous table's columns.
- **Row ids come from `props.dbPkInfo` and `props.table`, keyed by row object.** Not by
  position: `processRowUpdate` edits the stored row in place, and the id must not move
  when a value does -- including when the edited column is part of the primary key. Tables
  with no primary key fall back to `#<index>` and are read-only. An id is unique within its
  table and no further, so a DELETE that answers after a table switch must not remove one.
- **Some rows are locked** (batch 23): shown, with no editor and no checkbox. `keyLockOf` locks a
  row whose key is a number `JSON.parse` may have rounded, or is missing, a list or an object.
  `keyRows` also locks rows that show the same key, and gives each its own id (`["1"]~2`).
- **The changes to one row go in order** (batch 23): other edits, then edits of the key, then the
  delete, each sent to the key the row has by then (`sendInOrder`). A pending change is filed
  under the key in the database, which is not the one on screen once a key cell was edited.
- **Pending changes are kept by database and then by table** (2.0.1). By table alone, what was
  staged in one database's `actor` was listed, and submitted, in the other's. An action that
  names a table names its `dbIndex` too, because a write can end after either has changed.
- **`src/utils/cellValue.ts` says what typed text means** (2.0.1), for a cell and for a new
  row. Do not convert with `Number(text)` or `Boolean(text)`: the first turned a slip of the
  finger into an empty cell, and the second made `false` true. It answers with a value or with
  a sentence saying why there is none, and then nothing is staged. A list or a document opens
  as JSON (`editorFor`). `holdsJson` on the field is what tells an empty `jsonb` cell from an
  empty text one.

Two things it does **not** do, both deliberate: **multi-column sorting** is gone (the MIT
tier forces `disableMultipleColumnsSorting`, so this is not a setting), and the grid is the
heaviest thing in the tree -- 424 kB raw with its virtualizer and internals. (A column the
user has dragged wider now stays that way until the columns change. It used to snap back on
the next render, because the class built the column list again every time.) Batch 11 made it
a lazy chunk; see "Code splitting" below. `RightPane` imports it through
`lazy(() => import("./DataTable"))`, so **a test that touches the grid has to `await` it**
(`RightPane.test.tsx` uses `findByText`, not `getByText`).

## The query builder is `react-querybuilder`, and the saved format is its own

Batch 7 replaced `jQuery-QueryBuilder` 2.5 with `react-querybuilder` 8 plus
`@react-querybuilder/material`, and converted `RightPane.js` to `RightPane.tsx`. jQuery is
gone from the project, along with `dot`, `src/vendor/`, `patches/` and
`src/styles/QueryBuilder.css`.

- **`src/utils/queryRules.ts` owns what a query *is*.** One Zod schema, one operator
  table, one function that composes a PostgREST filter. A saved query arrives from
  `localStorage` or the `?query=` parameter of a shared link — both editable by anyone — so
  it is a boundary in exactly the sense `src/api/schemas.ts` is, and nothing gets in without
  passing a schema there. `parseSavedQuery` answers `null` for every kind of wrong instead
  of throwing three frames later.
- **What `buildFilterParam` returns is ready for a URL; do not encode it again** (batch 21).
  Values and column names are quoted and escaped where PostgREST would misread them (inside
  an `in` list or an array the user does the quoting), and the whole filter is
  percent-encoded once. `=` is encoded too, so the row limit, which stays last, is the only
  `limit=` a batch download can find and raise. `exportFileName` decodes the filter for the
  file's name. The address of an edit or a delete is built the same way, by
  `buildKeyFilterParam` (batch 23). Keep it inside `and=(...)`: written as `column=eq.value`, a
  key column called `limit` or `offset` is not read as a filter, and the write reaches every row.
- **The saved format was migrated, and old queries are converted on read.** What is stored
  now is react-querybuilder's `RuleGroupType` (`combinator`, `rules`, `not`);
  jQuery-QueryBuilder's (`condition`, `valid`, a duplicated `id`/`field`, a `type` and an
  `input` per rule) is still accepted and converted. Nothing rewrites `localStorage` in
  place. `toSavedQuery` strips the builder's internal UUIDs before a query is written down,
  which is worth ~55 characters per rule in a shared link.
- **The column type mapping is total, and that is why `/` renders.** `getQueryFields`
  (`src/utils/library.ts`) maps `integer`, `number`/`numeric`, `boolean` and `array`, and
  everything else — including a column PostgREST gives no `type` at all — reads as text.
  The old `getQBFilters` passed unrecognised types straight through to a plugin that
  validates against a closed list and throws; `film.special_features` is `text[]`, so the
  landing route was a white screen. Array columns get PostgREST's `cs`/`cd`/`ov` operators
  and the two null tests. There is no `=` on an array and no string `contains`; the
  reasons are on `defaultOperatorsFor`.
- **Rows are a `useMutation`, not a `useQuery`.** Pressing Submit twice against an
  unchanged URL has to ask the server twice, which a query keyed on that URL will not do.
  The mutation function still goes through `queryRows`, so the request still carries a
  TanStack-owned `AbortSignal` and `cancelRowQueries()` still aborts it. `refreshRows`
  therefore survives — batch 6's note that it could be deleted assumed `useQuery`.
- **The rows carry the table they came from.** `RowsView.table` exists because the grid
  keys every row by the *current* table's primary keys: clear the rows from an effect and
  there is one render in which the table is new and the rows are old, and several rows get
  the same id. Compare `view.table === table` before rendering anything derived from rows.
- **The Material adapter hardcodes `variant="contained" color="secondary"`** on every
  action button, which in this theme is the Submit FAB's pink. `styleSheet.queryBuilder`
  restyles them and repoints three of react-querybuilder's CSS custom properties at the theme.
  It imports `query-builder.css`, not the layout-only file: diffed, the full one adds only
  a border and background on `.ruleGroup`, the drag-and-drop indicators, and the colour of
  the branch lines the layout file draws but never makes visible.
- **The builder lives in `src/components/QueryBuilderPane.tsx`** since batch 11, so that it
  can be its own chunk. `RightPane` loads it with `lazy()`; the stylesheet moved with it and
  Vite emits it as the chunk's own CSS.
- **`QueryBuilderPane` gives the query its ids** (batch 18). A query from the address has
  none, and the builder then handed out new ones on the first change, which replaced the box
  being typed into. It happens there and not in `RightPane` because `prepareRuleGroup` would
  pull the builder into the entry chunk. Test typing with real key presses: `fill` and
  `pressSequentially` put the focus back first and hide this.
- **Every selector it draws needs an explicit accessible name, and `translations` is not
  enough.** The adapter puts `translations.<control>.title` on the wrapping `FormControl`,
  not on the `role="combobox"` node, so `QueryBuilderPane` wraps `MaterialValueSelector` and
  `MaterialValueEditor` in `controlElements` to put the title on the control itself
  (`inputProps` for the selector, `extraProps.slotProps.htmlInput` for the editor). Without
  it the combinator between two rules announces as "AND, combobox".

## The export path is `src/utils/exportFormats.ts`, and it owns the bytes

Batch 8 rewrote the downloads pane. `json2csv`, `js2xmlparser`, `downloadjs` and
`react-copy-to-clipboard` are gone; `Downloads.js` (1,266 lines, 235 lint warnings) is
`Downloads.tsx` (944); `src/components/WebWorker.js` is deleted.

- **`exportFormats.ts` is pure and generates chunks, not documents.** `delimitedChunks`,
  `jsonChunks`, `xmlChunks`, `fastaChunks` yield a row or less at a time; `blobFromChunks`
  (`utils/download.ts`) pulls them through a `ReadableStream` into a `Blob`, so peak
  JavaScript memory is one row rather than the two full copies `json2csv.parse(rows)` plus
  `downloadjs` used to hold. `columnValues` and `exportFileName` live there too.
- **The output is byte-identical to the 2019 libraries, quirks and all**, and the quirks
  are the interesting part: every string cell is quoted whether or not it needs to be, a
  `null` cell is empty while an empty-string cell is `""`, an array cell is JSON with its
  quotes doubled, XML escapes `&` and `<` but deliberately not `>`, and `null` in XML is
  the *text* `null`. `exportFormats.test.ts` pins each one. Verified against the live
  database up to 51,805 rows. **XML has three
  exceptions**, because a parser refused or changed what the library wrote (batch 21): `]]>`
  becomes `]]&gt;`, a carriage return becomes `&#13;`, and a character XML cannot hold is an
  `ExportError` that names the column.
- **A batch is asked for whole, and only a count may end it** (batch 21). The total from the
  grid is usually an estimate, and a `Range` cut short to fit one left rows out without a
  word. So `queryRowBatch` lets the server stop at the last row, takes a 416 as an answer (no
  rows, and the real total), and the file is named after the rows that came back.
- **`Download` and `Copy` are `aria-disabled` while they cannot be used, never `disabled`**: a
  browser takes the focus away from a button that is. The handlers ignore the press. That is
  while an export runs, and until the rows they would save have arrived (`rowsLoaded`). A
  batch has its own request, so it waits only for the columns.
- **`blobFromChunks` keeps the thrown error on the side and rethrows it.** A generator
  that throws mid-stream errors the stream, and a `Response` whose body errored rejects
  `.blob()` with a bare `TypeError: Failed to fetch`. Without the `failure` variable the
  pane reports that instead of the real reason.
- **There is no `resolve.alias` in `vite.config.ts` any more**, and the comment where it
  used to be says why there was one.
- **No web worker, and that is measured, not assumed.** Generating the CSV for 259,025
  rows takes 71 ms on the main thread and `postMessage`-ing the same rows to a worker and
  back takes 27 ms, so a worker would move about 44 ms of an operation whose dominant cost
  (688 ms) is the browser building the blob, off-thread already. Only XML (342 ms) is
  large enough to be worth a thought. The file that was deleted had never run: every call
  site was commented out in 2019 and it referenced `workercode` while defining
  `workercod`.
- **There is no `document.execCommand` anywhere any more.** Batch 8 left one, in
  `HistoryPane.tsx`'s share-link button, because reporting a failure means awaiting a
  promise and that file was not batch 8's. Batch 9 rewrote the file; the handler is
  async and a refusal reaches the user.

## Routing is TanStack Router, and the URL is the application's state

Batch 9 introduced the router. Before it there was none: screen state lived in ad-hoc
component state inside `App.tsx`, and `App.parseURL` -- five regular expressions run over
`window.location.href` inside a constructor -- was the de facto router. A query could not
be linked to.

- **`src/router.tsx` owns the addresses.** `/`, `/db/$dbIndex`,
  `/db/$dbIndex/table/$table`, the 2019 `/queryBuilder/...` spelling (which redirects, so
  an old link upgrades itself in the address bar) and a splat for everything else. The
  shell hangs off the **root** route rather than each child having its own `component`:
  moving from `/db/0` to `/db/0/table/actor` must not unmount the schema, the login
  session or the column visibility. `declare module "@tanstack/react-router"` registering
  the router type is what makes `useParams`, `useSearch` and `navigate` typed rather than
  `any` -- without it this file trips **twelve** `no-unsafe-*` errors (8 assignment, 3
  member-access, 1 argument). Batch 10 re-measured that by deleting the block; the
  comment in `router.tsx` used to say fifteen.
- **`src/utils/appSearch.ts` is the search-parameter boundary,** in the same sense
  `api/schemas.ts` and `utils/queryRules.ts` are. Two things about it are easy to get
  wrong and are commented at length: it never throws (a truncated `?query=` opens the
  table with an empty builder and *says so*, rather than rendering an error page in place
  of the application), and **`validateSearch` deliberately adds nothing to what the link
  carried**, because what it returns is what TanStack Router writes back into the address
  bar. An earlier version returned the diagnosis alongside the values and put
  `&unreadable=%5B%22rowLimit%22%5D` in the user's link. Reading is `readAppSearch`, which
  `Screen` calls.
- **Submit navigates.** `RightPane.handleSubmit` puts the query in the address and the
  effect that reads rows is keyed on the address, so Back and Forward step through the
  queries that were run, and the ten-row preview a freshly selected table gets is the
  state the URL expresses by saying nothing (`preview`).
- **Submit on the address you are at has to ask by itself** (2.0.1). Navigating there changes
  nothing, so the effect does not run. `handleSubmit` gives up what is still running first,
  and waits for that, or the new request is handed the old one's answer.
- **The builder takes the address's query once for each address** (2.0.1), which is what
  `shownAddress` in `RightPane.tsx` remembers. The columns are a new array after every login,
  and following those emptied the builder of the rules not run yet.
- **Two row requests can be in flight at once, and `latestRequestUrl` is what orders them.**
  The effect falls back to an unfiltered ten-row preview while `columns` is still empty and
  issues the real query when they arrive; a `useMutation` does not cancel its predecessor.
  Logging in re-runs the effect (the OpenAPI document is keyed on the token), and before
  batch 11 a late-landing preview could replace a query's results **while the address still
  said the query** -- about one run in six. `onSuccess` and `onError` drop anything whose
  URL is not the current one. `RowsView.table` guards the analogous mistake one level up.
- **The total above the grid is an estimate unless "Get exact row count" is on**, and is
  written `~43` when it is (batch 17). PostgREST's estimate is never below 1, so an empty
  answer says `*/1`, and `viewOf` ignores the total when no rows came back.
- **Sort order and page number are deliberately *not* in the URL.** `DataGrid` is keyed
  on `table` (see above) so a table change remounts it and discards uncontrolled grid
  state by design; making sort and page survive that would undo the reset. And route
  history is the query history now, so every sort click would become an entry in it. The
  reasoning is written out on `AppSearch` and at the top of `Screen.tsx`.
- **`selectTable` returns early for the table that is already selected**, and that is not
  an optimisation. `DbSchema` re-asserts its selection once the schema loads, which was
  free when `changeTable` was a `setState`; every navigation writes `search: {}`, so
  without the guard a shared link lost its `?query=` a second after loading -- right rows
  on screen, wrong link in the address bar. `src/router.test.tsx` pins it.
- **`DbSchemaView` compares `props.table` with the last `props.table`** (`state.tableProp`),
  not with `state.table`. A navigation resolves a microtask later than the `changeColumns`
  beside it, so there is one render carrying the new columns and the old table; comparing
  with `state.table` read that as "somebody selected no table" and the application
  oscillated between `/` and `/db/0` forever.
- **The page is drawn before the schema has arrived, and its arrival undoes things.** It
  empties the builder and starts the batch window and the file name again. So whatever it
  would undo is disabled until then: `ready` in `RightPane.tsx`. A new control in the builder
  or the downloads pane whose state follows `url` or `columns` needs it too.
  `e2e/slow-schema.spec.ts` holds the answer back to check.
- **`DbSchemaView` tells its parent one commit after the change, on purpose.** `Screen` clears
  its copy of the schema in an effect when the database changes. Coming back to a database
  whose schema is cached, the news is ready in that same commit, and told then it would be
  wiped: a table with no columns and no rows. `src/router.databases.test.tsx` pins it.
- **And it tells it the definitions two commits before the columns.** `RightPane` and the grid
  each empty themselves in an effect in between, and React folds each into the next of those
  commits. Batch 16 first told both at once. Nothing looked different and every test passed,
  but after a login the grid collapsed in a step of its own, and a click already on its way to
  the edit card missed it in 19 tries of 20. `DbSchema.parent.test.tsx` pins it, and
  `SchemaState.news` has the detail.
- **Every navigation passes `resetScroll: false`.** A Submit that yanks the page to the
  top takes the results the user just asked for off screen. jsdom implements no scrolling
  at all, so `src/setupTests.ts` stubs `window.scrollTo` for the one call the router
  makes on its initial render.

## The history pane reads route history, and `src/utils/queryHistory.ts` owns the storage

- **A history entry is a route** -- `{ dbIndex, table, query }` -- not a PostgREST URL.
  The 2019 pane stored `http://localhost:3001/actor?and=(...)&limit=25000` and recovered
  the table and the database from it by regular expression, because there was no address
  to record. Clicking an entry *navigates*, so Back undoes it.
- **Two stores, one of them read-only.** What this build writes lives under
  `queryHistory`; the `[url, rules]` pairs written before batch 9 live under
  `localHistory` and are read and converted on every read, never rewritten -- the same
  rule batch 7 applied to the rule format itself. Deleting the history is the one thing
  that clears both.
- **The list is capped at 200 entries.** The 2019 one was unbounded and its only
  protection was a `try/catch` that swallowed the quota error, so a long-lived install
  stopped recording and never said so.

## MUI 9, and the theme that exists only to pin old defaults

Batch 5 replaced Material-UI v4 with `@mui/material` 7 on emotion, and batch 15 moved it to
9 (there is no 8). Three things about the result are easy to misread:

- **There is no JSS, and there never was any application JSS.** The batch brief expected a
  `makeStyles`/`withStyles` → `sx`/`styled` conversion; the tree contains neither, and
  never contained a `MuiThemeProvider` either. Components style themselves with inline
  `style={{...}}`, mostly off a `const styleSheet = {...}` at the bottom of the file, and
  four of them also write `sx`. New code may use either. Emotion is installed because
  `@mui/material` requires it.
- **`src/components/App.tsx` creates the theme, and its contents are a compatibility
  shim.** MUI v5 changed four defaults that no source file mentions: `palette.primary`
  (indigo → blue), `palette.secondary` (pink → purple), `Checkbox`/`Radio`/`Switch` colour
  (`secondary` → `primary`) and `Button` colour (`default` → `primary`). Inheriting them
  repaints the app -- and breaks it against itself, because `Navigation.tsx` hardcodes
  `indigo[500]`/`pink[500]` for the feature-discovery overlays and `DbSchema.tsx`
  hardcodes `indigo[100]`/`indigo[400]` for the selected table. The theme restores v4's
  values at v4's own shades. **Do not delete it to "use the modern defaults" without also
  fixing those five hardcoded call sites** -- and when a batch does restyle the UI on
  purpose, deleting `theme.components` is the right move.
- **`@fontsource/roboto` imports are `latin-<weight>.css`, not `<weight>.css`.** The bare
  modules pull in all nine subsets (72 font files instead of 8) for coverage
  `typeface-roboto` never had. The comment in `App.tsx` says how to add more.

Two v5 behaviour changes are visible and were **not** worked around, because both are the
documented upstream behaviour:

- `Menu` opens *below* its anchor instead of over it (`getContentAnchorEl` was removed in
  v5). The database picker in the left pane is where you see it.
- `autoFocus` on a field inside a `Dialog` now actually works. v4's `TrapFocus` took focus
  to the dialog paper after mount and defeated it, so the login dialog's email field and
  the New Row dialog's Submit button have both started focusing on open.

**A MUI upgrade can change the appearance without failing anything.** v9 did it twice, and
both are pinned in the theme and read back as computed style by `src/App.test.tsx`:

- v9 removed the `styleOverrides` keys `outlinedSecondary` and `textSecondary`, which
  carried batch 11's contrast fix. MUI ignores a key it does not know, and `pnpm build` does
  not type-check, so the build passed with the fix gone. The overrides are `root.variants`
  now, matching on the props. The codemods do not touch theme keys.
- v9 narrowed `ListItemIcon` from 56px to 36px, which moves the whole schema tree.
  `MuiListItemIcon` pins 56.

**The browsers MUI supports are now Chrome 117, Edge 121, Firefox 121 and Safari 17**, and
that is this application's floor too (MUI 7's was Chrome 109, Firefox 115 and Safari 15.4).
Nothing checks it and nothing refuses an older browser. Vite's own target is lower
(Safari 16, Chrome 107), so do not read the floor off the build.

`@mui/material` and `@mui/icons-material` move together: the icons peer on the same version.

## Backend: offline by default, or run it locally

With no backend, the UI loads with an empty schema tree and a toast reading
"Cannot reach the database at http://localhost:3001/. The server may be down, or the URL in
config.json may be wrong." That is the expected **offline** state, not a regression.
(Before batch 3 that toast said "Foreign keys function does not exist in database", which
was wrong in three different ways at once.)

For real data, use the **`backend-dev`** skill — PostgreSQL + PostgREST + the pagila
sample database, in Docker:

```bash
.claude/scripts/backend.sh up      # -> PostgREST on http://127.0.0.1:3001
.claude/scripts/backend.sh creds   # URLs + login credentials
```

Postgres is published on **5434**, not 5432, because this machine's d1g1t stacks bind
5432. PostgREST must stay on 3001 — `src/data/config.json` hardcodes it.

**There is one backend per machine, shared by every worktree.** `up` is safe from any of
them, because it passes `--no-recreate`. The compose file bind-mounts `sql/` and `scripts/`, whose paths are
different in every checkout, so without that flag an `up` from a second worktree recreates
the database container under whoever is using it. The price is that `up` does not apply an
edit to `docker-compose.yml`; `restart` does. `down`, `restart` and `reset` act on
everybody's stack, so do not run them while other work is in progress.

**The database is set up by `scripts/` itself**, the files a user runs, not by a copy of them.
`.claude/backend/sql/` adds the sample data, two logins and public reading. An edit to either
directory needs a `reset` to take effect.

The stack runs **PostgREST v16.3 against PostgreSQL 18**, pinned in
`.claude/backend/docker-compose.yml`. Batch 4a raised it from v12.2.3 and re-verified the
whole contract.

**The "Error committing CHANGE LOG!" snackbar is gone.** Batches 4a–10 all reported it as a
known non-regression: the row write landed, but the audit `POST /change_log` that
`DataTable.postReqToChangeLog` fires from inside the PATCH's `.then()` 404'd, because
`sql/` never applied `scripts/CREATE TABLE change_log.sql`. Batch 11 applied it,
and with it the numbers every earlier batch pinned
moved: `primary_keys()` **70 → 71**, and the OpenAPI `definitions` **23 → 24 for an
authenticated edit user but still 23 anonymously** — the shipped script grants the table to
`edituser` alone, so `anon` and `readuser` never see it. `src/api/schemas.test.ts`'s
`toHaveLength(23)` was never affected either way: it reads the PostgREST **7.0.1** document
captured on `origin/v2` in 2021, not this stack. Details in the `backend-dev` skill.

## Code splitting, and the budget that keeps it

Batch 11 split the bundle and put a budget in the build so it cannot silently grow back.

- **Two `lazy()` boundaries, both in `RightPane.tsx`**: `./DataTable` (the grid, 551 kB of
  chunk) and `./QueryBuilderPane` (the builder, 130 kB plus a 23 kB stylesheet). They are
  where the weight is. A route-level split would buy nothing -- every address in
  `router.tsx` resolves to the same three-pane shell and this pane is inside all of them.
- **`ChunkPlaceholder.tsx` is the `<Suspense>` fallback.** It reserves the height its call
  site passes so the card does not collapse and jump, and it is a `role="status"`
  `aria-live` region so the swap is not silent to a screen reader.
- **The numbers.** Initial load (what `dist/index.html` references) is **850.67 kB raw /
  270.81 kB gzipped**; total shipped is 1,572.71 kB / 488.52 kB. MUI 9 added 7.04 and
  8.01 kB gzipped to the two, compiling the last four components (batch 16) 1.81 and 3.02,
  the download and filter fixes (batch 21) 0.52 and 1.39, the row address (batch 23) 0.85 and
  2.63, and reading typed values (2.0.1) 0.18 and 1.19. Batch 10 shipped 1,574.76 kB /
  483.92 kB in a single chunk, all of it blocking first paint.
- **The budget is a Vite plugin**, `BUNDLE_BUDGET` in `vite.config.ts`, enforced in
  `closeBundle`. It measures the *initial load* the way a browser experiences it, not the
  size of `dist/` -- counting a lazily-imported chunk would make a split look like a
  regression -- plus a second total-shipped budget that catches weight added and then hidden
  behind a `lazy()`. It writes `dist/bundle-report.json` and fails the build with the
  offending number. Raising it is a decision; write down what bought the bytes.
- **`lodash` is gone.** Two call sites imported `debounce` and lodash is CommonJS, so Rollup
  pulled in the whole library: 71.98 kB raw / 26.53 kB gzipped for twenty lines.
  `src/utils/debounce.ts` is those twenty lines and says in its header which lodash
  semantics it deliberately does not reproduce.
- **The largest thing left in the entry chunk after React and MUI is `zod`**, at 98 kB raw /
  28 kB gzipped. `zod/mini` would cut it and means rewriting every schema in the repository.
  Measured, named, not attempted.

## End-to-end tests: Playwright, against the real stack

```bash
.claude/scripts/backend.sh up     # PostgreSQL + PostgREST + pagila
.claude/scripts/e2e-gate.sh       # build, then the suite: one run at a time, no retries
pnpm test:e2e                     # = pnpm build && playwright test, without the lock
pnpm test:e2e:ui                  # the interactive runner
```

56 tests in `e2e/`, a suite batch 11 added and wired into CI as a second job (the four gates
run without a database; this one needs one).

- **`e2e-gate.sh` is the run to trust.** Every checkout writes to the same database, and
  `edit.spec.ts` inserts and deletes the same row in it, so two runs at once break each other
  whatever ports they use. The script takes a machine-wide lock, waits up to 15 minutes for
  it, and exits 75 if it never comes free. It also switches off the retry CI mode adds, so
  an intermittent failure shows. Arguments go to Playwright: add `--repeat-each=5` for a
  change to effects, lifecycles or request ordering, because batch 11's race between two row
  requests appeared about one run in six.
- **A run never uses a server it did not start.** If the port is taken it fails at once with
  "already used". Until batch 13 it quietly tested whatever was there, which could be another
  worktree's build. Stop the other server, or set `POSTGUI_PORT`.
- **Against the production build, not the dev server.** `webServer` runs `pnpm preview` over
  `dist/`, which is the only way to exercise the `lazy()` chunks as Rollup emitted them.
  `pnpm test:e2e` builds first.
- **`e2e/globalSetup.ts` checks the preconditions it cannot create** -- PostgREST answering,
  `change_log` existing, and the first ten `actor` rows being 1 to 10 -- and fails with the
  command to run rather than letting a missing backend surface as a selector timeout inside
  the first spec. The third exists because the application asks for a preview with no
  `order`: PostgreSQL answers in storage order, any `UPDATE` moves the row, and
  `export.spec.ts` compares those ten rows byte for byte. So **do not edit pagila's own
  `actor` rows on the shared database**, even to put the value back; insert a row of your own
  and delete it.
- **Serial, one worker.** `e2e/edit.spec.ts` writes to the shared database.
- **`e2e/shipped-setup.spec.ts` is the only test of the README's setup.** Every other spec uses
  the development stack, whose PostgREST is configured by its compose file. This one starts its
  own PostgreSQL and PostgREST, and reads the order of the scripts, the SQL and `db.conf` out of
  README.md. So a changed heading or placeholder there fails it, and `e2e/shippedSetup.ts` has
  to follow. A placeholder in `scripts/` is replaced in `.claude/backend/sql/20-scripts.sh` too.
- **`e2e/editing.spec.ts` starts the same setup for itself**, so it may change rows for good.
  Put a test there when it needs a kind of column pagila has not got, or two databases.
- **`e2e/helpers.ts` navigates rather than clicks**, because batch 9 gave every view an
  address. The builder is driven by hand only where it is what is under test: in
  `query.spec.ts`, `a11y.spec.ts` and the first test of `filters.spec.ts`.
- **`e2e/export.spec.ts` instruments `URL.createObjectURL` and replaces
  `HTMLAnchorElement.prototype.click`**, because a page-initiated download is inert in the
  sandbox and waiting for a `download` event hangs. It is batch 8's recipe as a test.
- **The suite is in `tsconfig.json`'s `include`**, so `pnpm typecheck` checks it and
  `pnpm lint` holds it to the same `strictTypeChecked` rules as the application. The login
  helper parses PostgREST's response with the application's own `loginResponseSchema`, which
  doubles as a check that batch 3's schema still matches the live server.
- **Playwright's own bundled Chromium.** Never `channel: "chrome"` -- see the browser note
  at the bottom of this file. Each Playwright release wants its own build of it, so a bump
  needs `pnpm exec playwright install chromium` or every test fails at launch.

## CI

`.github/workflows/ci.yml` runs typecheck, lint, test and build on Node 24 and 26, and the
end-to-end suite on Node 24.

**It first ran on GitHub for pull request 65, in December 2026.** The four gates passed and the
end-to-end job failed. The OpenAPI document takes 0.4 to 0.6 seconds there against 0.2 on the
development machine, and the tests pressed controls before it had arrived. That was a fault in
the application; see `ready` under "Routing". When you change the workflow, run `actionlint`
on it.

## Accessibility

Audited in batch 11 with `@axe-core/playwright`; `e2e/a11y.spec.ts` scans six states and
asserts **zero violations, with no suppression list**. Five things there are load-bearing:

- **`LeftPane` renders `<nav>` and `RightPane` renders `<main>`.** Both are block-level, so
  the float layout is unchanged; without them 38 nodes sat outside any landmark.
- **`DbSchema`'s element ids are namespaced** (`schema-table-<name>`,
  `schema-column-<table>-<name>`). They used to be the bare table and column names, which
  gave the document 36 duplicate ids -- and pagila's `customer.email` collided with
  `LoginDialog`'s `id="email"`, so **the login form's fields had no accessible name at all**.
  Do not put a raw database identifier in the `id` attribute.
- **A `List`'s children must be real `<li>`s with no role.** `ListItemButton component="li"`
  is *not* the fix -- an `<li role="button">` is not a list item, and axe flags both `list`
  and `aria-allowed-role`. Wrap in `<ListItem disablePadding>`. Same for `Divider`: wrap it
  in a bare `<li>`.
- **`Circles` is a `role="dialog"` when open and `aria-hidden` when closed**, and Escape
  dismisses it. **Opening it does not move focus**, and never has, whatever this file said
  until batch 16: the class called `focus()` on a node that had no `tabIndex` yet. Closing
  gives focus back to where it was. It is deliberately not `aria-modal` and not
  focus-trapped; the reasoning is in `Circles.tsx`.
- **An `aria-label` replaces a button's text; it does not add to it.** Label icon-only
  buttons and nothing else. `DbPicker` and the column picker in `Downloads` both had one, so
  the selected database and the chosen column were visible and never announced.
- **Contrast:** `secondary.main` (`pink.A400`) is 4.18:1 on white, so text buttons and
  outlined chips use `secondary.dark` through `theme.components`. Do not "fix" this by
  changing `secondary.main` -- see the MUI section above for what that breaks.

Not covered, and worth knowing: no screen-reader testing, and the data grid's own keyboard
model is unaudited beyond axe finding nothing in it. The scan also misses four known faults in
states it does not open: the field for editing a grid cell has no label (critical), the Help
dialog has no name, the Downloads list has a button directly inside a `<ul>`, and an open menu
sits outside every landmark.

## Deployment

ADR 0002. The artifact is a Docker image -- `dist/` behind nginx, running unprivileged on
8080.

```bash
docker build -t postgui .
docker run --rm -p 8080:8080 -e POSTGUI_CONFIG="$(cat my-config.json)" postgui
```

**The configuration is decided at `docker run`, not at `docker build`.** `src/data/config.json`
is a build-time import, so `index.html` loads `/postgui-config.js` -- a *classic* script, which
runs before the deferred module script -- and `configModel.ts`'s `resolveConfig` prefers
`window.__POSTGUI_CONFIG__` when it is set and valid. `public/postgui-config.js` in the
repository sets nothing, so `pnpm build` and every test behave exactly as before;
`docker/entrypoint.sh` rewrites it at container start from `POSTGUI_CONFIG` or a mounted
`/config.json`. An override that does not match the schema is reported and **falls back to
the bundled configuration** rather than to nothing.

Three things in `docker/nginx.conf` are easy to break:

- **`try_files $uri /index.html`** is the SPA fallback every address in `router.tsx` needs.
  It is the one line carried verbatim from `scripts/Sample NGINX Config File.txt`.
- **`add_header` is inherited from the enclosing block only when the current block declares
  none.** The security headers live in `docker/security-headers.conf` and are `include`d in
  every `location` that sets any header of its own, because the first version put them in
  `server` and every HTML response silently carried none.
- **How long `/assets/` may be cached depends on the status** (`$asset_cache_control`), because
  `always` puts a header on a 404 too. A browser that asked for a file in the middle of a
  deploy was told to remember for a year that it does not exist.

The image terminates no TLS and proxies no PostgREST; both are deliberate and both are
argued in the ADR.

## Shell gotchas on this machine

`cat` and `ls` are aliased to `bat`/`eza`, which page and will hang a non-interactive
command. Use `/bin/cat`, `/bin/ls`, or `sed -n`. `/usr/bin/timeout` does not exist.

## Browser testing

Use the **`browser-test`** skill for any change that affects rendered UI. It drives headless
Chrome over the project-scoped `chrome-headless` MCP server and captures before/after
screenshots.

Never launch `/Applications/Google Chrome.app` headlessly on this machine — a managed
sign-in policy makes it hang forever. `chrome-mcp.sh` resolves a policy-free
`chrome-headless-shell` instead.
