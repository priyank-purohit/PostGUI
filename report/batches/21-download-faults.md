---
batch: 21
name: Downloads and filters say what they mean
phase: E — Follow-up
status: complete
commits: d4e5cd9, 8558fe1, 80ad5e4, b6a0324, 6ef7c8d, 06b2439, f156896, 7942149, a3bb464, 4048f7b, 122a1f3
---

## Purpose

A check of every download option found nine faults. Ordinary files were right, up to 51,805
rows. Two of the faults gave wrong data without a word.

| | Fault | In version 1 |
| --- | --- | --- |
| 1 | A batch asked for while another was loading was saved with the other one's rows | no |
| 2 | `&`, `#`, `;`, `+`, `%`, quotes and backslashes in a filter gave an error or wrong rows | yes |
| 3 | The column to copy changed by itself with the table, or when a column was hidden | no |
| 4 | FASTA stayed selected without a sequence column, and saved `undefined` as sequences | no |
| 5 | `Next` went past the end; the batch position survived a change of table | yes |
| 6 | Rows were left out when the estimated total was too low | yes |
| 7 | "Copy unique values only" kept duplicates in array columns | yes |
| 8 | `limit=5` inside a filter value was rewritten in batch requests and file names | yes |
| 9 | XML with `]]>` or a control character could not be opened | not checked |

"In version 1" comes from reading `master`, not from running it.

## Work summary

- `src/api/queries.ts`: a row request is remembered by its address, token, kind of count and
  range. It was the address alone, so two batches shared an answer. `queryRowBatch` is new.
- `src/components/Downloads.tsx`: one export at a time. The column is remembered by name. The
  batch position is one number, held at the last batch with rows and reset with the table or
  query. An estimate is written with `~` and never cuts a request short. A batch is named after
  the rows it holds. The pane has no effects left.
- `src/utils/queryRules.ts`: values and column names are quoted and escaped the way PostgREST
  reads them, and the filter is encoded once.
- `src/utils/exportFormats.ts`: file names are decoded first, unique values are compared by what
  would be copied, and XML is escaped, or refused with a message that names the column.

A person will notice that a second press on Download is ignored while the first one runs, and
that some tables that gave a broken XML file now give a message.

## Testing proof

Each fault has a test that failed before its fix. On the merged code:

```
typecheck, lint, format:check     clean
pnpm test           31 files, 428 passed (352 before)
pnpm build          29 functions compiled, 0 refused; 269.66 / 275 kB, 484.40 / 490 kB gzip
e2e-gate.sh         44 passed (33 before)
```

The same steps in a browser, before and after:

```
rental, Download, Next, Download, slow server
  before   1 request; both files start at row id 2
  after    0-9999 and 10000-19999; the second file starts at row id 10006
rental at 30,000, then film, Download
  before   HTTP 416, no file
  after    1,000 rows
estimate forced to 48,000 for 51,805 rows, every batch
  before   48,000 rows saved
  after    51,805, all different
city != A&B, x#y (600 rows match)
  before   HTTP 400, and a file with no rows
  after    600 rows on screen and in the file
```

542 filters were compared with plain SQL on a separate, temporary database. 156 were wrong
before. Now 533 match, the database itself refuses 4, and 5 differ on purpose: a value typed with
its own quotes in `<`, `>` or a regular expression still means the text without them.

![Before: film, after rental was at 30,000](assets/21-before-batch-panel.png)

![After: it starts again at the first batch](assets/21-after-batch-panel.png)

![Before: a filter on A&B fails](assets/21-before-filter.png)

![After: the same filter](assets/21-after-filter.png)

**Open, and more serious than the nine:** `primaryKeyAsUrlParam` in `src/components/DataTable.tsx`
builds the address of an edit or a delete without quoting or encoding the key. A text key `A+B` is
read as `A B`, so the change could reach another row. Found by reading; no write was tried. Batch 22
proved it and batch 23 fixed it.

**Also open:** very large numbers lose digits when they are read. A delimiter of `.` or `"` gives a
broken file. A server whose `db-max-rows` is below the batch size returns short batches, and the
pane does not say so. `src/router.databases.test.tsx` can fail on a heavily loaded machine; it did
so before this batch too.

**Not verified:** FASTA against a real sequence database, browsers other than Chromium, and tables
above 2.5 million rows outside a unit test.
