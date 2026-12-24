---
batch: 17
name: Four display faults
phase: E — Follow-up
status: complete
commits: 3858d18, c5c1ae6
---

## Purpose

Recording videos of the main features turned up places where the screen said something wrong or
nothing at all. Four are fixed here:

1. What you type in the search field was invisible while the field's hint was open.
2. A query that matches nothing said "Displaying NaN rows".
3. The estimated total was shown as if it had been counted: "Displaying 6 of 10 rows" for a
   query that six rows match.
4. Clearing a search from the schema tree left the old word in the search field.

A fifth, the "Incomplete query" message when there are no filters, was left alone by decision.

## Work summary

- **Search colour** (`src/components/Navigation.tsx`). The field is white while its hint is
  open. Batch 11 had set its text to white for the indigo bar, in both states. It is dark now
  while the field is white.
- **Clearing** (`src/components/Navigation.tsx`, `src/components/Screen.tsx`). `Screen` now
  passes the search term to the app bar. The field empties when the term is cleared or the
  database changes, and a keystroke still waiting is dropped, so the old search cannot return.
- **Row count** (`src/components/RightPane.tsx`, `src/components/RightPaneChips.tsx`). The number
  shown is the number of rows received. An empty answer from PostgREST has no range in it
  (`*/1`), which the old arithmetic turned into NaN.
- **Estimated total** (same files). It is written with a `~` unless "Get exact row count" was on
  for that request. Exact counts are still only made when asked for, because they can be slow.

## Testing proof

### The tests failed first

Against the old code, 8 of the new unit tests failed and the 14 others in those two files passed:

```
× draws dark text while the hint has the field on white, and the bar's own colour otherwise
× empties when the search is cleared somewhere else
× does not bring the old search back from a keystroke that was still waiting
× empties when the database changes before the first search has run
× marks an estimated total as one
× says 0 rows when nothing matches (*/1)
× says 0 rows when nothing matches (*/0)
× says 0 rows when nothing matches (*/*)
```

Three browser tests failed too: the accessibility scan with the search hint open, the preview's
row count, and the row-count journey. That last one was then rewritten, because its check for 0
rows could pass before the answer arrived. The test for clearing the search was added with the
fix, so in the browser its "before" is the screenshot below, not a failing run.

### After

```
pnpm typecheck      clean
pnpm lint           clean
pnpm test           Test Files  30 passed (30)    Tests  351 passed (351)
pnpm build          29 functions compiled, files refused: 0
                    initial 269.14 kB gzip (budget 275), total 482.98 kB (budget 490)
e2e-gate.sh         32 passed
e2e-gate.sh --repeat-each=5     160 passed
```

The same script, run against both builds:

| | before | after |
| --- | --- | --- |
| no matches | Displaying NaN rows | Displaying 0 rows |
| six matches, estimated | Displaying 6 of 10 rows | Displaying 6 of ~10 rows |
| search text, hint open | `rgb(255, 255, 255)` | `rgba(0, 0, 0, 0.87)` |
| field after clearing the search | `actor` | empty |

### Screenshots

Typing "actor", before and after:

![Before: the search field is white and looks empty](assets/17-before-search.png)

![After: the search field shows the word actor](assets/17-after-search.png)

After pressing the X on "Searching: actor", before and after:

![Before: the field still says actor](assets/17-before-cleared.png)

![After: the field is empty](assets/17-after-cleared.png)

No matches, before and after:

![Before: Displaying NaN rows](assets/17-before-empty.png)

![After: Displaying 0 rows](assets/17-after-empty.png)

An estimated total, before and after:

![Before: Displaying 6 of 10 rows](assets/17-before-estimate.png)

![After: Displaying 6 of ~10 rows](assets/17-after-estimate.png)

### Not changed

The download card's batch ranges still use the total they are given, estimate or not, and do not
mark it.
