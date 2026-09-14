---
batch: 10
name: Close the type system, React 19
phase: D — Finish
status: complete
commits: 9d4af15, 87eb9d0, f7e4ca2, 3dfb150, 7f3e85f, 3165bed, fdf8c5a, e4c26d7, c5848d9, ee75b69, b4373f6, cb6723d
---

## Purpose

Batch 2 deliberately left the remaining JavaScript linted as warnings so that the
toolchain swap stayed reviewable. This batch collects that debt and turns the bans into
enforcement, which is the point at which "ban `any`" and "ban `as`" become facts about the
repository rather than intentions.

React 19 and the React Compiler land here because this is the first point at which no
legacy lifecycle remains anywhere in the tree — the application's own were converted in
batch 4, and `react-table`'s left with it in batch 6.

The debt was measured, not estimated. `--max-warnings` has been a ratchet since batch 2,
and the number it holds is the whole inventory of what type-aware linting finds in code
this programme has not rewritten yet:

| after batch | warnings | what came off |
| --- | --- | --- |
| 2 | 2072 | — (the baseline: CRA → Vite, rules on at `warn`) |
| 3 | 1491 | `library.ts`, `LeftPane.tsx` |
| 4 | 1474 | |
| 5 | 1473 | |
| 6 | 1108 | `DataTable.js` (365) |
| 7 | 874 | `RightPane.js` (229), `src/vendor/jquery.js` (2) |
| 8 | 586 | `Downloads.js` (235), `src/components/WebWorker.js` (53) |
| 9 | 434 | `HistoryPane.tsx` (117), `App.tsx`'s class (35) |
| **10** | **0** | everything else |

## Work summary

### 1. The last eleven `.js` files

Eleven files, 2,164 lines, 400 of the 434 warnings.

| file | warnings | became |
| --- | --- | --- |
| `src/components/NewRow.js` | 125 | `NewRow.tsx`, a function component |
| `src/components/EditCard.js` | 112 | `EditCard.tsx`, a function component |
| `src/components/FeatureDiscoveryPrompt/Circles.js` | 41 | `Circles.tsx`, still a class |
| `src/components/FeatureDiscoveryPrompt/FeatureDiscoveryPrompt.js` | 41 | `.tsx`, still a class |
| `src/components/RightPaneChips.js` | 31 | `RightPaneChips.tsx`, a function component |
| `src/components/Navigation.js` | 26 | `Navigation.tsx`, a function component |
| `src/testUtils/postgrest.js` | 6 | `postgrest.ts` |
| `src/components/Help.js` | 3 | `Help.tsx`, a function component |
| `src/components/FeatureDiscoveryPrompt/injectStyle.js` | 1 | `injectStyle.ts` |
| `src/App.test.js` | 0 | `App.test.tsx` |
| `src/setupTests.js` | 0 | `setupTests.ts` |

Five of the nine components became function components, and in every case for the same
reason batch 8 found in `Downloads.js`: **most of the file was a hand-written derivation
cache.** The pattern is always a `getDerivedStateFromProps` guarded by a `lastProps`
identity check, copying props into state so that a later `render` can read them back.

| | state fields | copies of props | never read again |
| --- | --- | --- | --- |
| `EditCard` | 13 | 9 | 4 |
| `NewRow` | 11 | 7 | 3 |
| `RightPaneChips` | 9 | 4 | 0 |

`Navigation`'s `getDerivedStateFromProps` was a different shape and the same conclusion: it
existed to move a three-state boolean (`null` = never shown, `true` = showing, `false` =
dismissed) from `null` to `true` exactly once. `publicDBStatus` comes out of `config.json`
and cannot change during a session, so what that encoded is one fact — has the user
dismissed the prompt — plus a condition that can simply be computed. Six
`this.method.bind(this)` calls in `render` became `useCallback`, and the `document.title`
write moved out of the render body into an effect, because writing to the document during
render is the thing the React Compiler's `purity` rule is about.

Two files stayed classes on purpose. `FeatureDiscoveryPrompt` owns a portal container, two
refs and an imperative `open()`/`close()` call into a child; `Circles` polls its anchor's
position on a 50 ms interval and listens on three window events. Neither is a derivation
cache, and a `useImperativeHandle` rewrite would buy nothing in a component nothing else
consumes. The React Compiler skips both, as it skips every class — see §5.

