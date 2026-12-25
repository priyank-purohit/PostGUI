---
batch: 22
name: Instruction files and an impatient test
phase: E — Follow-up
status: complete
commits: 5445dd0, 30bebc6
---

## Purpose

Two loose ends from batches 20 and 21, and a check on the fault batch 21 left open.

- `CLAUDE.md` and the browser-test skill file still described the code as it was before
  TypeScript 7 and the download fixes. Both are read at the start of every session, so a wrong
  statement there is acted on.
- `src/router.databases.test.tsx` failed now and then on a busy machine. GitHub's runners are
  slower than the laptop it was written on, so it could have failed there for no reason.
- Batch 21 found, by reading, that an edit or a delete could reach the wrong row. Nobody had
  tried it.

## Work summary

**Instruction files.** Every count, version, size, file name and command in both files was checked
against the code. About twenty statements in `CLAUDE.md` were wrong. The main ones:

| Statement | Was | Is |
| --- | --- | --- |
| TypeScript | held below 6.1 | two versions, 7 for `tsc` and 6 for the linter |
| Unit tests | 30 files, 352 | 31 files, 428 |
| End-to-end tests | 33 | 44 |
| `set-state-in-effect` sites | eight in five files | seven in four |
| Initial load, gzipped | 269.14 kB | 269.66 kB |

Short notes were added for what batches 20 and 21 taught: what belongs in the row cache key, that a
composed filter is already encoded, how a batch ends, and the three places XML output differs from
2019. The rules on branches, pushing, the shared database and browsers are unchanged.

**The test.** The fault was in the test. Its first step renders the whole application with nothing
warmed up and waits for a grid cell, under the default limit of one second. That takes 0.3 s on an
idle laptop and up to 1.6 s at background priority. Each step now has ten seconds and the whole test
thirty. No assertion changed, and there are no retries.

An ordering fault in the application was looked for and not found: 480 runs with random delays on
every request and timer all ended in the right state.

## Testing proof

### The test, before and after

The old and the new file, four copies of each at once, all at macOS background priority, twice:

```
old   8 of 8 failed   TestingLibraryElementError: Unable to find role="gridcell" and name "PENELOPE"
new   8 of 8 passed
```

| Longer runs | Before | After |
| --- | --- | --- |
| This file, background priority, 4 copies | 20 of 20 failed | 0 of 20 |
| Whole suite, 36 busy loops on 18 cores | 10 of 10 failed | 0 of 10 |

It still catches what it exists for. With `DbSchema` made to announce a schema in the commit that
`Screen` clears, it failed 5 times out of 5, at the step back to the first database.

### The merged code

```
$ pnpm typecheck       exit 0
$ pnpm lint            exit 0
$ pnpm format:check    exit 0
$ pnpm test            Test Files  31 passed (31)   Tests  428 passed (428)
$ pnpm build           29 functions compiled, 0 refused; 269.66 kB initial, 484.40 kB total
```

The end-to-end suite was not run: no application code changed, and the bundle sizes are the same.

### Confirmed: an edit or a delete can reach the wrong row

This was still open when the batch ended. Batch 23 fixed it.

Tried in a browser, on a separate, temporary database. The stock of `A+B` was changed to 999:

```
PATCH /parts_edit?and=(part_code.eq.A+B)   {"stock":999}
200   [{"part_code":"A B","which_row":"Row 2 - key has a SPACE","stock":999}]
```

![The change, before it is submitted: A+B has 999](assets/22-wrong-row-before-submit.png)

![After: A+B is 100 again, and A B has the 999](assets/22-wrong-row-after-submit.png)

- **There is no error**, and the change log records the row that was picked, not the one that changed.
  A delete does the same.
- **`+` is one case of several.** `primaryKeyAsUrlParam` neither quotes nor encodes the key. A key with
  a closing bracket, such as `Bolt (M6)`, can never be edited. In a two-column key one delete removed
  two other rows.
- **A separate fault has the same effect.** A `bigint` key above 9007199254740992 is rounded when the
  browser reads it, so encoding the address will not help.
- Ordinary keys work. Version 1 builds the same address; it was read, not run.

**Not verified:** the test on a real GitHub runner. Under a load about 25 times slower than an idle
machine, three other test files reach the default five-second limit; they were left alone.
