---
batch: 8
name: Export and downloads rewrite
phase: C — Features
status: complete
commits: f5bbf15, f752020, 0eb70c3, d72557b
---

## Purpose

`src/components/Downloads.js` was the largest file in the repository at 1,266 lines and
held **235 of the 874 remaining lint warnings** — the biggest single block left. It
implemented CSV, JSON and XML export through three 2019 dependencies plus a hand-rolled
Web Worker, and none of it was covered by a test.

Two of those dependencies were load-bearing in a way nothing else in the tree was.
`json2csv` 5 reached the browser only through a hand-written `resolve.alias` in
`vite.config.ts`: its `module` entry imports the node builtins `stream` and `os` and runs
`var Transform = stream.Transform` at module scope, so Vite — which, unlike webpack 4,
does not polyfill node builtins — would have broken CSV export the moment `Downloads.js`
was imported. Batch 2 pinned it to the UMD file webpack had been resolving and wrote
*"json2csv, and node-builtin polyfills generally, are a live hazard → batch 8."*

This batch replaces all of it with code this repository owns, and the point of the work is
that the bytes did not change. A person with a spreadsheet saved from PostGUI in 2019
should get the same file today.

## Work summary

### Dependencies

| | from | to |
| --- | --- | --- |
| CSV | `json2csv` **5.0.7** (via a `resolve.alias` to its UMD build) | `src/utils/exportFormats.ts` |
| XML | `js2xmlparser` **4.0.2** (+ `xmlcreate`) | `src/utils/exportFormats.ts` |
| file save | `downloadjs` **1.4.7** | `src/utils/download.ts` |
| clipboard | `document.execCommand("copy")` + `react-copy-to-clipboard` **5.1.1** (declared, never imported) | `navigator.clipboard.writeText` |
| worker | `src/components/WebWorker.js`, 47 lines | deleted — see §5 |
| Vite workaround | `resolve.alias: { json2csv: "json2csv/dist/json2csv.umd.js" }` | none; `vite.config.ts` has no `resolve` block |

```
$ grep -cE "json2csv|js2xmlparser|downloadjs|react-copy-to-clipboard" pnpm-lock.yaml
0
$ grep -n "resolve" vite.config.ts
57:    // 127.0.0.1 explicitly: Vite's default host resolves to ::1 first, …
```

**A correction to the brief.** It asked to *"replace `react-copy-to-clipboard` with
`navigator.clipboard`"*. There was nothing to replace: the package has been declared in
`package.json` and imported by no file in `src/` since 2019 — batch 2 noticed and left it.
The clipboard code that actually shipped was `document.execCommand("copy")` behind a
`document.oncopy` handler, in two places. `Downloads` is on `navigator.clipboard` now.
`HistoryPane.tsx`'s share-link button is not, deliberately; see §12.

The brief also said to drop `dot`. Batch 7 already had.

### `src/utils/exportFormats.ts` — what a document *is*

217 lines of code, 181 of comment. Five generators and two pure functions:
`delimitedChunks`, `jsonChunks`, `xmlChunks`, `fastaChunks`, `columnValues`,
`exportFileName`.

Every one of them **yields one string per row rather than returning a document**. The old
code built exactly one string per export — `json2csv.parse(rows)`, `js2xmlparser.parse(…)`,
`JSON.stringify(rows)` — and handed it to `downloadjs`, which copied it into a `Blob`; peak
memory was two full copies of the document, and the document for the 250,000-row batch the
UI offers is not small. `blobFromChunks` pulls the generator through a `ReadableStream`, so
what JavaScript holds at once is one row.

The generators reproduce `json2csv` and `js2xmlparser` **exactly**, and the quirks are the
substantive part of the work because none of them is what a fresh implementation would do:

| | |
| --- | --- |
| every string cell is quoted | `"PENELOPE"`, not `PENELOPE`, whether or not it contains the delimiter |
| `null` is not quoted, it is *nothing* | `a,,b` for a null, `a,"",b` for an empty string — the two stay distinguishable |
| arrays and objects are JSON, then quoted as a string | `["Trailers"]` → `"[""Trailers""]"` |
| a row whose every exported cell is null is dropped | `processRow` returned `undefined` and `processData` filtered it |
| line endings are `\n`, with none at the end | `json2csv` defaults `eol` to `os.EOL`; the `os` shim in the browser bundle defines `'\n'` |
| XML escapes `&` and `<` — and not `>` | `&lt;BOB>` is what shipped, and a bare `>` is legal XML |
| XML renders `null` as the *text* `null` | not an empty element, not an omitted one |
| an empty string is `<f/>`, an empty array is no element at all | `useSelfClosingTagIfEmpty` was on |
| the XML declaration uses single quotes | `<?xml version='1.0'?>`, from `xmlcreate` |
| FASTA and the column copy stringify with `+`'s rules | a `text[]` header field is `Trailers,Deleted Scenes`; a `jsonb` one is `[object Object]` |

`concatText` exists because `String(value)` on a value that might be an object is exactly
what `@typescript-eslint/no-base-to-string` is for, and the rule is right: reproducing
`"[object Object]"` has to be a decision written down, not a coercion left in place.

### `src/utils/download.ts` — getting it out of the page

61 lines of code, 70 of comment: `blobFromChunks`, `textFromChunks`, `saveBlob`,
`copyText`. It is separate from `exportFormats.ts` on purpose — that module is pure and
testable anywhere, this one is three browser APIs that jsdom does not implement faithfully
and that are therefore verified in a browser.

One mechanism in it is not obvious and was found by driving the application rather than by
reading:

> **A generator that throws mid-stream loses its error.** `xmlChunks` throws for a column
> name that cannot be an XML element. That errors the `ReadableStream`, and a `Response`
> whose body errored rejects `.blob()` with a flat `TypeError: Failed to fetch` — which is
> what the downloads pane showed for pagila's `customer_list`, whose `zip code` column has
> a space in it. `blobFromChunks` keeps the thrown value on the side and rethrows it. §8
> has both readings.

`copyText` has **no `document.execCommand` fallback**, and that is the decision:
`execCommand` is deprecated, it is synchronous and blocks on a large copy, and the shape it
was used in here returns `true` in browsers where nothing was copied. `writeText` rejects,
so a failure can be reported — which §7 shows it now is.

### `Downloads.js` → `Downloads.tsx`

1,266 lines of JavaScript became 767 of TypeScript; **1,111 lines of code became 606**, and
comments went 72 → 117. Zero warnings, no `any`, no `as`, no disable directives.

| 2019 | now |
| --- | --- |
| `componentDidUpdate` + `prevProps === this.props` | one `useEffect` keyed on `[table, url]` |
| `createFileName()`, a method that `setState`s its own result, re-run from eight callbacks | `exportFileName(…)` called during render |
| `state.data` / `state.dataFull`, two row sets and a `dataFullStatus` boolean threaded through eight methods | one `rows` local: `batchDownload ? await fetchBatch() : props.data` |
| `JSON.stringify(this.state.data) !== "[]"` as an emptiness test, in twelve places | nothing; the generators handle an empty row set |
| `copyLoading` + `submitLoading` + `submitSuccess` + `submitError` | one `busy` |
| three `this.timer` chains of `setTimeout` | `autoHideDuration` on the `Snackbar` |
| `event.target.id !== "delimiterInput"` guarding the radio group | `isExportFormat(value)`, which is also the narrowing `setFormat` needs |

The emptiness test is worth naming. `JSON.stringify(this.state.data) !== "[]"` serialises
the **entire** row set to a string to find out whether it has any elements, and it ran on
every Download and every Copy, twice per click on some paths. Measured on the 51,805-row
`rental` table in §5: 4.9 ms of pure waste per click, and it would have been 25 ms at the
250,000-row ceiling.

One behaviour change falls out of the lifecycle conversion and is declared rather than
smuggled: the old guard fired on **every** render of the parent grid, because React builds
a fresh props object each time a parent renders. A file name the user had typed was
therefore wiped by a cell edit, a sort or a page change. It now survives until the query or
the table actually changes.

### Three repairs declared, not smuggled

- **A batched CSV download exported the wrong rows.** `downloadTableWithDelimiter(true)` —
  the branch that runs *after* the batch has been fetched — passed `this.state.data`, the
  rows on screen, where every other format passed `this.state.dataFull`. Measured against
  the live 2019 build in §8: a 0–100,000 batch of `rental` produced **25,000 rows**
  instead of 51,805, silently, with a file name saying otherwise.