`propTypes` blocks were dropped rather than ported. React 19 removed propTypes checking
from the runtime, so those blocks documented a contract nothing enforced; the prop
interfaces enforce it now. `prop-types` came out of `package.json` with them.

The code did not shrink much, and saying otherwise would be dishonest. Counting
non-comment, non-blank lines across all fourteen files this batch touched:

```
NewRow                   307 ->   312   (+5)
EditCard                 408 ->   347   (-61)
Navigation               263 ->   263   (+0)
RightPaneChips           163 ->   134   (-29)
Help                      64 ->    72   (+8)
Circles                  203 ->   223   (+20)
FeatureDiscoveryPrompt    89 ->    93   (+4)
injectStyle               12 ->    15   (+3)
App.test                  31 ->    31   (+0)
setupTests                 5 ->     5   (+0)
postgrest                118 ->   122   (+4)
DbPicker                  81 ->    64   (-17)
LoginDialog               96 ->    89   (-7)
SubmitButton              67 ->    54   (-13)
TOTAL                   1907 ->  1824   (-83)
```

The derivation caches that came out are roughly balanced by the prop interfaces and type
annotations that went in. What changed is not the size; it is that every one of those
1,824 lines is now checked.

### 2. The three pre-2026 TypeScript files

`legacyTypeScriptFiles` held `DbPicker.tsx`, `LoginDialog.tsx` and `SubmitButton.tsx` — 34
warnings between them. All three are function components now and the list is deleted.

- **`DbPicker.tsx`** had `changeDbIndex: Function` and two `event: any` parameters, so
  every call *through* this component was untyped at its call site. `LeftPane` has declared
  `changeDbIndex: (index: number) => void` since batch 3; the two ends now agree.
- **`LoginDialog.tsx`** had `setUserEmailPassword: Function`, `React.ReactEventHandler<{}>`,
  two `e: any`, and — the interesting one — `[x: number]: any` on its state interface. That
  index signature existed for exactly one reason: the change handler was
  `this.setState({ [e.target.id]: e.target.value })`, keyed on a DOM id. An index signature
  that accepts anything is what you write when the shape of your state is decided at
  runtime by a string read out of the DOM. Two `useState` calls say the same thing and can
  be checked.
- **`SubmitButton.tsx`** had `const styleSheet: any`, which made four style objects handed
  straight to `style` props unchecked, and `getRules: React.EventHandler<any>` for a
  callback that takes no event. Deleting the annotation is the whole fix; `as const`
  narrows the literals, as every other `styleSheet` in this tree does.

### 3. Enforcement

`eslint.config.js` loses 58 lines (255 → 197) and gains a paragraph.

| | before | after |
| --- | --- | --- |
| `lint` script | `eslint . --max-warnings 434` | `eslint . --max-warnings 0` |
| `.js` grace block | `**/*.{js,jsx,cjs,mjs}`, every rule re-declared at `warn` | deleted |
| `legacyTypeScriptFiles` | 3 files × 18 rules at `warn` | deleted |
| helper functions | `severityOf`, `everythingAsWarnings` | deleted (they built the block above) |
| file glob | two blocks | one: `**/*.{ts,tsx,js}` |
| `no-explicit-any` | `warn` in 14 files | **error**, everywhere |
| `consistent-type-assertions` (`assertionStyle: "never"`) | `warn` in 3 files | **error**, everywhere |
| `eslint-plugin-react-hooks` | `rules-of-hooks`, `exhaustive-deps` | full v7 `recommended` |

There are **no `eslint-disable` comments for `no-explicit-any` or the `as` ban**, and no
`as` assertions left to grep — the two bans ADR 0001 was written around are now simply
true of the repository.

`tsconfig.json` drops `allowJs` and `checkJs`, and with them `eslint.config.js` from
`include` — it is the only `.js` file left and it is no longer compilable by that program.
Rather than let it become the one unlinted file in the repository, typescript-eslint reaches
it through `parserOptions.projectService.allowDefaultProject: ["eslint.config.js"]`, so it
is held to the same standard as everything it configures. It passes.

`vite.config.ts` loses the `postgui:jsx-in-js` plugin and the `optimizeDeps` `.js → jsx`
loader override that batch 2 needed for seven `.js` files containing JSX. Nothing in `src/`
is JavaScript any more, so esbuild's extension-based loader choice is correct again.

