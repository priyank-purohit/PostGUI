---
batch: 16
name: The last class components
phase: E — Follow-up
status: complete
commits: d55afc4, 1625ea2, 1231c55, c6686b2, 95f3420, f7866af, f305463, 2d4e93c, 4f9dea6, 7b02457, 92618b1, 383ae9c, 78ffebc, 4fcdef7
---

## Purpose

Four components were still classes: `Circles`, `FeatureDiscoveryPrompt`, `DbSchemaView` and
`DataTable`. The React Compiler skips a class without saying so, and so do the hooks lint
rules. The two largest, the schema tree and the data grid, are where this application has had
its endless loops and its wrong row ids.

The aim was to change what they are written in and nothing about what they do. So the tests
came first: each class was pinned by tests that passed against it, and then converted without
changing those tests.

Two kinds of fault came out along the way. A confirmed Submit wrote everything twice in
development, and the grid could act on the wrong table if a table switch overtook a write.
Both are fixed.

## Work summary

| Component | File | What replaced the lifecycle |
| --- | --- | --- |
| `Circles`, `FeatureDiscoveryPrompt` | `src/components/FeatureDiscoveryPrompt/` | a reducer, and layout effects for what has to be measured |
| `DbSchemaView` | `src/components/DbSchema.tsx` | a reducer, reconciled while rendering, and one effect that tells the parent |
| `DataTable` | `src/components/DataTable.tsx` | a reducer, reconciled while rendering |

No class component is left in `src/`. `Auth`, `ApiError` and `ExportError` are classes but not
components, so `useDefineForClassFields` stays as it is.

### A confirmed Submit wrote twice (`src/components/EditCard.tsx`)

The buttons that ask "Are you sure?" called their action from inside a `setState` updater.
React runs an updater twice under `StrictMode`, so in development every confirmed Submit sent
each PATCH, each DELETE and each audit row twice. Production was not affected. The action now
runs from the click handler.

### When the schema tree tells its parent (`src/components/DbSchema.tsx`)

The class told its parent things from `setState` callbacks, so each one arrived a commit after
the last. Two parts of the application had come to depend on that, and neither said so:

- **`Screen` clears its copy of the schema in an effect when the database changes.** Coming
  back to a database whose schema is cached, the new schema is ready in that same commit. Told
  then, `Screen` clears it again: a table with no columns and no rows.
- **`RightPane` and the grid empty themselves in effects when the definitions change.** With
  the columns told two commits later, React folds both into those commits. With everything told
  at once, the grid collapsed in a step of its own just after a login.

The function keeps the class's order on purpose. `src/router.databases.test.tsx` and
`src/components/DbSchema.parent.test.tsx` are the tests.

### Documentation

`CLAUDE.md` described these four as classes in several places. It also said that opening a
discovery overlay moves focus into it. **It never has**: the class called `focus()` on a node
that had no `tabIndex` yet. The behaviour is kept and the text is corrected.

## Testing proof

### The tests ran against the classes first

| Tests | On the class | On the function |
| --- | --- | --- |
| `FeatureDiscoveryPrompt.test.tsx` (13) | pass | pass |
| `DbSchema.parent.test.tsx` (20), `router.databases.test.tsx` (1) | pass | pass |
| `DataTable.edit.test.tsx` (22), `RightPane.edit.test.tsx` (1) | pass | pass |
| `DataTable.strict.test.tsx` (3) | **fail** until the `EditCard` fix | pass |
| `DataTable.races.test.tsx` (8) | **fail** | pass |
| "a search that is open when the schema changes" | **fail** | pass |
| "draws the foreign keys again on coming back to a database already read" | **fail** | pass |

The rows marked as failing are the behaviour differences listed further down.

Before the `EditCard` fix, the strict tests read:

```
one staged edit, submitted     [PATCH, PATCH, POST, POST]     expected [PATCH, POST]
one row deleted                [DELETE, DELETE, POST, POST]   expected [DELETE, POST]
```

### One regression the tests missed

The first finished version told the parent everything in one step. Every unit test and every
end-to-end test passed, but the screenshot of the edit card did not match. The script had
clicked "Enable table edit feature" the instant it appeared after logging in, and missed.

| Clicks that reached the switch | at once | up to 0.3 s later |
| --- | --- | --- |
| Before, all classes | 50 of 50 | 49 of 50 |
| The schema tree converted, told in one step | **1 of 20** | 39 of 50 |
| Told in two steps | 2 of 10 | |
| Told in three steps, as the class did | **28 of 30** | 60 of 60, up to 0.15 s |

The grid still collapses for under 20 ms while it reads its rows again, as it did before, so a
click can still miss now and then in either version.

A person is slower than that, but `e2e/helpers.ts` clicks this way, so it could have turned up
as an end-to-end test that fails now and then. The new test passes on the class and on
the final version, and fails on both of the others.

### The tests notice when the code is wrong

Each converted component was broken on purpose, one line at a time, and the suite run again.

| | mutants | caught |
| --- | --- | --- |
| Overlay | 11 | 9; the other two change nothing that can be observed |
| `DbSchemaView` | 11, before the fix above | 11, two of them only after a test was added |
| `DataTable` | 15 | 15, three of them only after a test was added |