- **An XML export of a table with an awkward column name did nothing at all.**
  `js2xmlparser` threw; `catch (err) { console.error(err) }` swallowed it. No file, no
  message, a Download button that appears to be broken. §8.
- **The snackbar's own close button did not close it.** `onClose={this.handleRequestClose}`
  pointed at the handler that closes the *column menu*. And `copyLoading` was only cleared
  on success, so a failed copy left the progress indicator running forever.

Two smaller ones: the batch-range arithmetic used `this.props.totalRows` without checking
it was a number, and `Math.trunc(NaN / range) * range` was displayed; and `Math.trunc(null
/ range)` produced a "0 to null of unknown rows" reading. `knownTotalRows` narrows once.

## Testing proof

### 1. All four gates, from a cleared `dist/` and Vite cache

```
$ rm -rf dist node_modules/.vite

$ pnpm typecheck
$ tsc --noEmit
(no output — clean)

$ pnpm test
 Test Files  15 passed (15)
      Tests  185 passed (185)
   Duration  3.20s

$ pnpm lint
✖ 586 problems (0 errors, 586 warnings)

$ pnpm build
dist/assets/index-CKaVEUDG.css     23.77 kB │ gzip:   2.52 kB
dist/assets/index-D6ip5Rfs.js   1,378.78 kB │ gzip: 422.19 kB
✓ built in 1.72s
```

143 tests became 185. The two new files are `src/utils/exportFormats.test.ts` (34) and
`src/utils/download.test.ts` (8).

### 2. Byte-identity, measured rather than asserted

The libraries were kept installed long enough to run both implementations side by side in
node, over rows fetched from the live pagila database. Every comparison is a full string
equality, not a spot check.

```
$ node diff-export.mjs
same  actor10 CSV header                 10 rows      605 chars
same  actor10 JSON                       10 rows    1,077 chars
same  actor10 XML                        10 rows    2,064 chars
same  actor10 CSV no-header              10 rows      555 chars
same  actor10 TSV header                 10 rows      605 chars
same  film3 CSV header                    3 rows    1,143 chars
same  film3 JSON                          3 rows    1,543 chars
same  film3 XML                           3 rows    2,527 chars
same  actorinfo3 CSV header               3 rows    3,922 chars
same  actorinfo3 JSON                     3 rows    3,600 chars
same  actorinfo3 XML                      3 rows    8,087 chars
same  payment5000 CSV header          5,000 rows  285,367 chars
same  payment5000 JSON                5,000 rows  665,295 chars
same  payment5000 XML                 5,000 rows 1,370,336 chars
same  rental-all CSV header          51,805 rows 5,932,567 chars
same  rental-all JSON                51,805 rows 10,906,719 chars
same  rental-all XML                 51,805 rows 19,299,650 chars
same  edge CSV header                     2 rows      239 chars
same  edge JSON                           2 rows      296 chars
same  edge XML                            2 rows      653 chars
same  empty CSV                           0 rows        7 chars
same  empty XML                           0 rows       26 chars

ALL IDENTICAL
```

`film` is there for its `text[]` column and its tsvector; `actor_info` for its `jsonb`
column, which PostgREST describes with a `format` and **no `type`**; `edge` is a synthetic
pair of rows carrying an embedded quote, an embedded comma, an embedded newline, an
embedded tab, a float, a boolean, a null, an empty string, an array, a nested object, and
`R&D <tag> 'q'` for XML's escaping rules.

FASTA, the single-column clipboard copy and the file-name generator have no library behind
them, so they were diffed against **verbatim copies of the 2019 methods** lifted out of
`Downloads.js`:

```
$ node diff-misc.mjs
same  FASTA synthetic
same  FASTA over the edge fixture
same  columnValues across every column of 5 fixtures, unique and not
same  exportFileName over 5 URLs x 5 formats x 3 delimiters x header x batch (300 cases)

ALL IDENTICAL
```

`exportFormats.test.ts` is what survives the dependencies. Each of the quirks in the table
above is a test with the expected string written out as a literal:

```
 ✓ delimitedChunks > quotes the header and every string cell, always
 ✓ delimitedChunks > writes null as an empty field and an empty string as a quoted one
 ✓ delimitedChunks > JSON-encodes arrays and objects, then quotes them as strings
 ✓ delimitedChunks > drops a row whose every exported column is null
 ✓ jsonChunks > is JSON.stringify of the array, assembled a row at a time
 ✓ xmlChunks > escapes & and < in text, and deliberately leaves > and quotes alone
 ✓ xmlChunks > writes null as the text `null`, and an empty string as a self-closing element
 ✓ xmlChunks > renders an empty array as no element at all
 ✓ columnValues > does not escape a quote inside a value
 ✓ exportFileName > collapses a long filter to (vals) and an `in` list to (in-vals)
 …34 passed
```

### 3. The same thing, end to end, from the production build

Batch 2's floor was a 608-byte CSV blob captured from `pnpm build` + `pnpm preview`. This
is that measurement repeated, against `dist/assets/index-D6ip5Rfs.js`, with
`URL.createObjectURL` instrumented to capture the blob and `HTMLAnchorElement.click`
neutered because the sandbox blocks a page-initiated download:

```text
bundle: http://127.0.0.1:8771/assets/index-D6ip5Rfs.js

actor-limit-10-header.csv  605 B  text/csv          sha256 efc880d5…67249123
actor-limit-10.json      1,077 B  application/json  sha256 3d0dd1a8…55977d6e
actor-limit-10.xml       2,064 B  application/xml   sha256 2e4ad641…bd98612f

"actor_id","first_name","last_name","last_update"
1,"PENELOPE","GUINESS","2024-09-30T17:32:40.627694+00:00"
3,"ED","CHASE","2026-07-01T14:47:47.440506+00:00"
4,"JENNIFER",…
```

Those three hashes are the hashes of the files `json2csv` and `js2xmlparser` wrote in §2:

```
$ shasum -a 256 old/actor10-comma-header.csv old/actor10.json.txt old/actor10.xml
efc880d50454a9849a9cacf14987fc7f6ae3d1cccac2b7cc91f883f167249123  old/actor10-comma-header.csv
3d0dd1a89de942a0dd1d4a4ec6dd333d58969886f9c5c20cee159eff55977d6e  old/actor10.json.txt
2e4ad6417eb75bc7592ae9865cda23bd91c705c32cc4c04c6c30a57dbd98612f  old/actor10.xml
```

**605 bytes, not batch 2's 608.** The difference is the database, not the code: pagila's
`actor.last_update` values are randomised on each `backend.sh reset`, and three of the ten
timestamps in this seeding are one character shorter. The old implementation, run against
*this* database in a browser at commit `2c7551e`, also produces 605 bytes with the same
hash — §8's before/after table.

### 4. The chunking path: 51,805 rows through a `Range` header

`rental` submitted with "Get exact row count", then Batch download at 100K — so `limit=` is
raised to the ceiling and a `Range` header asks for one window of it. Production build.

```text
request: GET http://localhost:3001/rental?limit=2500000
         Prefer: count=exact
         Range: 0-99999

rental-limit-2500000-range-0-100000-header.csv   5,932,567 B  51,805 rows
rental-limit-2500000-range-0-100000.json        10,906,719 B  51,805 rows
rental-limit-2500000-range-0-100000.xml         19,299,650 B  51,805 rows
```

```
$ shasum -a 256 old/rental-all-comma-header.csv old/rental-all.json.txt old/rental-all.xml
dbcf5ad7ebae26b054b60f8fd05bb6402801ecb408ebd968bfe8eca326f62d2c  old/rental-all-comma-header.csv
64ce0726a2c7790e0fc458eff41e06537040f7774dfecae77804261f5fe0c699  old/rental-all.json.txt
298496a57f1adec1b5a1cc81a34dde8b768b7d7f5a4d49da8ddd10771f32734b  old/rental-all.xml
```

All three match the browser's blobs exactly. The whole operation — GET, Zod parse, generate,
stream into a blob — took **448 ms** for 5.9 MB.

The request is a **GET**, and stays one. PostgREST 11 made `Range` conformant with RFC 9110
and honours it only on GET; `fetchRows` defaults to GET, which is why the batch download
still works at v16.3. The note is on `fetchBatch` in `Downloads.tsx`.

<figure>
<img src="assets/08-after-02-batch-options.png">
<figcaption>The batch controls on <code>rental</code>, with an exact count. "0 to 100,000
of 51,805 rows", and the file name carries the range.</figcaption>
</figure>

### 5. The worker: measured, then deleted

