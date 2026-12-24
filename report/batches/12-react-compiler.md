---
batch: 12
name: The React Compiler, all of it
phase: E — Follow-up
status: complete
commits: ac9fcca, 779fd93, b4d245f, c288896
---

## Purpose

Batch 10 turned the React Compiler on and recorded one function component it would not
compile: `src/components/Downloads.tsx`, the downloads pane. Two of its handlers use
`try/catch/finally`, the compiler cannot lower a `finally` clause, and when it meets
something it cannot lower it gives up on the whole enclosing component. Batches 10 and 11
both left it alone and said to re-check when the compiler learned `finally`.

Two things were wrong with waiting:

- **No published compiler lowers `finally`, and none has been published lately.** The
  newest `babel-plugin-react-compiler` under any tag was published on 2026-05-08, and it
  refuses the same clause with the same message.
- **Nothing was watching.** A refusal is not a build error. The compiler leaves the
  component as it was, the build exits 0, and the only way to find out is to set
  `REACT_COMPILER_LOG` and read a file. The next component to fall out would have done so
  in silence.

This batch gets `Downloads.tsx` compiled and makes any future refusal fail the build.

## Work summary

### 1. Tests first: `src/components/Downloads.test.tsx`

Batch 8 pinned the exported bytes and the browser calls around them. Nothing pinned the
component in between. Eight tests now cover every way a download or a copy can end:
finished, failed at the server, cancelled, failed while the document was being written, and
refused by the clipboard. They check that the busy indicator comes down each time, that a
failure is reported with its real reason, and that a cancelled read is reported with
nothing.

They press the two buttons and read the DOM, the saved blob, the clipboard and the request.
They do not know how the handlers are written, so they could be committed against the old
code (`ac9fcca`) and then left unedited while the code moved underneath them (`779fd93`).

### 2. `whileBusy`, in `src/components/Downloads.tsx`

`Download` and `Copy` each carried the same skeleton: raise the busy flag, try the work,
report an error, lower the flag in `finally`. That skeleton is now one plain function at
module scope, and each handler passes it the work and an error handler. The `finally` is
exactly as it was. The compiler only looks at components and hooks, so outside them it is
just JavaScript.

This is not the "flag-and-rethrow" that batch 10 rightly did not want. That shape would not
have worked either: with only the `finally` removed, the installed compiler stops at the
next thing it cannot lower, a conditional expression inside a `try` block, and both handlers
have one.

The hand-written `useCallback`s and the `useMemo` stay. The other compiled components keep
theirs, and dropping them is a decision to make for all of them at once.

### 3. The gate: `postgui:compiler-coverage`, in `vite.config.ts`

Every `pnpm build` now prints one line, `react compiler: 25 functions compiled, files
refused: 0`, and fails in three cases:

- the compiler refused a function in a file that `COMPILER_EXCEPTIONS` does not name;
- `COMPILER_EXCEPTIONS` names a file the compiler no longer refuses, so the list cannot go
  stale;
- nothing compiled at all, which is what a compiler that is switched off looks like.

`COMPILER_EXCEPTIONS` is empty. The gate runs wherever `pnpm build` does: CI, the
Dockerfile, and `pnpm test:e2e`. It does not run under the dev server or Vitest.
`REACT_COMPILER_LOG` still writes the full inventory.

**It reads the build's own log because lint cannot stand in for it.**
`eslint-plugin-react-hooks` bundles its own, newer copy of the compiler. The two agree on
this tree, but not in general; the proof below has a component that lint accepts and the
build refuses.

**What it cannot see:** class components, which the compiler never looks at, and code that
opts out with a `"use no memo"` directive. A directive at the top of a file is the worse
case, because the compiler still logs those functions as compiled. There is no such
directive in the repository, and one cannot hide a refusal.

### 4. A defect in the bundle budget, found while testing the gate

Rollup calls `closeBundle` after a failed build as well as a successful one, and
`postgui:bundle-budget` went on to read `dist/index.html` regardless. With an old `dist/` on
disk that printed the previous build's numbers above the error. **With no `dist/`, which is
every CI and Docker build, the `ENOENT` replaced the error**, so the new gate would have
failed CI without ever saying why. The same was true of any other failed build since batch
11, a syntax error included. The plugin now returns early when Rollup hands it a failure.

## Testing proof

### The gates, on the final tree, with `dist/` deleted first

```
$ pnpm typecheck
$ tsc --noEmit                                  # exit 0, no output

$ pnpm lint
$ eslint . --max-warnings 0                     # exit 0, no output

$ pnpm format:check
Checked 90 files in 11ms. No fixes applied.     # exit 0

$ pnpm test
 Test Files  22 passed (22)
      Tests  266 passed (266)

$ pnpm build                                    # exit 0
react compiler: 25 functions compiled, files refused: 0
✓ 1767 modules transformed.
✓ built in 3.26s
```