### 4. React 19

**MUI did not need upgrading, and the brief's contingency was not triggered.** The check
was the installed packages' own `peerDependencies`, not the changelog:

```
@mui/material         7.3.11   react: ^17.0.0 || ^18.0.0 || ^19.0.0
@mui/icons-material   7.3.11   react: ^17.0.0 || ^18.0.0 || ^19.0.0
@mui/x-data-grid      9.13.0   react: ^17.0.0 || ^18.0.0 || ^19.0.0
@tanstack/react-query 5.102.8  react: ^18 || ^19
@tanstack/react-router 1.170.35 react: >=18.0.0 || >=19.0.0
react-querybuilder    8.23.1   react: >=18
@react-querybuilder/material 8.23.1  react: >=18
@testing-library/react 16.3.3  react: ^18.0.0 || ^19.0.0
```

Every direct dependency already accepted React 19. The deferred v7 → v9 MUI interlude stays
deferred; batches 5–9 stayed on 7.3.11 deliberately and so does this one.

`react` and `react-dom` went 18.3.1 → **19.3.0**, `@types/react`/`@types/react-dom` 18 → 19,
and **no source file changed**. That is the point rather than luck: ADR 0001 put React 19
at the first batch where nothing in the tree used an API React 19 removes, and the removals
had already been paid for.

| gone in React 19 | where it was | paid off in |
| --- | --- | --- |
| `ReactDOM.render`, `unmountComponentAtNode` | `App.tsx` module scope; `FeatureDiscoveryPrompt`'s second renderer | batch 4 |
| `findDOMNode` | `Circles` measuring its anchor | batch 4 |
| string refs | sixteen in `RightPane.js` | batch 7 |
| `propTypes` / `defaultProps` on function components | `NewRow`, `FeatureDiscoveryPrompt`, `Circles` | batch 10, §1 |

**One thing the batch brief said about this is not true, and it is worth correcting
because a later batch could act on it.** The brief stated that "React 19 removes the
legacy lifecycles entirely, so if anything was still using one it will now be an error
rather than a warning". It does not. `componentWillReceiveProps`, `componentWillMount` and
`componentWillUpdate` still work in React 19 exactly as they did in 18: supported,
deprecated, and reported through the same `console.warn`. Probed directly against the
installed React, with a throwaway class and this repository's own capture:

```
class Legacy extends Component { componentWillReceiveProps(next) { ... } }
render(<Legacy n={1} />); rerender(<Legacy n={2} />);

offendingComponents()  ->  ["Legacy"]
```

So `src/App.test.tsx` still works the way it always has — it is still a warning capture,
not an error, and it would still catch a reintroduced lifecycle by name. Nothing needed
changing; the reason for saying so is that "React will error on it now" would be a reason
to *delete* that test, and it would be the wrong reason.

`componentWillReceiveProps` was gone from this tree anyway — eight application components
in batch 4, `ReactTable` and `ReactTablePagination` with `react-table@6` in batch 6 — but
it was gone because batch 4 and batch 6 removed it, not because React 19 forced the issue.

Two smaller React 19 rules did bite, and both were fixed in the conversion rather than
after it:

- **A ref callback's return value is now its cleanup function.** `Circles` had
  `ref={(node) => (this.node = node)}`, which returns the node. It has a block body now.
- **`theme.components`' `defaultProps` in `App.tsx` is MUI's mechanism**, not React's
  `Component.defaultProps`, and survives untouched. Worth writing down because the names
  are identical and the grep is alarming.

### 5. The React Compiler

`babel-plugin-react-compiler` 1.0.0, through `@vitejs/plugin-react`'s `babel` option with
`target: "19"`. Naming a Babel plugin is also what turns Babel back *on* for `src/` — the
plugin skips Babel entirely when it has nothing to run — so this is the first build in the
programme that runs Babel over application source. Build time went from ~1.9 s to ~2.6 s.

**A silently inactive compiler is the likeliest failure mode here**, so it is verified two
ways rather than assumed. `vite.config.ts` carries an env-gated `logger`:

```bash
REACT_COMPILER_LOG=/tmp/compiler.log pnpm build
```