The brief said *"replace `WebWorker.js` with a standard module worker, or remove the worker
entirely if the payload no longer justifies it. Measure before deciding."*

**It was already dead, and had never been alive.** Every call site in `Downloads.js` was
commented out — the `import`, the `new Worker(...)`, and all three `postMessage` blocks.
The file itself could not have been imported: it defines `workercod` and then calls
`workercode.toString()`, which is a `ReferenceError` at module scope. Its XML branch called
`self.importScripts("js2xmlparser")` on a bare package name, which is not a URL a worker
can load. It contributed 53 lint warnings and nothing else.

So the question is whether to build one. Measured in the real browser, against the real
module, on the real data — `import("/src/utils/exportFormats.ts")` from the running page,
`rental` fetched from PostgREST:

| 51,805 rows | ms |
| --- | --- |
| CSV generate | 23.7 |
| JSON generate | 7.7 |
| XML generate | 67.6 |
| `structuredClone` of the rows (one way) | 23.0 |
| **`postMessage` to a worker and back** | **17.7** |
| `blobFromChunks` (stream → Blob) | 160.5 |
| `JSON.stringify(rows).length` — the 2019 emptiness test | 4.9 |

And at the ceiling the UI actually offers, five copies of `rental` — 259,025 rows, more
than the 250K button:

| 259,025 rows | ms |
| --- | --- |
| CSV generate | 71 |
| JSON generate | 40 |
| XML generate | 342 |
| **`postMessage` to a worker and back** | **27** |
| `blobFromChunks` (stream → Blob) | 688 |

**Decision: no worker.** Shipping the rows to one costs 27 ms; generating the CSV for them
costs 71 ms. A worker would move about 44 ms of a ~1-second operation off the main thread,
and the second-largest cost in that operation — 688 ms of blob assembly — is already off
it, because `Response.blob()` is the browser's work, not JavaScript's. Only XML at 342 ms
is large enough to be worth a thought, and it is the least-used of the three formats. The
honest version of "use a worker" here is "do not build the document in one string", which
is what the generators do.

(Measured on `HeadlessChrome/151`, 18 cores. `hardwareConcurrency` does not enter into it:
the comparison is transfer cost against work, and both are single-threaded.)

### 6. The pane did not change — pixel for pixel

The strongest evidence that a rewrite is safe is that nobody can see it. The pre-batch
commit `2c7551e` was checked out into a git worktree, installed, and served on port 8772
alongside the new one, against the same backend and the same database.

<figure>
<img src="assets/08-before-01-pane.png">
<figcaption>Before — <code>2c7551e</code>, <code>json2csv</code> and
<code>js2xmlparser</code> in the bundle, on port 8772.</figcaption>
</figure>

<figure>
<img src="assets/08-after-01-pane.png">
<figcaption>After — this batch, on port 8771. The file name
<code>actor-limit-10-header.csv</code> is generated by different code and comes out the
same.</figcaption>
</figure>

```
$ shasum .claude/screenshots/08-exports/{before,after}-02-downloads-default.png
f7cb7f48f397842be28f49dedf20c5690a77ac09  …/before-02-downloads-default.png
f7cb7f48f397842be28f49dedf20c5690a77ac09  …/after-02-downloads-default.png
```

**Identical PNGs.** Not similar — the same 120,175 bytes.

### 7. Every affordance, exercised

<figure>
<img src="assets/08-after-03-column-menu.png">
<figcaption>"Copy single column values" with the column picker open. Download is disabled
for this format and Copy is enabled, which is the 2019 rule.</figcaption>
</figure>