The same five passed at each commit boundary. Before the batch: 21 files, 258 tests.

### The compiler log, before and after

`REACT_COMPILER_LOG=<path> pnpm build`, then `cut -f1 <path> | sort | uniq -c`:

```
before (8b84536)            after
   2 CompileError             25 CompileSuccess
  24 CompileSuccess
```

A line-by-line diff of the two inventories shows three changes and nothing else:

```
< CompileError    src/components/Downloads.tsx  fn@146  Todo  (BuildHIR::lowerStatement)
                  Handle TryStatement with a finalizer ('finally') clause   at line 308
< CompileError    src/components/Downloads.tsx  fn@146  Todo  (the same)    at line 335
> CompileSuccess  src/components/Downloads.tsx  Downloads@181  slots=170 memoBlocks=61
```

| | functions | memo slots | memo blocks |
|---|---|---|---|
| before | 24 | 741 | 268 |
| after | **25** | **911** | **329** |

`Downloads` is now the most heavily memoised component in the application. (`CLAUDE.md`
said twenty functions compiled. It was already 24: batch 11 added four and the sentence was
not updated.)

The full inventory on the final tree:

```
src/api/hooks.ts                      useForeignKeys, useOpenApiDocument, usePrimaryKeys
src/components/App.tsx                App
src/components/ChunkPlaceholder.tsx   ChunkPlaceholder
src/components/DbPicker.tsx           DbPicker
src/components/DbSchema.tsx           DbSchema (the function wrapper, not the class)
src/components/Downloads.tsx          Downloads
src/components/EditCard.tsx           EditCard, useConfirm
src/components/Help.tsx               Help, Transition
src/components/HistoryPane.tsx        HistoryPane
src/components/LeftPane.tsx           (anonymous)
src/components/LoginDialog.tsx        LoginDialog
src/components/Navigation.tsx         Navigation
src/components/NewRow.tsx             NewRow
src/components/QueryBuilderPane.tsx   NamedValueEditor, NamedValueSelector, QueryBuilderPane
src/components/RightPane.tsx          RightPane
src/components/RightPaneChips.tsx     RightPaneChips
src/components/Screen.tsx             Screen
src/components/SubmitButton.tsx       SubmitButton
src/router.tsx                        RouteScreen
```

The dev server's transform agrees. Asked for the module through Vite's own API, without
opening a port:

```
Downloads         runtime: true   cache: const $ = _c(171)
RightPaneChips    runtime: true   cache: const $ = _c(30)
DataTable         runtime: false  cache: none                 # a class, as expected
```

### The tests bite, on the old shape and on the new one

Each mutation was applied to `Downloads.tsx`, the eight tests run, and the file restored:

| mutation | inline handlers | `whileBusy` |
|---|---|---|
| the indicator is never lowered | 8 failed | 8 failed |
| the indicator is lowered on success only | not run | 4 failed |
| a cancelled read is reported like a failure | 1 failed | 1 failed |
| errors are swallowed | 3 failed | 3 failed |
| the indicator is never raised | not run | 2 failed |
| none | 8 passed | 8 passed, three runs |

### The gate, case by case

Each build started with `dist/` deleted.

| `Downloads.tsx` | `COMPILER_EXCEPTIONS` | result |
|---|---|---|
| this batch's | empty | exit 0, `25 functions compiled, files refused: 0` |
| the old one | empty | **exit 1**, message below |
| the old one | names it | exit 0, `24 functions compiled, files refused: 1` |
| this batch's | names it | **exit 1**, "which the React Compiler no longer refuses. Remove the entry" |
| compiler removed from the config | empty | **exit 1**, "saw no function compile" |
| the old one, with `"use no memo"` added | empty | **exit 1**, still refused |

```
react compiler: 24 functions compiled, files refused: 1
✗ Build failed in 1.99s
error during build:
[postgui:compiler-coverage] The React Compiler refused to compile:
  src/components/Downloads.tsx:308  Todo: (BuildHIR::lowerStatement) Handle TryStatement
                                    with a finalizer ('finally') clause
  src/components/Downloads.tsx:335  Todo: (the same)
```

And the two opt-outs it cannot see, measured on `LoginDialog.tsx`: a directive inside the
function prints `24 functions compiled` and exits 0; a directive at the top of the file
prints `25 functions compiled` and exits 0, although `LoginDialog` shipped uncompiled.

### The `closeBundle` fix

The old `Downloads.tsx`, no `dist/`, before the fix and after it:

```
before   [postgui:bundle-budget] ENOENT: no such file or directory, open '…/dist/index.html'
after    [postgui:compiler-coverage] The React Compiler refused to compile: …
```

And a deliberate syntax error in `LoginDialog.tsx`, no `dist/`, on `8b84536`'s
`vite.config.ts` and on this one:

```
before   [postgui:bundle-budget] ENOENT: no such file or directory, open '…/dist/index.html'
after    [vite:react-babel] …/src/components/LoginDialog.tsx: Unexpected token (121:15)
```

### Lint and the build disagree

One small component whose `try` block holds a conditional expression, given to both
compilers this repository installs:

```
eslint-plugin-react-hooks 7.1.1       no findings
babel-plugin-react-compiler 1.0.0     CompileError  Support value blocks (conditional,
                                      logical, optional chaining, etc) within a try/catch
```

On `src/` itself they agree. With every compiler-backed rule forced to `error`, ESLint
reports nothing.

### What it costs and what it buys

| | before | after |
|---|---|---|
| initial load | 828.15 kB / 259.68 kB gzipped | **unchanged** |
| `DataTable` chunk (lazy; the pane is in it) | 511.95 kB / 155.77 kB | 517.22 kB / 158.06 kB |
| total shipped | 1,502.24 kB / 460.22 kB | 1,507.51 kB / 462.52 kB (budget 490) |

Re-rendering `Downloads`, mean of 300 re-renders, three runs of five rounds, in jsdom on
React's development build. Read the ratio, not the milliseconds:

| the parent re-renders and sends | before | after |
|---|---|---|
| the same props | 0.94–1.54 ms | 0.003–0.011 ms |
| a fresh `data` array | 0.97–2.22 ms | 0.08–0.27 ms |

The second row is the common one when `RightPane` re-renders, because
`DataTable.getDerivedStateFromProps` copies the rows. The first row is what `DataTable`'s
own state changes produce.

### End to end, in a real browser

Run after the batch's own commits, at `c288896`, against the production build and the local
PostgreSQL + PostgREST stack:

```
$ CI=1 pnpm test:e2e --retries=0
Running 29 tests using 1 worker
  ✓  18 [chromium] › e2e/export.spec.ts:160:1 › the CSV export writes the bytes, quirks and all (776ms)
  ✓  19 [chromium] › e2e/export.spec.ts:177:1 › JSON and XML export whole rows, including the columns CSV was told to hide (1.0s)
  ✓  20 [chromium] › e2e/export.spec.ts:209:1 › the export follows the query, not the table (741ms)
  29 passed (29.5s)
```

The other 26 lines are omitted here; all passed.

### What has not been verified

- **No screenshots**, because no rendered markup or style changed. That is read from the
  diff; the end-to-end run above opened a browser but compared no pixels.
- **One timing difference is known and assumed to be invisible.** `work` is one more `async`
  function, so the indicator comes down, and an error is reported, one microtask later than
  before. The request, the file and the clipboard write happen on the same microtask as
  before. Those two were measured on a small model of both shapes. No browser paints between two microtasks, but that is reasoning, not a
  measurement.
- The gate was run locally only, not in CI or in a Docker build. Deleting `dist/` first is
  the stand-in for both.

## Re-checking the compiler

`pnpm build` is the re-check for this repository. To ask whether a newer compiler has
learned `finally`, in an empty directory outside it:

```bash
npm view babel-plugin-react-compiler dist-tags time.modified
npm init -y >/dev/null
npm i --silent @babel/core @babel/plugin-syntax-jsx babel-plugin-react-compiler@<version>
cat > f.jsx <<'JSX'
import { useState } from "react";
export default function F(props) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try { await props.work(); } catch (e) { props.fail(e); } finally { setBusy(false); }
  };
  return <button onClick={() => void run()}>{busy ? "busy" : "go"}</button>;
}
JSX
node -e '
const { transformSync } = require("@babel/core");
transformSync(require("fs").readFileSync("f.jsx", "utf8"), {
  filename: "f.jsx", babelrc: false, configFile: false,
  plugins: ["@babel/plugin-syntax-jsx", ["babel-plugin-react-compiler", { target: "19",
    logger: { logEvent: (_f, e) => console.log(e.kind, e.detail?.options?.reason ?? "") } }]],
});'
```

On 2026-12-23 it printed the same line for `1.0.0` (`latest`) and for
`0.0.0-experimental-a1856f3-20260507` (the newest published):

```
CompileError (BuildHIR::lowerStatement) Handle TryStatement with a finalizer ('finally') clause
```

`CompileSuccess` would mean it has learned. That would make `whileBusy` optional, not wrong.

## What the plan got wrong

- **"Harmless; the build still exits 1 with the right message."** The plan saw
  `closeBundle` run after a failed build and tested it with a `dist/` already on disk.
  Without one the right message is lost. §4.
- **The re-render gain was measured with unchanged props only.** That is the best case, not
  the usual one. Both are in the table above.
- **"Coverage cannot quietly shrink."** A `"use no memo"` directive shrinks it, and at the
  top of a file the count does not even move. `CLAUDE.md` claims only that a refusal fails
  the build, and `vite.config.ts` lists what the gate cannot see.