which writes one record per function. See §"Testing proof" for the run. And the dev server
shows the compiled output end to end:

```
$ curl -s http://127.0.0.1:8771/src/components/RightPaneChips.tsx | head -20
import __vite__cjsImport1_react_compilerRuntime from "/node_modules/.vite/deps/react_compiler-runtime.js?v=ff22c070";
const _c = __vite__cjsImport1_react_compilerRuntime["c"];
...
export default function RightPaneChips(props) {
  _s();
  const $ = _c(30);
  if ($[0] !== "9c908aedf82a915662c75ae47ea6d1ef62cd3357b652ffbf88abf62f05cd3b36") {
    for (let $i = 0; $i < 30; $i += 1) {
      $[$i] = /* @__PURE__ */ Symbol.for("react.memo_cache_sentinel");
    }
```

#### What it found

Twenty functions compile; one component does not. **Neither bail-out was noise, and only
one of them was the application's fault.**

**`Screen.tsx` broke a rule of React, and the compiler found it.** Batch 9 wrote the
lazily-initialised ref that React's own `useRef` documentation offers as a workaround:

```ts
const authRef = useRef<Nullable<Auth>>(null);
authRef.current ??= new Auth(activeDb);
```

The compiler's first complaint was cosmetic — *(BuildHIR::lowerExpression) Handle `??=`
operators in AssignmentExpression*, category `Todo`, its own unimplemented syntax. Spelling
the `??=` out as an `if` uncovered the real one underneath:

```
src/components/Screen.tsx | fn@98 | Refs | Cannot access refs during render
  React refs are values that are not needed for rendering. Refs should only be accessed
  outside of render, such as in event handlers or effects.
```

That is correct, and it matters: reading `.current` in a render body is exactly the pattern
that makes a component fail to re-render when the thing it read changes. It is
`useState<Auth>(() => new Auth(activeDb))` now — the other half of the same page of React's
docs, with none of the staleness the rule is about. `Auth`'s constructor assigns one field
and does nothing else, so StrictMode's double-invoked initialiser costs one discarded
object and no behaviour. Fixing it took `Screen` from uncompiled to a 117-slot memo cache,
which is the largest component in the application.

**`Downloads.tsx` is not compiled at all, and that is the compiler's limitation, not the
code's.** Two of its handlers use `try/catch/finally`:

```
src/components/Downloads.tsx | fn@141 | Todo
  (BuildHIR::lowerStatement) Handle TryStatement with a finalizer ('finally') clause
  | at line 300
src/components/Downloads.tsx | fn@141 | Todo   ... | at line 327
```

Category `Todo` again — unimplemented syntax, not a rules-of-React violation. Both
`finally` blocks do one thing, `setBusy(false)`, which is precisely what `finally` is for:
clear the busy flag whichever way this ended. Rewriting it as a flag-and-rethrow dance to
win memoisation back in a component batch 8 already hand-memoised would make the code worse
to read for very little. **Left alone, deliberately, and reported here rather than
silently accepted.**

Class components log nothing at all — the compiler does not look at them. That is
`DataTable`, the class half of `DbSchema`, `FeatureDiscoveryPrompt` and `Circles`.

#### The compiler's lint rules

`eslint-plugin-react-hooks` moves from two hand-picked rules to the full v7 `recommended`
preset, which folds in `immutability`, `purity`, `refs`, `globals`, `static-components`,
`preserve-manual-memoization`, `set-state-in-render`, `error-boundaries` and eight more.

**The comment that deferred them was wrong, and by two orders of magnitude.** It said they
"fire in the hundreds on 2019 class components that are not going to be rewritten by a
React version bump". They do not look at class components at all. Switched on against this
tree they produce **eight** findings, all of one rule:

| file | count | rule |
| --- | --- | --- |
| `src/components/RightPane.tsx` | 3 | `react-hooks/set-state-in-effect` |
| `src/components/Screen.tsx` | 2 | |
| `src/components/NewRow.tsx` | 1 | |
| `src/components/HistoryPane.tsx` | 1 | |
| `src/components/Downloads.tsx` | 1 | |