<figure>
<img src="assets/08-after-04-copied.png">
<figcaption>A JSON copy reporting itself. In 2019 only the single-column copy showed a
snackbar; JSON and XML copied in silence. (The 2,500 ms auto-hide was suppressed for the
screenshot — the snackbar is the component's own, unmodified.)</figcaption>
</figure>

<figure>
<img src="assets/08-after-05-in-progress.png">
<figcaption>A batch download in flight, with PostgREST's response delayed in the page so
the state could be photographed. The progress indicator replaces the divider above the
buttons, exactly as it did.</figcaption>
</figure>

<figure>
<img src="assets/08-after-06-production-batch.png">
<figcaption>The production build, after the 51,805-row XML batch of §4.</figcaption>
</figure>

What the clipboard actually receives, captured by replacing `navigator.clipboard.writeText`
with a recorder — the sandbox denies clipboard-write, which is itself checked below:

```text
single column, actor.last_name
  GUINESS,CHASE,DAVIS,LOLLOBRIGIDA,NICHOLSON,MOSTEL,JOHANSSON,SWANK,GABLE,CAGE   snackbar "Copied!"

single column, film.special_features  (a text[] column)
  Commentaries,"Commentaries,Deleted Scenes","Behind the Scenes","Deleted Scenes",…

JSON   1,077 chars  [{"actor_id":1,"first_name":"PENELOPE",…             snackbar "Copied!"
XML    2,064 chars  <?xml version='1.0'?>\n<actor>\n    <actor>…        snackbar "Copied!"
```

With the *real* clipboard — headless Chrome grants no `clipboard-write` permission — the
failure is reported rather than swallowed:

```text
navigator.permissions.query({name:"clipboard-write"})  ->  "prompt"
navigator.clipboard.writeText(…)  ->  NotAllowedError: Write permission denied.
snackbar: "Error copying data ..."
```

And the snackbar's close button closes the snackbar, which it did not before:

```text
{ snackbarBeforeClose: true, snackbarAfterClose: false }
```

Also walked, with no new console output and no visual change: five tables in sequence
(`actor`, `customer`, `film_actor`, `actor_info`, `staff`) exported in all three formats;
the landing route `/`, which selects `film` and therefore exercises the `text[]` and
tsvector columns; all four batch sizes; both range arrows, twice each, with and without an
exact count; headers off; a tab delimiter, which produces `.tsv`
(`text/tab-separated-values`); and Reset.

### 8. The three defects, both readings

Each was measured twice: once against the pre-batch build running on port 8772, once
against this one.

**A batched CSV exported the rows on screen.** `rental`, exact count, batch 0–100,000:

| | rows in the file | bytes |
| --- | --- | --- |
| before — CSV | **25,000** | 2,683,785 |
| before — JSON | 51,805 | 10,906,719 |
| before — XML | 51,805 | 19,299,650 |
| after — CSV | **51,805** | 5,932,567 |
| after — JSON | 51,805 | 10,906,719 |
| after — XML | 51,805 | 19,299,650 |

The file was named `rental-limit-2500000-range-0-100000-header.csv` in both cases.

**XML export of `customer_list` did nothing.** The view has a column called `zip code`.

```text
before (2c7551e):
  blobs created: 0
  snackbar:      none
  console:       [error] Error: in XML document > element "customer_list" > element
                 "customer_list": element name "zip code" should not contain characters
                 not allowed in XML names

after:
  blobs created: 0
  snackbar:      "zip code" cannot be an XML element name, so this table cannot be
                 exported as XML.
```

<figure>
<img src="assets/08-after-07-xml-name-error.png">
<figcaption><code>customer_list</code> as XML. CSV and JSON of the same table are
unaffected and still export — <code>"zip code"</code> is a perfectly good CSV header and a
perfectly good JSON key.</figcaption>
</figure>

This is also where `blobFromChunks`'s `failure` variable comes from. The first version of
this batch reported **`Failed to fetch`** here, because the generator throws inside the
stream's `pull` and a `Response` whose body errored rejects `.blob()` with a bare
`TypeError`. `download.test.ts` pins the fix:

```
 ✓ blobFromChunks > rethrows the generator's own error, not the stream's
```

### 9. The console is still at zero

`devserver.sh restart` before the capture. After walking the landing route, five tables,
three formats each, the batch controls, both range arrows, a delimiter change, a format
change, four copies and a Reset:

```
msgid=2559 [debug] [vite] connecting...
msgid=2560 [debug] [vite] connected.
msgid=2561 [info]  Download the React DevTools for a better development experience …
```

Three lines. Zero React warnings, zero MUI warnings, zero unhandled rejections, and — because
nothing in this batch writes — not even the `POST /change_log` 404 that batch 7 saw. The
production build's console is empty.

`src/App.test.js` still pins the legacy-lifecycle reading, canary and all, unweakened.
`Downloads` was one of the ten components it named before batch 4; it is a function
component now and cannot return to the list.

### 10. Lint: 874 → 586

```
$ eslint . -f json   (before, in a worktree at 2c7551e)   (after)
  235  src/components/Downloads.js                          ->       0  (deleted)
   53  src/components/WebWorker.js                          ->       0  (deleted)
  125  src/components/NewRow.js                                    125
  117  src/components/HistoryPane.tsx                              117
  112  src/components/EditCard.js                                  112
   41  src/components/FeatureDiscoveryPrompt/Circles.js             41
   41  src/components/FeatureDiscoveryPrompt/FeatureDisco…          41
   35  src/components/App.tsx                                       35
   31  src/components/RightPaneChips.js                             31
   26  src/components/Navigation.js                                 26
   14  eslint.config.js                                             14
   13  src/components/LoginDialog.tsx                               13
   11  src/components/SubmitButton.tsx                              11
   10  src/components/DbPicker.tsx                                  10
    6  src/testUtils/postgrest.js                                    6
    3  src/components/Help.js                                        3
    1  src/components/FeatureDiscoveryPrompt/injectStyle.js           1
------------------------------------------------------------------
  874  TOTAL                                                       586
```

Nothing rose: every one of the fifteen surviving files reports the same number it reported
before. (Both columns are `eslint -f json` counts rather than a reading of the terminal
summary, because the human-readable output's own trailer contains the word "warning".)
`--max-warnings` in `package.json` moves with it. The four new files —
`Downloads.tsx`, `exportFormats.ts`, `download.ts` and their two tests — are held to the
full standard from their first line and report **zero**.

The ban did work rather than being satisfied by accident. Four errors had to be fixed
before `pnpm lint` passed, and one of them changed the design: `String(row[column])` in the
FASTA header and the column copy is `no-base-to-string`, correctly, because the value may
be an object. The fix is `concatText`, which spells out what `"" + value` did — including
that `Array.prototype.join` renders `null` as the empty string while `String(null)` is
`"null"` — instead of leaving a coercion to be read as an accident.

### 11. Bundle: the largest reduction of the programme so far

| | after batch 7 | after batch 8 | delta |
| --- | --- | --- | --- |
| `index.js` | 1,510.75 kB (gzip 456.33 kB) | 1,378.78 kB (gzip 422.19 kB) | **−131.97 kB, −8.7%** (gzip −34.14 kB, −7.5%) |
| `index.css` | 23.77 kB (gzip 2.52 kB) | 23.77 kB (gzip 2.52 kB) | — |

Both sides measured, neither inferred.

**What left.** The three packages that were in the bundle only for exports, bundled on
their own with esbuild at the versions the lockfile pinned — `json2csv` through the same
UMD entry the deleted `resolve.alias` pointed at:

```
$ esbuild entry.js --bundle --minify --format=esm
  json2csv (UMD):    81,646 min  /  24,731 gz
  js2xmlparser:      38,745 min  /   7,655 gz
  downloadjs:         2,939 min  /   1,538 gz
  ------------------------------------------
  together:         122,588 min  /  33,221 gz
```

`react-copy-to-clipboard` measures 7,174 / 2,918 on its own and contributed **nothing**,
because no file imported it.

**What arrived.** Built twice, once as shipped and once with `exportFormats.ts` and
`download.ts` replaced by stubs — the method batches 6 and 7 used:

| | JS | gzip |
| --- | --- | --- |
| as shipped | 1,378.78 kB | 422.19 kB |
| generators stubbed out | 1,375.58 kB | 420.90 kB |
| **marginal cost** | **+3.20 kB** | **+1.29 kB** |

**122.6 kB of dependency left and 3.2 kB of owned code arrived.** The remaining ~12 kB of
the measured reduction is the component: minified on its own, `Downloads.js` is 18,814
bytes and `Downloads.tsx` + `exportFormats.ts` + `download.ts` are 11,552 — a difference of
7.3 kB — with the rest in helper and JSX-transform differences. −122.6 − 7.3 + 3.2 = −126.7
against a measured −132.0.

For the trend: 1,116.9 kB after batch 5 → 1,550.9 after batch 6 → 1,510.8 after batch 7 →
**1,378.8** now. Batch 11 still has one chunk of 1.38 MB to split, of which
`@mui/x-data-grid` is 483 kB and `react-querybuilder` 130 kB.

## What could not be done, and what is deliberately unchanged

- **`document.execCommand("copy")` survives in `HistoryPane.tsx`.** Its share-link button
  uses the return value synchronously to decide whether to show "Link copied!", so moving
  it to `navigator.clipboard` means making `handleShareClick` async. That file is 604 lines
  and 117 warnings of `any` and belongs to batch 10; a three-line change inside it would be
  the only part of that file anyone had touched, and would still need its own verification
  in a browser that denies clipboard permission. Declared and left.
- **`saveBlob` is not unit-tested.** jsdom has no `URL.createObjectURL`, and its `Blob` has
  only `size`, `type` and `slice` — no `text()`, no `arrayBuffer()`. `download.test.ts`
  says so in its header. It is verified in a real browser in §3, §4 and §7, which is the
  only place it can be.
- **The blob's MIME type changed**, and it is the one deliberate difference in the output.
  Every export used to be `text/plain`; they are `text/csv`,
  `text/tab-separated-values`, `application/json` and `application/xml` now, with FASTA
  still `text/plain`. The bytes are unchanged; only the `Blob.type` differs, and the file
  extension already said the same thing.
- **The `-header` suffix is appended rather than substituted.** 2019 did
  `fileName.replace(".csv", "-header.csv")`, which targets the *first* `.csv` anywhere in
  the name — a URL containing `.csv` in a filter value would have been rewritten instead of
  the extension. Nothing realistic hits it, and the 300-case diff in §2 covers everything
  that does not.
- **JSON and XML still ignore the visible-column selection** and write whole rows, while
  CSV and FASTA honour it. That is what shipped, it is arguably right for the two formats
  whose point is fidelity, and it is now asserted by a test rather than left to be
  discovered.
- **The single-column copy still does not escape an embedded quote.** Its output is pasted
  into the query builder's `in` operator; changing the quoting would change queries people
  have saved.
- **The FASTA format is untouched apart from being typed.** There is no sequence column in
  pagila, so it is verified against synthetic rows and against the 2019 method rather than
  against a real database.
- **"Error committing CHANGE LOG!" still follows every successful write.** Not this
  batch's, and pinned by `schemas.test.ts`.
- **MUI stays on 7. No code splitting.** Batch 11's.
- **No Biome reformat.** `pnpm format:check` still reports the same files.

## What this changes for later batches

- **Batch 9 (TanStack Router, URL-as-state) is unaffected**, with one small gift:
  `exportFileName` is a pure function of the URL, so whatever the router does to how a
  query is spelled, the file name follows it without a component change. The one thing to
  know is that `Downloads` reads `props.url` and nothing else about the query —
  it never touches the rules — so it needs no search-param awareness at all.
- **Batch 10 (React 19 + closing the type system) loses two files and gains a second
  worked example.** The remaining `.js` files are **eleven**, three of which are the test
  harness (`App.test.js`, `setupTests.js`, `testUtils/postgrest.js`); the full warning
  inventory is the table in §10. The application files left to convert are `NewRow.js`
  125, `EditCard.js` 112, the two `FeatureDiscoveryPrompt` components 82,
  `RightPaneChips.js` 31, `Navigation.js` 26, `Help.js` 3 and `injectStyle.js` 1, and the
  grace-list TypeScript is `HistoryPane.tsx` 117, `App.tsx` 35, `LoginDialog.tsx` 13,
  `SubmitButton.tsx` 11 and `DbPicker.tsx` 10. `Downloads.tsx` is the second
  class-to-function conversion
  after `RightPane.tsx`, and the more instructive one: most of its 1,111 lines were a
  hand-written derivation cache (`createFileName` + eight `setState` callbacks) that a
  render-time expression replaces. Expect `EditCard.js` and `NewRow.js` to be the same
  shape.
- **Batch 11 (E2E, code splitting, deploy) gets a cheaper pane and a testable seam.** The
  downloads pane is now 3.2 kB of format code behind a component, so it is not worth
  splitting; the grid (483 kB) and the query builder (130 kB) still are. For Playwright:
  `exportFormats.ts` is importable without a DOM, and the browser-side proof in §3–§4 is a
  recipe — instrument `URL.createObjectURL`, neuter `HTMLAnchorElement.click`, hash the
  blob — that works in a sandbox where a real download never lands on disk.
- **A note for whoever adds a format.** Everything a new format needs is one generator in
  `exportFormats.ts`, one `case` in `documentFor`, one radio button, and one line in
  `exportFileName`. Nothing else in the component knows how many formats there are.
