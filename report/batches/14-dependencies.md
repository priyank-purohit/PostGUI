---
batch: 14
name: Dependencies, up to date and clean
phase: E — Follow-up
status: complete
commits: 2d44973, 346d75f, 48dabff, 73d402a, ce3ca8c, cb0839d, 6e263fd, bb064df, 0357414, 222424e, da30297, d9e0a19
---

## Purpose

The programme chose its versions in batches 2 to 11 and nothing had moved since.

- `pnpm audit` reported **30 advisories, 2 of them critical**; 6 were in production
  dependencies. One of those six, in `zod`, was code this application runs on data from the
  network.
- ESLint 9 is no longer supported by its authors.
- `package.json` claimed to support Node 20 and 22. Nobody had checked. Neither works.
- The deployed image was built on an nginx tag that had not been rebuilt since April 2025.

## Work summary

One commit per step, each green on its own.

| Step | Commit | What moved |
| --- | --- | --- |
| Source prep | `2d44973` | Seven findings the newer linters report, fixed on the old toolchain first |
| In-major refresh | `346d75f` | React 19.3.1, `@mui/x-data-grid` 9.20.0, TanStack Query 5.108.9 and Router 1.171.0, `zod` 4.6.7, Vite 7.3.8, typescript-eslint 8.77.0, and every transitive pin |
| Biome 2.6.12 | `48dabff` | Four union types reflowed; the bundle is byte-identical |
| Tests and Node | `73d402a` | jsdom 26 → 31.3.0, Vitest 4 → 5.1.2, `engines.node` → `^24.15.0 \|\| >=26.0.0` |
| ESLint | `ce3ca8c` | 9.39.5 → 10.17.0, no rule changes in `eslint.config.js` |
| TypeScript | `cb0839d` | 5.9.3 → 6.0.3, no source changes |
| Accessibility fix | `6e263fd` | §2 |
| Lint fix | `bb064df` | §3 |
| End-to-end tools | `0357414` | Playwright 1.63 → 1.66.1, axe-core 4.13 → 4.14.1 |
| pnpm | `222424e` | 11.1.3 → 11.29.1 |
| nginx | `da30297` | 1.27 → 1.30, in `Dockerfile` |

No pnpm override was added, and no budget was raised.

### 1. What was held back

- **`react-querybuilder` and `@react-querybuilder/material` stay at 8.23.1**, and so do the
  packages only they bring in (`@react-querybuilder/core`, `@reduxjs/toolkit`, `immer`,
  `reselect`, `react-redux`). Moving them costs about 5.5 kB gzipped for no fix this
  application needs, and the total-size budget has to last through two more batches. None of
  them has an advisory. Only the lockfile holds them: `package.json` still says `^8.23.1`,
  so a bare `pnpm update` will move them.
- **MUI stays at 7.3.11.** Version 9 is a separate item.
- **TypeScript 7** is blocked: typescript-eslint supports nothing above 6.0.
- **Vite 8 and `@vitejs/plugin-react` 6** belong together in a batch of their own. They
  replace the bundler, the minifier and the way the React Compiler is configured.
- **`@types/node` stays on 22.** Types older than the runtime are harmless.

### 2. Two buttons whose names hid what they showed

axe-core 4.14 turns on a rule called `label-content-name-mismatch`, and it failed three of
the end-to-end tests. It was right. The database picker (`src/components/DbPicker.tsx`)
reads "Database / DVD Rentals", but carried `aria-label="Database"`. A label replaces a
button's text rather than adding to it, so a screen reader was never told which database is
selected.

The column picker in `src/components/Downloads.tsx` had the same mistake, in a state the
end-to-end suite never opens. Both labels are deleted, and both names are now pinned by a
unit test. No suppression was added.

### 3. A failed end-to-end run no longer breaks lint

When a test fails, Playwright writes its trace viewer into `playwright-report/`. That is
JavaScript, and ESLint does not read `.gitignore`, so the next `pnpm lint` failed on it.
`eslint.config.js` now ignores that directory and `test-results/`.

## Testing proof

### Advisories

```
                       before                                         after
pnpm audit             30 (1 low, 13 moderate, 14 high, 2 critical)   No known vulnerabilities found
pnpm audit --prod       6 (2 moderate, 4 high)                        No known vulnerabilities found
```

The in-major refresh cleared 29. The last one, in `parse5`, needed the jsdom major.

### The gates, on the final tree, after deleting `node_modules` and `dist`

```
$ pnpm install --frozen-lockfile     Done in 9.3s using pnpm v11.29.1
$ pnpm typecheck                     # exit 0
$ pnpm lint                          # exit 0
$ pnpm format:check                  Checked 90 files in 10ms. No fixes applied.
$ pnpm test                          Test Files  22 passed (22)   Tests  268 passed (268)
$ pnpm build                         react compiler: 25 functions compiled, files refused: 0
$ pnpm peers check                   No peer dependency issues found
$ pnpm dedupe --check                # exit 0
```

All five gates also passed at every commit boundary, except that lint first failed at
`6e263fd` on the leftovers of a failed end-to-end run, which is §3 and not that commit's
code. Before the batch there were 266 tests; the two new ones are the picker names, and
both failed before the fix.

### End to end, at four points

```
$ .claude/scripts/e2e-gate.sh
c23918b, before anything                            29 passed (28.2s)
346d75f, after the in-major refresh                 29 passed (27.3s)
cb0839d, everything but Playwright and axe-core     29 passed (29.3s)
Playwright 1.66.1 and axe-core 4.14.1, unfixed      3 failed, 26 passed
d9e0a19, final                                      29 passed (25.8s)
```

