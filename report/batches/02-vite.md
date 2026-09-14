---
batch: 2
name: Create React App to Vite
phase: A — Foundation
status: complete
commits: cc6ce3f, a90a6d4, 1d92bff, dce323a, c9e3e27, 001bbca, b9d4205
---

## Purpose

Replace the 2019 build toolchain. Create React App 3.4.1 is unmaintained, and on modern Node
it only ran at all through two workarounds recorded in `CLAUDE.md`: `CI=true`, because
react-scripts 3.x registers `process.stdin.on('end') -> devServer.close()` which fires
immediately when started without a TTY, and `NODE_OPTIONS=--openssl-legacy-provider`, because
webpack 4 hashes with MD4 and OpenSSL 3 refuses it.

Worse, CRA's `fork-ts-checker-webpack-plugin` worker dies on modern Node, so **type errors
never surfaced in the dev server at all**. The build parked at "Files successfully emitted,
waiting for typecheck results…" and hot-reloaded a bundle nobody had typechecked.

This batch is atomic. It cannot be split, because `package.json`, `tsconfig.json`, and the
test runner all change together.

**Nothing about the application's behaviour changes.** Three of the four before/after
screenshot pairs below are byte-identical; the fourth differs by the 19 pixels of a blinking
text caret.

## Work summary

### The toolchain

| | From | To |
| --- | --- | --- |
| Build / dev server | react-scripts 3.4.1, webpack 4 | Vite 7.3.6 + `@vitejs/plugin-react` 5.2.0 |
| Package manager | npm 11 + `--legacy-peer-deps` | pnpm 11.1.3, `--frozen-lockfile` in CI |
| TypeScript | 3.9 | 5.9.3, `strict` + `noUncheckedIndexedAccess` |
| Lint | none (ESLint present but inert) | ESLint 9.39.5 + typescript-eslint 8.70 `strictTypeChecked` |
| Format | none | Biome 2.5.13, formatter only |
| Tests | react-scripts test (jest) | Vitest 4.1.11 + jsdom |

