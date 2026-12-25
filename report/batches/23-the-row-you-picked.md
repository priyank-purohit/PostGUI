---
batch: 23
name: An edit or a delete reaches the row you picked
phase: E — Follow-up
status: complete
commits: bd040aa, 405219e, 747198b, 4faac02, 85cff99, ba088ea, 4671cff, f56e5a3, a24ed63, a766ad5, 09bace5, 29dfc80
---

## Purpose

Batch 22 proved that an edit or a delete could reach the wrong row without an error. A second,
separate check on the unfixed build found four faults:

| | Fault | Example |
| --- | --- | --- |
| 1 | The key was not quoted or encoded in the address | an edit of `A+B` changed `A B` |
| 2 | The database's answer was not read | nothing changed, no message, and the change log said it had |
| 3 | Long number keys are rounded by the browser | an edit of `...993` changed `...992` |
| 4 | All the changes to one row were sent at once | an edit was lost if the row's key changed first |

## Work summary

- **The address** (`src/utils/queryRules.ts`, `src/components/DataTable.tsx`): `buildKeyFilterParam`
  uses the same quoting as the query builder's filters. `primaryKeyAsUrlParam` is gone.
- **The answer** (`DataTable.tsx`, `src/api/messages.ts`): if no row changed, or a different one did,
  the user is told, and the change stays in the edit card under "Not done as asked". The change log
  records only what happened.
- **A limit of one row** (`src/api/client.ts`): each write asks PostgREST to refuse if it would reach a
  second row. Version 12.2 and later do so. Version 12.0 rejects the request itself, so it is
  sent once more without the limit. Older versions ignore it.
- **Order** (`DataTable.tsx`): for one row, ordinary edits go first, then edits of its key, then the
  delete. Different rows do not wait for each other.
- **Locked rows** (`DataTable.tsx`, `EditCard.tsx`): a row cannot be edited or deleted when its key is a
  number the browser may have rounded, or when another row on screen shows the same key. The card says
  why. Other rows in the table work as before.
- **Table names** (`RightPane.tsx`, `NewRow.tsx`): these are encoded too. A `#` in a name made the
  application read, and insert into, a different table.
- **Messages** (`DataTable.tsx`): each one turned into "Unknown error" while it faded out, and an earlier
  message could take a later one away. Both were older faults.

## Testing proof

### In a browser, against a temporary database

Each case was judged by what PostgreSQL held afterwards. 33 kinds of key, each edited and deleted:

| | Before | After |
| --- | --- | --- |
| Right row changed | 18 | **66** |
| Wrong row, or several | 28 | 0 |
| Nothing changed, and no message | 8 | 0 |
| Error shown, nothing changed | 12 | 0 |

The same edit of `A+B`, from 100 to 999:

```
before  PATCH /c_part?and=(code.eq.A+B)            200 [{"code":"A B", ... "qty":999}]
after   PATCH /c_part?and=(code.eq.%22A%2BB%22)    200 [{"code":"A+B", ... "qty":999}]
```

![Before: A+B still has 100, and A B has the 999](assets/23-plus-key-before.png)

![After: A+B has the 999, and A B is untouched](assets/23-plus-key-after.png)

A row that somebody else deleted before Submit. This used to look like a success:

![After: the change stays in the card, with the reason](assets/23-no-row-message.png)

Two keys that differ only in their last digit, `...992` and `...993`:

![Before: one row is drawn twice, and the other is missing](assets/23-number-key-before.png)

![After: both rows are shown and locked, and row 7 can be edited](assets/23-number-key-after.png)

A separate script, written during review, ran eight more cases: several rows in one Submit, a key
edited together with another column, two-column keys, "select all" beside locked rows, and a second
Submit after a miss. In all eight the database and the change log were right.

### Tests that fail without the fix

| Fix removed | Tests that fail |
| --- | --- |
| The new address | 30 |
| Reading the answer | 7 |
| The limit of one row | 5 |
| The order of changes | 5 |
| Locked rows | 15 |
| Table names | 2 |
| Messages | 1 for each of the two faults |
| Everything | the new end-to-end test |

### The merged code

```
$ pnpm typecheck       exit 0
$ pnpm lint            exit 0
$ pnpm format:check    exit 0
$ pnpm test            Test Files  32 passed (32)   Tests  558 passed (558)
$ pnpm build           29 functions compiled, 0 refused; 270.51 kB initial, 487.03 kB total
$ e2e-gate.sh --repeat-each=5    225 passed (45 tests, five times)
```

### Still open

- **One way to the wrong row remains, and it is rare.** A decimal key with more digits than a browser
  keeps can arrive looking short: `1.00000000000000000001` arrives as `1`. If the row whose key really
  is `1` exists and is not on screen, it gets the change. Closing this means reading keys as text.
- **A trigger that marks a row as deleted and cancels the delete** now gives "Nothing was deleted", and
  nothing is logged. The database reports no deleted row, so the application cannot tell.
- **Some safe rows are locked too:** `double precision` keys of 16 or 17 digits, and whole numbers above
  9007199254740991 that happen to be exact.
- **After a key cell is edited**, further edits of that row cannot be made until Submit. This is older
  than the batch and was left alone.

**Not verified:** PostgREST older than version 9. The accessibility scan does not open a table with
locked rows.