The three failures, all the same element:

```
[serious] label-content-name-mismatch: Elements must have their visible text as part of
          their accessible name -- div[aria-haspopup="true"]
```

### Bundle size

| | before | after | budget |
| --- | --- | --- | --- |
| initial load | 828.15 kB / 259.68 kB gzipped | 828.16 / **260.04** | 275 |
| total shipped | 1,507.51 / 462.52 | 1,534.83 / **471.69** | 490 |
| `DataTable` chunk | 517.22 / 158.06 | 544.53 / 166.88 | |
| `QueryBuilderPane` chunk | 129.66 / 39.26 | 129.66 / 39.26 | |

The chunk that holds the grid accounts for nearly all of it. The untouched builder chunk is the evidence that
the hold worked. **18.31 kB gzipped is left** under the total budget.

### Which Node versions work

Clean `ubuntu:24.04` containers, a copy of the tracked files at `da30297`, the pinned pnpm,
then the same commands CI runs:

| Node | install | typecheck, lint, format, build | tests |
| --- | --- | --- | --- |
| 20.20.2 | **pnpm crashes**: `No such built-in module: node:sqlite` | – | – |
| 22.24.0 | ok, warns "Unsupported engine" | pass | **3 failed**, 265 passed |
| 24.24.0 | ok | pass | 268 passed |
| 26.15.1 | ok | pass | 268 passed |

The three on Node 22 are the tests that read a blob back: two in `download.test.ts` and one
in `Downloads.test.tsx`. Apart from this table and the image below, everything in this
report was measured on macOS with Node 24.15.0. While planning this batch, 43 tests failed on Node 26 under Vitest 4; that was not
repeated here.

### ESLint 10 still sees everything ESLint 9 did

Comparing `eslint --print-config` for `RightPane.tsx`: 140 enabled rules before, 143 after.
None was lost. The new ones are `no-unassigned-vars`, `no-useless-assignment` and
`preserve-caught-error`. Two canaries:

- With `react-hooks/set-state-in-effect` switched back on, it reports the same 8 sites in
  the same 5 files that `CLAUDE.md` documents.
- A throwaway file full of `any` and `as` produced 10 errors, including `no-unsafe-*`, the
  `as` ban and the missing-justification rule.

For TypeScript 6, assigning a string to a `number` in a throwaway file still exits 2.

### The image

`docker build` succeeded, with corepack fetching pnpm 11.29.1 and the same bundle numbers as
above. The container ran on a spare port and was then removed:

```
postgui: configuration written to …/postgui-config.js from the POSTGUI_CONFIG environment variable.
uid=101(nginx) gid=101(nginx)     nginx/1.30.9 on Alpine 3.24.4     nginx -t: test is successful
GET /                      200  nosniff, DENY, strict-origin-when-cross-origin, no-store
GET /assets/index-*.js     200  the same three, plus max-age=31536000, immutable; gzipped
GET /db/0/table/actor/?…   200  the SPA fallback
GET /assets/nope.js        404
health check               healthy
POSTGUI_CONFIG='{not json' refuses to start, exit 1
```

A headless browser opened `/db/0/table/actor` on it: the injected title, ten rows, and no
console errors.

### Screenshots

The grid moved seven minor versions, so six states were captured from the old build and the
new one with the same browser: a table, the same table sorted, a filtered query, the login
dialog, a row marked for deletion, and a cell being edited. **All six pairs are identical,
byte for byte.** The two servers were confirmed to be serving different builds. The only
difference found in the grid's accessibility tree is a new, empty `status` region.

<figure>
<img src="assets/14-before-table.png">
<figcaption>Before: <code>@mui/x-data-grid</code> 9.13.0.</figcaption>
</figure>

<figure>
<img src="assets/14-after-table.png">
<figcaption>After: 9.20.0.</figcaption>
</figure>

<figure>
<img src="assets/14-before-editing.png">
<figcaption>Before: editing switched on, one row marked for deletion, one cell being
edited.</figcaption>
</figure>

<figure>
<img src="assets/14-after-editing.png">
<figcaption>After: the same.</figcaption>
</figure>

### Not verified

- **GitHub Actions has not run.** `ci.yml` was not touched here, and its Node 20 leg cannot
  pass: see the table above.
- **The grid's fixes were not reproduced.** Its changelog lists a memory leak on row updates
  and listeners left behind on unmount; both were taken on its word.
- **No screen reader was used** to check the two picker names. The browser's computed name
  was.

### Found, and not fixed

axe-core reports three more problems in states the end-to-end suite does not open. The old
version reports them too, so they are not from this batch:

- The Help dialog has no accessible name (`aria-dialog-name`, serious).
- The column picker in the downloads pane is a button directly inside a `<ul>` (`list`,
  serious), the mistake batch 11 fixed in `DbPicker`.
- An open menu sits outside every landmark (`region`, moderate).

## What the plan got wrong

- **Its update command would have put two copies of `reselect` and `@babel/runtime` in the
  lockfile** once the query builder was held. `pnpm update` always takes the newest version a
  range allows; `pnpm install` prefers what is already locked. Refreshing everything else
  first, then raising the grid's version in `package.json` and installing, leaves one of
  each.
- **Two failures on Node 22 are now three.** Batch 12 added a test after the plan was
  measured.
- **It expected the axe-core bump might need reverting.** It needed two lines deleted.