**`set-state-in-effect` is off. It is the only rule in this repository switched off rather
than obeyed, and this is the batch's one named exception.** Every one of the eight sites is
"a prop changed, so reset the state derived from it", and the rule is right that an effect
is not the best expression of that — React's answers are a `key` or deriving during render.
But `RightPane`'s three and `Screen`'s two are the load-bearing architecture of batches 7
and 9, pinned by `RightPane.test.tsx`'s re-render guard and `router.test.tsx`; re-expressing
them is a design change, not a lint fix, and it is not what a batch that also moved React
two majors should be doing on the way past. Batch 11 owns it.

It is named once in `eslint.config.js`, with all eight sites listed, rather than disabled
eight times at the call sites — so that it reads as one piece of outstanding work rather
than eight unrelated local decisions.

### 6. Defects found

Every one of these needed the row-editing feature switched on, which needs a login *and* a
table with a primary key. Batch 4 noted that `EditCard` and `NewRow` only mount in that
state, which is exactly why their defects survived since 2019.

| # | file | defect |
| --- | --- | --- |
| 1 | `EditCard` | **The card announced unsubmitted changes on every fresh mount.** The constructor wrote `changesMade: props.changesMade \| {}` — a *bitwise* OR, so the value is the number `0`. `getDerivedStateFromProps` returns `null` on the first render (`props === state.lastProps`), and the render's test is `JSON.stringify(this.state.changesMade) !== "{}"`. `JSON.stringify(0)` is `"0"`. Measured, §"Testing proof". |
| 2 | `EditCard` | **The primary keys were one render stale.** `getDerivedStateFromProps` matched `props.dbPkInfo` against `state.table` — the table as it was *before* the update. Batch 4 preserved that deliberately, and it was still wrong: on the render that switched tables, `primaryKeysAvailable` described the table you had just left. |
| 3 | `EditCard` | `handleSubmitClick` called **`console.clear()`** before every submit, taking the errors from the write it was about to retry with it. |
| 4 | `EditCard` | The rejection tooltip read **`[object Object]`**: `title={error ? errorResp : ""}` put PostgREST's error object in a DOM `title` attribute. |
| 5 | `EditCard` | A **`<span>` sat between `<List>` and its `<ListItem>`s**, so the list rendered `<ul><span><li>`. A keyed fragment gives the pair one key without inventing an element the `<ul>` content model does not allow. |
| 6 | `EditCard` | List keys were `String(i) + String(ii)`, which collides at ten changed columns. |
| 7 | `EditCard` | A `<Snackbar>` whose `open` was never set and whose `onClose` named a method the class did not define. Deleted. |
| 8 | `NewRow` | **A configured `defaultValue` won over the typed value.** `value={column.defaultValue \|\| inputVals[...] \|\| ""}`, while `handleInput` went on recording keystrokes and POSTing them — so the field showed one value and sent another. No database in `config.json` configures a `defaultValue`, which is why nobody has hit it. |
| 9 | `NewRow` | **The error panel read `failure.body` off variants that have none.** The test was `kind !== "unreachable" && kind !== "malformed"`, which includes `aborted` — a variant with no `body` field at all — and a server answering with an empty body reached the same place. Both produced a pink panel with three blank lines instead of a reason. |
| 10 | `NewRow` | `document.getElementById("errorPaper").scrollIntoView()` with no null check, from inside a `setState` callback. |
| 11 | `NewRow` | `getDerivedStateFromProps` cleared `inputVals` on **every parent render**, not when the dialog opened, so a re-render of `DataTable` wiped a half-filled form. |
| 12 | `RightPaneChips` | **"Displaying 25 of 0 rows"** whenever `totalRows` was `null`, because the test was `totalRows >= 0` and `null >= 0` is `true` in JavaScript. (The `NaN` case — a query that did not ask for an exact count — already read `false` and is unchanged.) |
| 13 | `Navigation` | The debounced search callback was never cancelled, so a keystroke within 350 ms of unmount called `setState` on a dead component. |
| 14 | `Circles` | `handleClick` called `Node.contains(event.target)` without checking the target is a node. |
| 15 | `Circles` | Three state fields were left undefined until the first `componentDidMount`, so the first render measured a caption box of `NaN` width; and `drawTextLeftOfCenter` was computed into state for a `marginLeft` that has been commented out since 2019. |
| 16 | `DbPicker` | `state.databases` was filled in by `componentDidMount` calling `lib.getDatabases()` — a synchronous read of `config.json` — so the first render always showed a blank name under "Database". |
| 17 | `DataTable` | `postReqToChangeLog` declared `newValue: JsonInput` (scalars only) and `NewRow.js` handed it a whole inserted row. It was untyped, so nothing looked. Widened to `JsonValue \| undefined`, which is what the one consumer — `asText(newValue)` into the change log — actually accepts. |