### The gates, on the finished tree

```
$ pnpm typecheck                   # exit 0, no files read from outside the checkout
$ pnpm lint                        # exit 0
$ pnpm format:check                # exit 0
$ pnpm test                        Test Files  29 passed (29)   Tests  341 passed (341)
$ pnpm build                       react compiler: 29 functions compiled, files refused: 0
```

There were 271 tests in 22 files, and 25 compiled functions. `COMPILER_EXCEPTIONS` is still
empty, and no `eslint-disable` or `"use no memo"` was added.

### End to end

```
$ .claude/scripts/e2e-gate.sh
2fa437c, before            29 passed (25.5s)
1625ea2, overlay           29 passed
f305463, schema tree       29 passed (23.2s)
7b02457, one write         29 passed (23.4s)
383ae9c, data grid         29 passed (23.2s)
78ffebc, five times over   145 passed (1.9m)
```

### Bundle size

| gzipped | before | after | budget | left |
| --- | --- | --- | --- | --- |
| initial load | 267.08 kB | **268.89 kB** | 275 | 6.11 |
| total shipped | 479.70 kB | **482.72 kB** | 490 | 7.28 |

The growth is the memoisation the compiler adds to code it used to skip. No budget was raised.

### One write for each action, in a real browser

The development server, under `StrictMode`, in headless Chromium against the live database:
switch tables, log in, insert a row, edit two cells of it, delete it, run a query. The row was
the script's own.

| Action | Before | After |
| --- | --- | --- |
| Insert a row | 1 POST, 1 audit POST | 1 POST, 1 audit POST |
| Submit two staged edits | 4 PATCH, 4 audit POST | **2 PATCH, 2 audit POST** |
| Submit one delete | 2 DELETE, 2 audit POST | **1 DELETE, 1 audit POST** |

In the production build, every request in all 16 steps is the same before and after. No build
logged a warning or an error. The first ten `actor_id`s were 1 to 10 afterwards.

### Screenshots, compared pixel by pixel

Both production builds, in the same browser: the landing page, the schema tree with two tables
open, a search, a discovery overlay, the grid with a staged edit and a staged delete, and the
whole page with the edit card. **No pixel differs in any of the six.** The two pairs below are
therefore identical images. The script now waits a second after logging in, so these do not
depend on the click described above.

<figure>
<img src="assets/16-before-editing.png">
<figcaption>Before: one edit and one delete staged.</figcaption>
</figure>

<figure>
<img src="assets/16-after-editing.png">
<figcaption>After: the same.</figcaption>
</figure>

<figure>
<img src="assets/16-before-overlay.png">
<figcaption>Before: a discovery overlay.</figcaption>
</figure>

<figure>
<img src="assets/16-after-overlay.png">
<figcaption>After: the same.</figcaption>
</figure>

### What did change

Three faults in the grid, each reproduced on the class by a test before it was removed:

- **A deleted row came back** if anything re-rendered the grid before the refresh arrived. In
  the same way, a row whose primary key had been edited changed id, and lost its staged change.
- **A write that finished after a table switch was put down to the wrong table.** The audit
  row for a change to `actor` said `film`, and the change stayed listed as not submitted. After
  a database switch, the audit row went to the other database's server.
- **Deleting `actor` 2 took `film` 2 off the screen** if the switch to `film` came first. Only
  the display was wrong; the right row was deleted.

And three smaller differences:

- **Search results follow the schema.** Logging in while a search is open now updates the
  results. The class kept the old ones until the next keystroke.
- **Foreign keys come back with a database that was already read.** The class cleared them just
  after reading them. Only a deployment with two databases can show this.
- **A column dragged wider stays wide** when something unrelated re-renders the grid. It used
  to snap back, because the class built the column list again each time. The compiler reuses it.

### Not verified

- **No browser but Chromium was used**, and no screen reader.
- **The database-switching tests use a fake server.** `config.json` names one database, and a
  second was not set up.
- **GitHub Actions has not run.**

### Found, and not fixed

These behave as they did in the classes:

- A message in the edit card can disappear early, because the timer of the message before it is
  not cancelled.
- Going straight from one database to a link into another loses the table that the link names.
- Staged changes are stored by table name only, so two databases with an `actor` table share
  them.
- `react-hooks/set-state-in-effect` still has its eight sites. It does not recognise a
  reducer's `dispatch`, so it does not count five more: three in `Circles.tsx` and two in
  `DbSchema.tsx`. `eslint.config.js` names them.
- Opening a shared link asks for ten unfiltered rows first, and then for the query. The first
  answer is thrown away.

## What the plan got wrong

- **Its schema tree failed the database-switch test**, and had the click regression above. It
  told the parent everything in the same commit.
- **Its grid failed two tests.** It wrote the audit row with the session from the time of the
  Submit rather than the current one, and it cancelled the previous message's timer, which the
  class does not.
- **It proposed moving the grid's reducer to a file of its own**, with unit tests. That was left
  out: the same cases are tested through the real grid.
- **It did not foresee slower first loads in tests.** Three test files now import the grid and
  the query builder before they start. Without that, one of them failed 10 runs in 10 with two
  suites running at once.