Deleted: `react-scripts`, `@types/jest`, `package-lock.json`, and `npm` — which was listed
as a runtime **dependency**. Added as explicit dependencies: `jquery`, `downloadjs`, and
`prop-types`, which three files already imported without anyone ever declaring it (npm's flat
`node_modules` hid that; pnpm's strict layout does not).

### The four blockers batch 1 predicted

**1 — `public/index.html` loaded three globals through `<script>` tags.** jQuery 3.3.1 from
a Google CDN, a vendored `query-builder.standalone.js`, and a vendored `download.js`. They
are npm imports now (`jquery@3.7.1`, `jQuery-QueryBuilder@2.5.2`, `downloadjs@1.4.7`), wired
up in the new `src/vendor/` and imported directly by `RightPane.js` and `Downloads.js`. No
`<script>` tag and no cross-origin request remains. Two things had to be got right:

- **The standalone build cannot be bundled.** `query-builder.standalone.js` is three UMD
  modules concatenated — jQuery.extendext, doT, then QueryBuilder. extendext's factory
  returns `undefined`, so its `module.exports = factory(require('jquery'))` sets
  `module.exports` to `undefined`; the two UMDs after it then see a falsy `module.exports`,
  fall through to their browser-globals branch, and read `root.jQuery` off a stale `this`.
  Under a `<script>` tag all three took the globals branch and it never mattered. Under a
  bundler it fails at load with `TypeError: Cannot read properties of undefined (reading
  'extend')` — which it did, in the production bundle as well as under Vitest, before
  `src/vendor/queryBuilder.js` was pointed at `dist/js/query-builder.js` instead.
- **The vendored copy was not stock.** `public/query-builder.standalone.js` was
  jQuery-QueryBuilder 2.5.2 with one hand-edit: `autocomplete="off" autocorrect="off"
  autocapitalize="off" spellcheck="false"` added to the rule value input. Importing the
  unmodified package would have dropped that silently. It is re-applied as
  `patches/jQuery-QueryBuilder@2.5.2.patch`, referenced from `pnpm-workspace.yaml`. With the
  patch applied, `node_modules/jQuery-QueryBuilder/dist/js/query-builder.standalone.js` is
  **byte-identical** to the file that used to sit in `public/`.

**2 — `src/index.js` imported `"./components/App.tsx"`** with the extension. Dropped.

**3 — `require()` inside TypeScript.** Eleven files did
`let lib = require("../utils/library.ts")`, plus `require("lodash")`, `require("json2csv")`,
`require("js2xmlparser")`, two image requires, and `require("../data/config.json")` inside
`library.ts` itself. All static ESM imports now.

**4 — the lockfile.** pnpm resolved from the lockfileVersion-3 `package-lock.json` npm 11
left behind; `pnpm-lock.yaml` replaces it.

### What was not in the plan

- **`.js` files contain JSX, and nothing transforms them** — 12 of them in the application's
  import graph, plus the three `.js` test files. esbuild picks its loader from
  the file extension and the `.js` loader rejects JSX outright. `@vitejs/plugin-react` does
  not cover it: for a production build with no Babel plugins to run, `canSkipBabel()` returns
  true and JSX is left to esbuild. `vite.config.ts` therefore carries a small `enforce: "pre"`
  plugin that runs those files through esbuild with `loader: "jsx"` first, plus
  `optimizeDeps.esbuildOptions.loader` for the dependency scanner, which is a separate esbuild
  pass the plugin does not reach.
- **json2csv had to be aliased to its `browser` entry.** webpack resolves `browser` before
  `module`; Vite prefers `module` whenever the browser entry is not itself ESM. json2csv's
  ESM entry imports the node builtins `stream` and `os`, which Vite externalises to a stub —
  and `var Transform = stream.Transform` runs at module scope, so CSV export would have
  broken the moment `Downloads.js` was imported. The alias points at the same UMD file
  webpack was using, which has readable-stream compiled in.
- **`optimizeDeps.entries` had to be pinned** to `index.html`, or Vite's scanner also treats
  the generated `report/report.html` as an application entry.
- **`useDefineForClassFields: false`** is set in `tsconfig.json` and is load-bearing at
  runtime, not just for `tsc`: esbuild reads it, and it decides whether class property
  initializers compile to assignment — which is what `babel-preset-react-app` did — or to
  `Object.defineProperty`. Every class component in `src/components` predates that
  distinction.

### Type strictness

`noUncheckedIndexedAccess` produced 21 errors, all in `src/utils/library.ts` and
`src/components/HistoryPane.tsx`, and all fixed without a type assertion:

- `getQBFilters` was annotated `columns: string` while every caller passes an array of column
  names and the body indexes it as one. Corrected to `Array<string>` and the loop rewritten as
  `for (const column of columns)`.
- The three operator lookup tables became `as const` tuples destructured in `for…of`, instead
  of `dict[i][0]` / `dict[i][1]`.
- `HistoryPane` compared `newProps.newHistoryItem !== []` against a fresh array literal, which
  is always true. TypeScript 3.9 accepted it silently; TypeScript 5 rejects it (TS2839). The
  term was removed, which cannot change the value of the `&&` chain it sat in.

### Lint: the severity split had to change

The plan was `.ts`/`.tsx` as errors, `.js` as warnings, on the assumption that the
typed/untyped split follows the file extension. **It does not.** Five of the ten TypeScript
files are 2019 code that merely carries a `.tsx` extension, and under `strictTypeChecked` the
seven pre-2026 TypeScript files produce **350 findings** between them — mostly
`no-unsafe-assignment`, `no-unsafe-member-access` and `no-explicit-any`, which is precisely
the work batches 3 and 10 exist to do. Fixing them here would have meant typing the PostgREST
boundary inside a toolchain swap.

So the grace period is an explicit **list** in `eslint.config.js` — the seven files, and only
the rules they already trip — rather than a glob. Any new `.ts`/`.tsx` file, and any new
*kind* of violation in an old one, is an error from the first line. The total is pinned with
`--max-warnings 2072` in the `lint` script, so the inventory stays visible and can only
shrink. Batch 10 deletes both lists and the cap.

**Baseline for batch 10: 2,072 warnings, 0 errors.**

| | files | findings |
| --- | --- | --- |
| `.js` | 19 | 1,722 |
| legacy `.ts`/`.tsx` | 7 | 350 |

Worst offenders: `DataTable.js` 379, `DbSchema.js` 335, `RightPane.js` 280, `Downloads.js`
241, `HistoryPane.tsx` 136, `NewRow.js` 124, `library.ts` 114. By rule:
`no-unsafe-member-access` 642, `no-unsafe-assignment` 410, `prefer-const` 284,
`no-unsafe-call` 154, `no-unsafe-argument` 133, `restrict-plus-operands` 129.

The `as` ban (ADR 0001, decision 6) lands on a clean tree — there is not a single type
assertion in the repository today, so the rule costs nothing and stops the next one.

## Testing proof

### All four gates, from a clean install

`node_modules` and `dist` were deleted first; there is no cache in this toolchain that can
produce the false green batch 1 recorded.

```text
$ node --version
v24.15.0
$ pnpm --version
11.1.3

$ pnpm install --frozen-lockfile
Lockfile is up to date, resolution step is skipped
Progress: resolved 364, reused 364, downloaded 0, added 364, done
Done in 4.8s using pnpm v11.1.3
--- exit 0 ---

$ pnpm typecheck
$ tsc --noEmit
--- exit 0 ---

$ pnpm lint
$ eslint . --max-warnings 2072
✖ 2072 problems (0 errors, 2072 warnings)
--- exit 0 ---

$ pnpm test
$ vitest run
 RUN  v4.1.11 /Users/priyankpurohit/Code/github/PostGUI
 Test Files  5 passed (5)
      Tests  10 passed (10)
   Duration  1.87s
--- exit 0 ---

$ pnpm build
$ vite build
vite v7.3.6 building client environment for production...
✓ 750 modules transformed.
dist/index.html                     0.44 kB │ gzip:   0.29 kB
dist/assets/index-BRSZde6G.css     18.89 kB │ gzip:   3.98 kB
dist/assets/index-C3uPn80X.js     907.23 kB │ gzip: 273.95 kB
✓ built in 1.39s
--- exit 0 ---
```

All ten tests from batch 1 pass unchanged. The only edit to the test tree was a deletion:
`installJQueryStub()` existed solely because `public/index.html` supplied `window.$` and
`window.download` as script globals that no module declared. The axios-`adapter` fake, which
batch 1 chose specifically so the suite would port cleanly, needed nothing.

### The lint rules actually enforce what they claim

A throwaway probe file, `src/__lintprobe.ts`, deleted after the run:

```text
$ pnpm exec eslint src/__lintprobe.ts

   4:20  error  Do not use any type assertions
                @typescript-eslint/consistent-type-assertions
  13:0   error  Unexpected undescribed directive comment. Include descriptions to
                explain why the comment is necessary
                @eslint-community/eslint-comments/require-description

✖ 2 problems (2 errors, 0 warnings)
```

Line 4 is `raw as Record<string, string>` in a new `.ts` file — an error, as intended. Line 13
is an `eslint-disable-next-line` with no justification. The three lines the probe expected to
pass did pass: `as const`, `satisfies`, and a disable comment carrying
`-- justified: <reason>`.

### Before / after, against the real backend

Captured with the `browser-test` skill at 1440×900, with the pagila PostgREST stack running
(`.claude/scripts/backend.sh up`), on the CRA dev server before and the Vite dev server after,
both at `http://127.0.0.1:8771`. The animated feature-discovery prompt is dismissed before
each shot; with it dismissed the page renders deterministically, which is what makes a
byte-for-byte comparison meaningful.

| view | differing pixels | |
| --- | --- | --- |
| initial load, schema tree | 0 / 1,296,000 | identical, same SHA-1 |
| `actor` table, 200 rows | 0 / 1,296,000 | identical, same SHA-1 |
| login dialog | 19 / 1,296,000 | text caret only — see below |
| query builder, filtered result | 0 / 1,296,000 | identical, same SHA-1 |

<figure>
<img src="assets/02-before-initial.png">
<figcaption>Before — Create React App. Initial load at /, schema tree populated from pagila,
51,061 rows in the auto-selected view.</figcaption>
</figure>

<figure>
<img src="assets/02-after-initial.png">
<figcaption>After — Vite. Byte-identical to the shot above: both files are SHA-1
15dc372aa7b0574aa004ffed74fa7e4ed317e81f.</figcaption>
</figure>

<figure>
<img src="assets/02-before-table-rows.png">
<figcaption>Before — deep link to /db/0/table/actor/, 10 of 200 rows, foreign-key chip on
actor_id, jQuery-QueryBuilder rendered from the CDN script tag.</figcaption>
</figure>

<figure>
<img src="assets/02-after-table-rows.png">
<figcaption>After — the same view with jQuery and the query builder bundled from npm.
Byte-identical; both SHA-1 2bc2f9f80f8d702c82e81fc790e3fd5290e1dc26.</figcaption>
</figure>

<figure>
<img src="assets/02-before-querybuilder.png">
<figcaption>Before — a rule built in jQuery-QueryBuilder (first_name equal PENELOPE) and
submitted to PostgREST: 4 of 4 rows.</figcaption>
</figure>

<figure>
<img src="assets/02-after-querybuilder.png">
<figcaption>After — the same rule, the same four rows, the plugin now imported rather than
CDN-loaded. Byte-identical; both SHA-1 6021651bdd7c3ac6b03e24ecb683019d275c1aba.</figcaption>
</figure>

<figure>
<img src="assets/02-before-login.png">
<figcaption>Before — the login dialog over the actor table.</figcaption>
</figure>

<figure>
<img src="assets/02-after-login.png">
<figcaption>After — the only pair that is not byte-identical. The 19 differing pixels occupy
a 1×19 box at (448, 443): the caret in the focused Email Address field. Two screenshots of
the *same* build in the *same* state differ by the same 19 pixels in the same box.</figcaption>
</figure>

### The query builder patch is live in the browser

Read off the rendered input in the production build, proving the pnpm patch survived install
and bundling rather than being quietly reverted to stock:

```text
<input class="form-control" type="text" autocomplete="off" autocorrect="off"
       autocapitalize="off" spellcheck="false" name="query-builder_rule_0_value_0">
```

### CSV export still works

The json2csv resolution change is the one alias that could have silently broken a feature, so
it was exercised end to end against the **production** build (`pnpm build` + `pnpm preview`),
not the dev server. Clicking Download in the Downloads pane, with `URL.createObjectURL`
instrumented to capture the blob:

```text
{ type: "text/plain", size: 608,
  head: "\"actor_id\",\"first_name\",\"last_name\",\"last_update\"\n
         1,\"PENELOPE\",\"GUINESS\",\"2024-09-30T17:32:40.627694+00:00\"\n
         2,\"NICK\",\"WAHLBERG\",\"2023-06-20T08:56:33.966744+00:00\"..." }

downloadjs anchor: { download: "actor-limit-10-header.csv", href: "blob:http://127.0.0.1:8771/..." }
console errors: none
```

### Bundle size

Measured with `gzip -c | wc -c` on both sides, so the two columns are comparable. "Before"
counts everything the browser fetches and executes on first load, including the two
`public/` script tags and the cross-origin jQuery that CRA's own size report never showed.

| | raw bytes | gzipped |
| --- | --- | --- |
| **Before — Create React App** | | |
| `static/js/2.5321bc03.chunk.js` | 650,461 | 187,438 |
| `static/js/main.8c2ff85e.chunk.js` | 110,254 | 25,729 |
| `static/js/runtime-main.2c76db44.js` | 1,555 | 795 |
| `query-builder.standalone.js` (script tag) | 201,235 | 38,483 |
| `download.js` (script tag) | 4,926 | 2,366 |
| jQuery 3.3.1 (ajax.googleapis.com) | 86,927 | 30,361 |
| `static/css/2.3976766e.chunk.css` | 10,063 | 2,170 |
| `static/css/main.dc7ed41b.chunk.css` | 7,644 | 2,207 |
| **total** | **1,073,065** | **289,549** |
| **After — Vite** | | |
| `assets/index-C3uPn80X.js` | 907,233 | 273,002 |
| `assets/index-BRSZde6G.css` | 18,887 | 4,000 |
| **total** | **926,120** | **277,002** |
| **change** | **−146,945 (−13.7%)** | **−12,547 (−4.3%)** |

The gzip saving is modest and worth saying plainly: this batch did not remove a single
library, so most of the reduction is minifier and tree-shaking differences. The structural
wins are elsewhere — **8 code requests across 2 origins become 2 requests on 1 origin**, and
the application no longer fails to start if `ajax.googleapis.com` is unreachable. Output
directory size falls from 5.0 MB / 49 files to 1.5 MB / 35 files, but most of that is CRA
emitting source maps, a service worker and two manifests that Vite does not emit by default,
so it is not a like-for-like figure.

### Build and dev-server speed

Three runs each, caches cleared beforehand (`node_modules/.cache` for CRA,
`node_modules/.vite` for Vite).

| | before | after | |
| --- | --- | --- | --- |
| Production build, wall clock | ~8 s | 1.39 – 1.47 s | ~5× |
| Dev server cold start | 4.11 / 4.25 / 4.22 s | 0.17 / 0.18 / 0.18 s | ~24× |

The two dev-server numbers do not measure quite the same thing, and the comparison flatters
Vite if read carelessly. CRA's figure is time to `Compiled successfully!`, at which point the
whole bundle exists. Vite's is time to `ready in`, at which point nothing has been compiled —
modules are transformed when the browser asks for them. Adding the first page request
(`GET /` plus `GET /src/index.js`, which is where dependency pre-bundling happens) gives
**0.32 / 0.34 / 0.52 s**, still an order of magnitude under CRA, and the production build
figure above is a straight like-for-like.

### Console

The browser console after the swap carries the same three messages as before — a Material-UI
ref warning from `Help.js`, and the two legacy-lifecycle warnings naming `ReactTable`,
`DataTable`, `DbSchema`, `Downloads`, `FeatureDiscoveryPrompt`, `HistoryPane`, `Navigation`,
`RightPane` and `RightPaneChips` — plus one that the before-capture did not show:
`Material-UI: The withMobileDialog function is deprecated`. It is a MUI v4 development-only
notice, guarded by `process.env.NODE_ENV !== 'production'` and emitted once at module scope in
`NewRow.js`, which is in the import graph under both toolchains; it does not appear in a
production build. Whether CRA suppressed it or the capture simply missed it could not be
established after the fact, since react-scripts was uninstalled by then.

## Things deliberately not done

- **No tree-wide Biome reformat.** Biome is configured and `pnpm format` works, but running it
  would have buried a toolchain swap under a whole-repo whitespace diff. `pnpm format:check`
  reports 24 unformatted files today and no gate depends on it.
- **No `eslint-plugin-react` / `react-hooks`.** The codebase contains no hooks — every
  component is a class — so the rules would find nothing. They belong with batch 4, when
  components become function components.
- **The 2,072 lint warnings are untouched**, by design; see the severity discussion above.
- **The double `ReactDOM.render` is untouched.** `components/App.tsx` renders itself into
  `#root` at module scope and `index.js` then does it again. It did not block the Vite build
  and it is batch 4's to fix, so it was left alone.
- **`react-copy-to-clipboard` is still declared** and still unused — nothing in `src/` imports
  it. Removing it belongs with batch 8's export rewrite.

## Findings carried forward

- **The PostgREST boundary is now the *only* source of `any` worth attacking. → batch 3.**
  Converting `require("../utils/library.ts")` to a real import was expected to reveal types;
  it revealed that `library.ts` has none to give. `getValueFromConfig` returns
  `JSON.parse(JSON.stringify(configFile))`, which is `any`, and every one of the 350 legacy
  TypeScript lint findings that is not `prefer-const` flows from that or from
  `axios.get(...)` returning `AxiosResponse<any>`. Typing `library.ts`'s config accessors is
  a cheap, self-contained win that would delete a large share of the inventory, and it pairs
  naturally with the Zod work.
- **`json2csv`, and node-builtin polyfills generally, are a live hazard. → batch 8.** webpack
  4 silently shimmed `stream` and `os`; Vite does not, and the only reason CSV export still
  works is a hand-written alias in `vite.config.ts`. Batch 8 plans to drop `json2csv`,
  `js2xmlparser` and `dot` anyway — when it does, that alias and the `dot` dependency (which
  exists only because jQuery-QueryBuilder `require`s `dot/doT`) should go with it.
- **jQuery is now a declared, bundled dependency, and the plugin has a patch. → batch 7.**
  The removal is smaller than it was: delete `src/vendor/`, the `jquery`,
  `jQuery-QueryBuilder` and `dot` dependencies, `patches/`, the `patchedDependencies` block in
  `pnpm-workspace.yaml`, and `src/styles/QueryBuilder.css` — 469 lines of the plugin's own
  stylesheet, pasted into the repo and imported by `RightPane.js`. Also worth knowing:
  `RightPane.js` reaches the builder through **string refs** (`this.refs.queryBuilder`, 16
  occurrences), which React 19 removes — so batches 4 and 7 touch the same lines.
- **`@vitejs/plugin-react` supports the React Compiler through its `babel` option**, which
  ADR 0001 wants at the React 19 step. Nothing needs to change now; the hook is there. → batch 4.
- **The dev server will not catch type errors, and now nothing else does either during
  development.** `pnpm typecheck` runs in ~2 s and is a CI gate, but there is no watch mode
  wired up. If that becomes a friction point, `vite-plugin-checker` is the usual answer.