One 2019 oddity is **preserved rather than repaired**, because repairing it would move
pixels: the "Remove All" button's style is `styleSheet.button && styleSheet.floatRight`,
which evaluates to `floatRight` alone, so that button has never had the 4 px bottom margin
the other two do. It is `styleSheet.removeAllButton` now — the same value, named.

## Testing proof

### The four gates, from a clean state

`node_modules/.vite`, `dist/` and the tsc build info were removed first.

```
$ pnpm typecheck
> tsc --noEmit
(no output)

$ pnpm lint
> eslint . --max-warnings 0
(no output)          exit 0

$ pnpm test
> vitest run
 Test Files  19 passed (19)
      Tests  249 passed (249)
   Duration  4.13s

$ pnpm build
✓ 1766 modules transformed.
dist/index.html                                     0.44 kB │ gzip:   0.29 kB
dist/assets/index-CKaVEUDG.css                     23.77 kB │ gzip:   2.52 kB
dist/assets/index-Dvu8GGBR.js                   1,550.99 kB │ gzip: 481.40 kB
✓ built in 2.59s
```

**`pnpm lint` reports zero warnings and zero errors**, which is this batch's signature. The
one thing that is switched off rather than obeyed is `react-hooks/set-state-in-effect`,
named and justified in §5 and in `eslint.config.js` — that is the single exception, and
there are no others.

The 249 tests are unchanged in count and content. `src/App.test.tsx` is `src/App.test.js`
renamed — `diff` finds one line between them, a trailing comma the formatter dropped. It
still renders `<App/>`, still asserts
`expect(offendingComponents()).toEqual([])`, and still feeds React's own message shape to
the capture afterwards as a canary. Nothing about it was weakened, and it still means what
it meant: React 19 did **not** remove the legacy lifecycles, so that assertion is still the
only thing watching for one. See §4.

### The React Compiler, measured

```
$ REACT_COMPILER_LOG=/tmp/compiler.log pnpm build
$ cut -f1 /tmp/compiler.log | sort | uniq -c
   2 CompileError
  20 CompileSuccess
```

Memo-cache slots allocated per module, read back off the dev server
(`curl -s http://127.0.0.1:8771/<path> | grep -o '_c([0-9]*)'`):

```
src/components/RightPane.tsx                    135
src/components/Screen.tsx                       117
src/components/NewRow.tsx                        74
src/components/Navigation.tsx                    68
src/components/EditCard.tsx                    6 + 56
src/api/hooks.ts                          14 + 14 + 14
src/router.tsx                                   33
src/components/RightPaneChips.tsx                30
src/components/DbPicker.tsx                      30
src/components/LoginDialog.tsx                   24
src/components/Help.tsx                       4 + 13
src/components/DbSchema.tsx                      13
src/components/SubmitButton.tsx                  13
src/components/LeftPane.tsx                      12
src/components/App.tsx                            3
                                          ---------
                            20 functions,  673 slots

src/components/Downloads.tsx                   none   (try/finally, below)
src/components/DataTable.tsx                   none   (class)
src/components/FeatureDiscoveryPrompt/*.tsx    none   (classes)
```

The two `CompileError` records are both `Downloads.tsx`, both `category: "Todo"`, both the
`finally` clause. There are **no rules-of-React violations left in the tree** — the one
there was, `Screen.tsx`'s ref-during-render, is fixed.

### Bundle, measured separately for each change

Every figure is a clean `pnpm build` with `node_modules/.vite` and `dist/` removed, on the
same tree except for the one change being measured. The React Compiler measurement is
against a build of the *current* tree with the plugin removed from `vite.config.ts`, so the
Screen.tsx change does not contaminate it.

| | raw | gzipped |
| --- | --- | --- |
| batch 9 (`1c47c21`) | 1,456.79 kB | 449.52 kB |
| + TypeScript conversion, lint enforcement, `prop-types` removed | 1,449.20 kB | 448.41 kB |
| **+ React 19** | **1,530.17 kB** | **472.31 kB** |
| **+ React Compiler** | **1,550.99 kB** | **481.40 kB** |
| net, batch 9 → batch 10 | **+94.20 kB** | **+31.88 kB** |

- **The conversion itself took 7.59 kB off** (1.11 kB gzipped) — the deleted `Snackbar`,
  the deleted `ResponsiveDialogContainer` wrapper, and three `propTypes` blocks.
  `prop-types` was already being tree-shaken, so removing the dependency changed nothing;
  the build hash was identical before and after.
- **React 19 cost 80.97 kB raw / 23.90 kB gzipped.** That is React's own runtime growing,
  not this application: nothing else differed between those two builds. It is the largest
  single-change bundle regression this programme has reported.
- **The React Compiler cost 20.86 kB raw / 9.12 kB gzipped** — the memo-cache prologues in
  twenty functions, 673 slots in total.

Both regressions are real and both are paid for elsewhere: React 19 removes the legacy
renderer paths this application can never use again, and the compiler replaces hand
memoisation that nothing was checking. Neither is a reason to revert; both are a reason
batch 11's code splitting has a deadline. **The single chunk is now 1,550.99 kB, of which
483 kB is the data grid and 130 kB the query builder.**

### Before and after, in the browser

Captured with the `browser-test` skill against the local PostgREST + pagila stack, at
1440×900. "Before" is a git worktree at `1c47c21` with its own `pnpm install`, served on
the same port; the two servers were swapped rather than run side by side, because
`vite.config.ts` sets `strictPort`.

**Four of the six captures are byte-identical PNGs**, which for a conversion batch is the
result you want:

```
$ shasum before-landing.png after-landing.png
32cda9afd233f6bb4c1fce758f53a7ce4f524793  before-landing.png
32cda9afd233f6bb4c1fce758f53a7ce4f524793  after-landing.png

$ shasum before-query.png after-query.png
e8fc0744dbc0076b77ae9012887f1b1f22501179  before-query.png
e8fc0744dbc0076b77ae9012887f1b1f22501179  after-query.png

$ shasum before-editcard.png after-editcard.png      # identical
$ shasum before-editing.png after-editing.png        # identical
```

<figure>
<img src="assets/10-landing.png">
<figcaption>The landing route on React 19 with the Compiler. Byte-identical to the same
route on the batch-9 tree: same schema tree, same ten-row preview, same chips.</figcaption>
</figure>

<figure>
<img src="assets/10-query.png">
<figcaption>A shared filtered query — <code>rating = 'PG-13' AND (length &gt; 150 OR
rental_rate &lt; 1)</code>, 119 of 119 rows. Byte-identical before and after, which also
means the rewritten <code>RightPaneChips</code> produces the same
label.</figcaption>
</figure>

<figure>
<img src="assets/10-editcard.png">
<figcaption><code>EditCard.tsx</code> immediately after login, on the <code>actor</code>
table. Byte-identical to <code>EditCard.js</code> in the same state — and with no amber
"unsubmitted changes" warning, which is defect 1 below.</figcaption>
</figure>

<figure>
<img src="assets/10-editing.png">
<figcaption>The same card with the edit feature switched on: the change list, the enabled
Submit / New Row / Remove All buttons, and the checkbox column in the grid above. Also
byte-identical.</figcaption>
</figure>

#### The one pixel that moves

`NewRow.js` had `<Typography type="subtitle1">` — a Material-UI *v0* spelling, the same
class of leftover as `variant="title"` in `Help.js` that batch 5 fixed. `type` has not been
a Typography prop since v1, so MUI forwarded it to the DOM as an invalid attribute on a
`<p>` and rendered the default `body1`. Correcting it to `variant` is the only visible
change in this batch: `subtitle1`'s line-height is 1.75 against `body1`'s 1.5, so "New Row"
and the four fields below it sit 4 px lower, and the dialog is 566 px tall rather than 562.

<figure>
<img src="assets/10-before-newrow-dialog.png">
<figcaption>Before: <code>NewRow.js</code>. The "New Row" label renders as
<code>body1</code> inside a <code>&lt;p type="subtitle1"&gt;</code>.</figcaption>
</figure>

<figure>
<img src="assets/10-after-newrow-dialog.png">
<figcaption>After: <code>NewRow.tsx</code>. Same fields, same required marker on
<code>actor_id</code>, same buttons; the label is <code>subtitle1</code> in an
<code>&lt;h6&gt;</code> and everything below it is 4 px lower.</figcaption>
</figure>

The login dialog was captured the same way and differs only in a 72×45 px box at the
bottom right — a hover highlight the pointer left on the LOGIN button in the "before"
capture. Nothing in the dialog itself moved.

#### Defect 1, measured rather than asserted

The amber "Unsubmitted changes are detected" warning is a sub-frame flash, so a screenshot
cannot catch it. A `MutationObserver` can. Armed on `document.documentElement`, then the
user logs in — which is when `DataTable` first receives `dbPkInfo`, computes a non-empty
`tablePrimaryKeys`, and mounts `EditCard` for the first time:

```
before (1c47c21)   sightings: 3   loggedIn: true
after  (e4c26d7)   sightings: 0   loggedIn: true
```

Three rather than one because StrictMode mounts, unmounts and remounts. The string is
committed to the DOM on the first render of the card every single time, and cleared by the
next render the parent causes.

### Console

Restarted the dev server, loaded `/db/0/table/actor`, logged in, enabled the edit feature,
opened the New Row dialog, cancelled, logged out, reopened the login dialog:

```
[debug] [vite] connecting...
[debug] [vite] connected.
[info]  Download the React DevTools for a better development experience: https://react.dev/link/react-devtools
```

**Zero errors, zero warnings.** The only change from the batch-9 baseline is React's own
DevTools line, whose URL moved from `reactjs.org` to `react.dev` with React 19.

### Known defects, unchanged on purpose

- **"Error committing CHANGE LOG!" still follows every successful row write.** `POST
  /change_log` 404s because the local backend never creates that table; the write itself
  lands. Creating it would move `primary_keys()` from 70 to 71 and `definitions` from 23 to
  24, breaking numbers pinned across batches 1–9 and in `schemas.test.ts`.
- **No code splitting.** The 1,550.99 kB chunk is batch 11's.

### Two numbers in the inherited notes were wrong

Both were checked rather than repeated, and both are now corrected at source.

- **`src/router.tsx`'s `declare module` block prevents twelve `no-unsafe-*` errors, not
  fifteen.** The comment on the block said fifteen and had never been re-measured after
  the file settled; the batch-10 brief said twelve. Deleting the five lines and running
  `eslint src/router.tsx` gives 12: eight `no-unsafe-assignment`, three
  `no-unsafe-member-access`, one `no-unsafe-argument`. All twelve are errors now rather
  than warnings, since the grace lists are gone. The block stays, obviously.
- **The React Compiler's lint rules do not "fire in the hundreds on 2019 class
  components".** That estimate in `eslint.config.js` deferred them from batch 4 to here.
  They do not look at class components at all; against this tree the whole preset produces
  eight findings, all of one rule. See §5.

## What batch 11 inherits

1. **Code splitting, with a deadline.** 1,550.99 kB in one chunk: 483 kB data grid, 130 kB
   query builder, and now ~100 kB more of React than batch 9 shipped. Both large leaves are
   lazy-loadable.
2. **`react-hooks/set-state-in-effect`, eight sites.** Three in `RightPane.tsx`, two in
   `Screen.tsx`, one each in `NewRow.tsx`, `HistoryPane.tsx` and `Downloads.tsx`. Listed in
   `eslint.config.js`. Turning this rule back on is a design change to the address-keyed
   effects of batches 7 and 9, and both are test-pinned, so it is a batch of its own rather
   than a cleanup.
3. **`Downloads.tsx` is the only component the compiler skips**, for a `finally` clause.
   Worth re-checking when `babel-plugin-react-compiler` implements it, rather than
   rewriting the code now.
4. **Accessibility has two known starting points from this batch**: the `<ul><span><li>`
   nesting that is now fixed, and `Circles`, which paints a full-screen overlay with no
   focus management and no `role`. The a11y tree snapshots taken during verification are
   a usable baseline.
5. **Four class components remain**: `DataTable` (950 lines), `DbSchema`'s class half,
   `FeatureDiscoveryPrompt` and `Circles`. None blocks anything; all four are invisible to
   the React Compiler.
