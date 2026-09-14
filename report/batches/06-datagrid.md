---
batch: 6
name: react-table v6 to MUI X Data Grid
phase: B — Framework
status: complete
commits: 4898c07, 691ab67, 11a7d94
---

## Purpose

`react-table` 6.10 was last published in 2019, and two of its internal components use the
legacy lifecycles React 19 removes. It was the last dependency standing between the app and
a current React, and the last thing in the console after batch 5.

`@mui/x-data-grid` on the MIT tier was chosen over the alternatives for simplicity: the UI
is already one vendor's, and the grid inherits batch 5's theme for free.

The batch also owned three defects earlier batches deliberately left in `DataTable.js` —
a delete checkbox that threw on every click, a grid that redisplayed pre-write values, and
a row-keying bug batch 4 documented rather than changed — plus the conversion of the file
to TypeScript.

## Work summary

### Dependencies

| | from | to |
| --- | --- | --- |
| grid | `react-table` **6.10.0** | `@mui/x-data-grid` **9.13.0** |
| grid CSS | `react-table/react-table.css` (8.3 kB, imported) | none — the grid styles itself from the theme |
| selection | `react-table/lib/hoc/selectTable` | `checkboxSelection` + `rowSelectionModel` |

`@mui/x-data-grid@9.13.0` declares `@mui/material: "^7.3.0 || ^9.0.0"`, so it installed
against the 7.3.11 batch 5 left, with no downgrade and no new unmet peer. For the first
time in this programme:

```
$ pnpm peers check
No peer dependency issues found
```

The only two unmet peers before this batch were `react-table@6.10.0` wanting React 15/16.

### `DataTable.js` → `DataTable.tsx`

910 lines of JavaScript became 992 lines of TypeScript — 710 lines of code became 685, and
the rest is comment. It is held to the full lint standard (no `any`, no `as`, zero
warnings) and typed against batch 3's `TableRow` (`Record<string, JsonValue>`), which is
what makes the three defects below *findable* rather than merely fixed.

| react-table 6 | @mui/x-data-grid |
| --- | --- |
| `columns: [{ id, Header, accessor, show, width, minWidth, maxWidth, Cell }]` | `GridColDef[]`: `field`, `headerName`, `flex`/`width`, `minWidth`, `maxWidth`, `valueFormatter`, `editable` |
| `Cell: this.renderEditableCell` — a `contentEditable` div | `editable: true` + `processRowUpdate(updated, previous)` |
| `checkboxHOC(ReactTable)` + `isSelected`/`toggleSelection`/`toggleAll` | `checkboxSelection` + controlled `rowSelectionModel` + `onRowSelectionModelChange` |
| `_id` column written into every row | `getRowId`, from a `Map<TableRow, string>` derived with the rows |
| `defaultPageSize` / `pageSizeOptions` | `initialState.pagination.paginationModel` / `pageSizeOptions` |
| `className="-striped -highlight"`, `getTrProps` | `getRowClassName` + four `sx` rules |
| `noDataText` | `localeText.noRowsLabel` |

`config.json` still decides every column's name, visibility, editability and width —
`getColumnConfig`, `getTableConfig` and `getDbConfig` are called from exactly the same
places. A column with no configured width gets `flex: 1` with the same 100 px floor, which
is how react-table shared the container's width between columns.

This is also the application's first `sx`. Batch 5 installed emotion and the theme but
left every component on inline `style={{...}}`, because there was no JSS to convert and
rewriting 117 working inline styles would have been a large, untestable diff. The four
rules here target the grid's internals — bold headers, striped rows, the pink
strike-through on a row marked for deletion, the editable cell's background and underline
— and cannot be inline styles, so this is `sx` earning its place rather than being
introduced for its own sake.

### Defect 1 — the delete checkbox was dead

`react-table@6.10.0/src/hoc/selectTable/index.js:37` builds the checkbox id as
`` `select-${row[keyField]}` `` and line 15 invokes the handler with that **string**:

```js
props.onClick(props.id, shiftKey, props.row)     // id is "select-9001"
```

`DataTable.js:636` opened with `primaryKey.join("")`. Every click died on
`TypeError: e.join is not a function` before reaching any marking logic, so the
`deleteRows` branch of `submitChanges` was unreachable from the UI — almost certainly
since the code was written, because the two signatures have never matched.

The grid's selection *is* the delete set now: `rowSelectionModel` is derived from
`editFeatureChangesMade[table]["id"]` and `onRowSelectionModelChange` writes back into it,
so `EditCard`'s trash button and the checkbox stay in sync in both directions.

One deliberate asymmetry is inherited. `toggleAll`'s comment — *"Intentionally removed the
functionality to select all, can only unselect all"* — is a sensible restraint in a tool
pointed at a database you do not own, so a bulk add (the header checkbox, or an `exclude`
selection model) is treated as a request to clear.

### Defect 2 — the grid redisplayed pre-write values

Batch 4a's Finding 3b: immediately after a successful PATCH the grid showed the old value
while PostgreSQL held the new one, because nothing invalidated the rows after a mutation.

The fix is in two halves, and the reason it needs two is worth writing down rather than
rediscovering. `invalidateRowQueries()` (`src/api/queries.ts`) marks every cached row
query stale — but invalidation repaints a component only through an *observer*, and rows
have none: they are fetched imperatively through `queryRows` against a URL the query
builder has just composed, which is a command rather than a subscription. So
`RightPane.refreshRows` invalidates and then re-reads, and `DataTable.submitChanges`
collects its writes into a promise list and calls it **once**, after all of them settle,
rather than once per write or not at all.

Invalidating is not redundant even though `queryRows` sets `staleTime: 0`: an entry that is
merely stale can still be served to a caller while a background refetch runs, and anything
else holding the same key would otherwise read the pre-write rows out of the cache. Batch 7
rewrites `RightPane` for react-querybuilder and is where the rows move onto `useQuery`; at
that point the explicit refetch becomes redundant and the invalidation alone is enough.

### Defect 3 — the `_id` quirk, and what it actually did

Batch 4 preserved this verbatim and documented it at `getDerivedStateFromProps` rather than
change behaviour mid-upgrade. `addPkAsId(props.data, state.tablePrimaryKeys)` keyed the
incoming rows with the **pre-update** primary keys, and `state.table` — not `props.table` —
decided which table's keys to look up next.

Measured against the pre-batch code, rendering `actor` and then switching to `city`:

```text
mount on actor          -> {"table":"actor","tablePrimaryKeys":[],       "ids":[]}
second render on actor  -> {"table":"actor","tablePrimaryKeys":["actor_id"],"ids":[[],[]]}
switch to city          -> {"table":"city", "tablePrimaryKeys":["actor_id"],"ids":[[null],[null]]}
second render on city   -> {"table":"city", "tablePrimaryKeys":["city_id"], "ids":[[null],[null]]}
```

It is worse than "the keys lag by a render": **every row shares the same id**. On a freshly
selected table each row's `_id` is `[]`; after a table switch each is `[undefined]`, because
the new table's rows have no column by the old table's key name. `isSelected(key)` is a
membership test on that string, so a single mark would have matched every row at once — if
the handler that produced marks had not been dead (defect 1).

Ids now derive from `props.dbPkInfo` and `props.table` in the same pass that derives the
rows, so they cannot lag. They are keyed by row *object* rather than by position, because
`processRowUpdate` edits the stored row in place and the id must not move when a value does
— including when the edited column is part of the primary key. A table the database reports
no primary key for falls back to the row's position; those tables are read-only, because
`EditCard` refuses to mount without primary keys.

The id spelling changed with it: `JSON.stringify(["1","23"])` rather than the original's
bare concatenation, which could not tell the composite key `("1", "23")` from `("12", "3")`
— a real collision on `film_actor`, whose key is `(actor_id, film_id)`.

### Three more defects, found by driving the app rather than reading it

All three were introduced or exposed by the swap and fixed in `691ab67`:

- **A newly inserted row did not appear.** `RightPane.insertNewRow` splices into its own
  `state.rawData` **in place** and re-renders with the same array object. The first version
  stored that reference, so the grid saw a `rows` prop whose identity had not changed and
  did not re-sync. The old `addPkAsId` copied as a side effect of mapping; the derivation
  now copies on purpose, and says so.
- **Switching tables with editing on logged a propTypes error.** Selecting a table replaces
  `columns`, replaces `rows` and flips `checkboxSelection` off in a single render, and the
  grid's header list keeps `__check__` after the column lookup has dropped it:
  `The prop colDef is marked as required in GridHeaderCheckbox, but its value is undefined`.
  `key={table}` makes a table change a mount rather than an update — which is also the
  honest description of what happened, and drops a sort model that named the previous
  table's columns.
- **A row marked for deletion was grey, not pink.** `.Mui-selected` outranked
  `.postgui-row--deleting` and painted the theme's selection colour over it.

### Security: the XSS sink is gone structurally, not by discipline

`renderEditableCell`'s `contentEditable` div is what the grid replaces, and it is where
batch 3's XSS sink lived. There is no longer a code path that could reintroduce it: the
grid renders `formattedValue` as a React text child and edits through an `<input>`, so a
value is text on the way in and on the way out. `displayValue` and `asText` exist because a
`JsonValue` can be an array or an object (pagila's `film.special_features` is `text[]`) and
React throws rather than renders one — not because anything is being escaped by hand.

### Not parity: multi-column sorting is gone

`react-table@6` sorted by several columns at once, and the app advertised it with a chip
reading *"Tip: Hold shift and click to multi-sort!"*. The MIT Data Grid **forces**
`disableMultipleColumnsSorting: true` (`node_modules/@mui/x-data-grid/DataGrid/useDataGridProps.js:19`),
so shift-click does nothing. The chip now reads *"Tip: Drag a column edge to resize it!"* —
which the grid does have, and which react-table's own resizer made much less discoverable.

ADR 0001 says the MIT tier "covers what PostGUI actually uses: sorting, filtering, column
visibility, pagination, and cell editing". That list was one item short.

## Testing proof

### 1. All four gates, from a cleared `dist/` and Vite cache

```
$ rm -rf dist node_modules/.vite

$ pnpm typecheck
$ tsc --noEmit
(no output — clean)

$ pnpm test
$ vitest run
 RUN  v4.1.11 /Users/priyankpurohit/Code/github/PostGUI
 Test Files  11 passed (11)
      Tests  74 passed (74)
   Duration  1.92s

$ pnpm lint
✖ 1108 problems (0 errors, 1108 warnings)

$ pnpm build
dist/assets/index-BxUf28WA.css      8.27 kB │ gzip:   2.20 kB
dist/assets/index-PuMctwib.js   1,550.85 kB │ gzip: 469.06 kB
✓ built in 1.80s
```

### 2. The console reached zero

`devserver.sh restart` first, every capture — batch 5 recorded a run that reported zero
warnings on a page emitting five because Vite's module graph was stale.

**Before** (batch 5's tree, `/db/0/table/actor/`, the full state walk):

| # | message | origin |
| --- | --- | --- |
| 1 | `componentWillMount has been renamed … ReactTable2` | inside `react-table@6` |
| 2 | `componentWillReceiveProps has been renamed … ReactTable2, ReactTablePagination2` | inside `react-table@6` |
| 3 | `Uncaught TypeError: primaryKey.join is not a function` `[2 times]` | clicking a row's delete checkbox |

**After**, walking the table view, the Help dialog, the history drawer, the database
picker, the login dialog, the logged-in edit card, a cell in edit mode, a committed cell
edit, a row marked and unmarked for deletion, the header checkbox, the New Row dialog,
Remove All, a full query with sorting and pagination, and three table switches including a
composite-key table and a primary-key-less view:

```
msgid=1620 [debug] [vite] connecting...
msgid=1621 [debug] [vite] connected.
msgid=1622 [info]  Download the React DevTools for a better development experience …
msgid=1623 [clear] console.clear [2 times]
msgid=1625 [error] Failed to load resource: the server responded with a status of 404 (Not Found)
```

Zero React warnings, zero MUI warnings, zero unhandled rejections. What is left is three
lines of Vite/React housekeeping, `EditCard.handleSubmitClick`'s own `console.clear()`
(2019 code, untouched), and the `POST /change_log` 404 that follows every successful write
because the local backend never creates that table — a known and deliberately unfixed
condition, recorded in batch 4a's Finding 2.

`src/App.test.js` pins it, with a canary so an empty list cannot mean a broken capture:

```js
it("names no component in React's legacy-lifecycle warning", () => {
  render(<App />);
  expect(offendingComponents()).toEqual([]);

  console.warn(
    "Warning: componentWillReceiveProps has been renamed, …" +
      "\n\nPlease update the following components: %s",
    "CanaryComponent",
  );
  expect(offendingComponents()).toEqual(["CanaryComponent"]);
  resetLifecycleWarnings();
});
```

#### The one warning that did surface, and what it is

Twice during a long scripted walk, Chrome logged:

```
Blocked aria-hidden on an element because its descendant retained focus. …
Element with focus: <div.MuiButtonBase-root MuiListItemButton-root …>
Ancestor with aria-hidden: <div#root>
```

It is Chrome, not React, and the element it names is the **database picker's trigger** in
the left pane. Opening that menu puts `aria-hidden="true"` on `#root`; if focus has not yet
moved into the menu when the attribute lands, Chrome complains. Measured in both trees with
the menu open:

```text
current tree      { menuOpen: 1, rootAriaHidden: "true", rootInert: false }
batch 5 (0878f1d) { menuOpen: 1, rootAriaHidden: "true", rootInert: false }
```

The precondition is identical: MUI v7's `Menu` still uses `aria-hidden` rather than `inert`
on this path. (Batch 5 reported this message disappearing — that was measured on the
`Dialog` path, where v7 does use `inert`.) Only the timing differs, and it is timing: it
reproduced twice in roughly eight attempts on the current tree and zero times in eight on
batch 5's, always immediately after the left pane had been toggled — which is exactly when
the grid's `flex` columns are recomputing and the main thread is busiest.

So: **not caused by anything in this batch's code, and not honestly claimable as
pre-existing either**, since it would not reproduce on the older tree. It involves no grid
markup and nothing this batch touched. The real fix is MUI's, and the v7 → v9 interlude is
where to check whether `Menu` has moved to `inert`.

### 3. Defect 1 — delete, driven from the UI, confirmed in PostgreSQL

<figure>
<img src="assets/06-before-06-delete-dead.png">
<figcaption>Before. A row's checkbox has just been clicked. It is still unchecked, nothing
is marked, and the change log still reads "No unsubmitted changes found…" — the handler
died on its first statement. Read out of the page at that moment:
<code>["Uncaught TypeError: primaryKey.join is not a function", "Uncaught TypeError:
primaryKey.join is not a function"]</code>.</figcaption>
</figure>

<figure>
<img src="assets/06-after-06-delete-marked.png">
<figcaption>After. Row 9001 is checked, painted <code>lightpink</code> and struck through,
the header checkbox shows the indeterminate state, and the change log reads "Delete row —
Where actor_id = 9001". No errors.</figcaption>
</figure>

The row was inserted through the New Row dialog first, so the delete could be exercised
without tripping `film_actor`'s foreign key — every pagila actor is referenced by a film.

```text
checkedBefore: false      checkedAfter: true
rowClass: "postgui-row--deleting MuiDataGrid-row Mui-selected MuiDataGrid-row--firstVisible"
changeLog: ["Delete rowWhere actor_id = 9001"]
errors: []
```

Then SUBMIT (which requires a second, confirming click within four seconds). The network
trace for the whole session:

```
GET    http://localhost:3001/                        [200]
GET    http://localhost:3001/rpc/foreign_keys        [200]
GET    http://localhost:3001/actor?limit=10          [206]
POST   http://localhost:3001/rpc/login               [200]
GET    http://localhost:3001/                        [200]
GET    http://localhost:3001/rpc/foreign_keys        [200]
GET    http://localhost:3001/rpc/primary_keys        [200]
GET    http://localhost:3001/actor?limit=10          [206]
GET    http://localhost:3001/actor?limit=25000       [200]
DELETE http://localhost:3001/actor?and=(actor_id.eq.9001)  [200]   <- the delete
POST   http://localhost:3001/change_log              [404]         <- batch 4a, Finding 2
GET    http://localhost:3001/actor?limit=25000       [200]         <- refreshRows
```

**Read straight from PostgreSQL, not from the UI:**

```
=== before the UI delete ===
 actor_id | first_name | last_name
----------+------------+-----------
     9001 | BATCHSIX   | DELETEME
(1 row)

=== after the UI delete ===
 actors
--------
    200
(1 row)

 actor_id | first_name | last_name
----------+------------+-----------
(0 rows)
```

<figure>
<img src="assets/06-after-07-deleted.png">
<figcaption>The grid after the DELETE landed: row 9001 is gone and the row-count chip has
gone 201 → 200, because <code>refreshRows</code> re-read the rows and the new
<code>Content-Range</code> with them.</figcaption>
</figure>

This is the first time in the programme the delete path has been exercised from the UI.
Batch 1 proved `client.deleteRows` at the API level; batch 4a could not get past the
`TypeError`.

### 4. Defect 2 — a write no longer leaves a stale row

The reproduction is the one batch 4a found: edit a cell, submit, then force the parent to
re-render (the "Get exact row count" checkbox does it).

<figure>
<img src="assets/06-before-07-stale-row.png">
<figcaption>Before. The PATCH succeeded — PostgreSQL held NIKOLAI — and one parent render
later the grid is showing NICK again.</figcaption>
</figure>

```text
before, after a successful PATCH and one parent render:
  rowText: ["2NICKWAHLBERG2023-06-20T08:56:33.966744+00:00"]
```

<figure>
<img src="assets/06-after-07-fresh-row.png">
<figcaption>After. Same sequence. Row 2 reads NIKOLAI and keeps reading it, and
<code>last_update</code> has moved to the value pagila's update trigger wrote.</figcaption>
</figure>

```text
after:
  pending            : 2 NICKOLAS WAHLBERG 2026-09-14T06:16:54.773407+00:00   (local edit)
  afterSubmit        : 2 NICKOLAS WAHLBERG 2026-09-14T06:17:41.726557+00:00   (re-read)
  afterParentRender  : 2 NICKOLAS WAHLBERG 2026-09-14T06:17:41.726557+00:00   (unchanged)
```

The timestamp is the strong part. It is not in the local edit — the client never wrote it —
so its appearance proves the rows came back from the server, and PostgreSQL agrees to the
microsecond:

```
 actor_id | first_name | last_name |          last_update
----------+------------+-----------+-------------------------------
        2 | NICKOLAS   | WAHLBERG  | 2026-09-14 06:17:41.726557+00
```

### 5. Defect 3 — table switching keys rows correctly

Live, on the running app, switching from `actor` to `film_actor` (composite key) and on to
`sales_by_store` (a view with no primary key), reading the `data-id` the grid stamps on
each row:

```text
actor           -> ["1"]  ["2"]  ["3"]
film_actor      -> ["1","1"]  ["1","23"]  ["1","25"]
sales_by_store  -> #0  #1
back to actor   -> ["3"]  ["4"]
```

`film_actor`'s ids carry both key columns from the first render after the switch. Under the
old code they would have been the previous table's `actor_id` alone — and `("1","23")`
would have collided with `("12","3")`.

Pinned by a regression test, which also carries the old readings in its comment:

```
$ pnpm test  (src/components/DataTable.test.tsx)
 ✓ renders column headers for the selected table
 ✓ renders the rows it was handed
 ✓ keys rows from the current table's primary keys, on mount and across a switch
 ✓ falls back to row position when the table has no primary key
 ✓ renders read-only cells until the edit feature is enabled
```

### 6. The XSS check still passes

`UPDATE actor SET first_name = '<img src=x title="payload" onerror="window.__xss=true;
document.title=''XSS!''">' WHERE actor_id = 1`, then log in and switch on "Edit Table
Contents" — batch 3's exact payload and route.

<figure>
<img src="assets/06-after-10-xss.png">
<figcaption>The payload in row 1's <code>first_name</code>, rendered as text. No broken-image
placeholder, no execution.</figcaption>
</figure>

```text
cellInnerHTML  : &lt;img src=x title="payload" onerror="window.__xss=true;document.title='XSS!'"&gt;
cellTextContent: <img src=x title="payload" onerror="window.__xss=true;document.title='XSS!'">
injectedImages : 0
window.__xss   : false
document.title : "DVD Rentals"
```

Batch 3's *before* reading was `injectedImages: 1`, `window.__xss: true`,
`document.title: "XSS!"`. This matches its *after* reading exactly.

The edit path was checked too, because that is where the old code read `innerHTML` back out
and silently rewrote `&` and `<` on every edit:

```text
editorTag           : INPUT
editorValue         : <img src=x title="payload" onerror="window.__xss=true;document.title='XSS!'">
valueIsExactPayload : true
xssAfterEditing     : false
injectedImages      : 0
```

The editor is a plain `<input>` whose value is the payload verbatim — no markup round trip,
no entity rewriting, no execution.

### 7. Feature parity, checked one feature at a time

<figure>
<img src="assets/06-before-01-table.png">
<figcaption>Before — <code>react-table@6</code> on <code>/db/0/table/actor/</code>. Centred
bold headers, its own striping, and a footer of text buttons: "Previous Page", "Page 1 of
1", a "10 rows" select, "Next Page". (The landing route <code>/</code> is a white screen
against this backend; that is batch 7's, recorded in batch 4a's Finding 1.)</figcaption>
</figure>

<figure>
<img src="assets/06-after-01-table.png">
<figcaption>After — the same route. The visible differences are real and worth naming: the
headers are left-aligned rather than centred and carry a sort arrow on hover, the column
separators are lighter, the row height is MUI's <code>compact</code> 36 px against
react-table's ~33, and the footer is MUI's "Rows per page: 10 · 1–10 of 10 · ‹ ›". The chip
above it reads "Displaying 10 of 780 rows" because the backend had just been reset and
PostgreSQL's planner had not analysed <code>actor</code> yet — <code>count=estimated</code>,
explained in batch 4a §2, not a grid behaviour.</figcaption>
</figure>

**Sorting.** Clicking `first_name` sorts, and sorting survives a query and a page change.
The same rows land on the same page as before, in the same order:

| | before (`react-table@6`) | after (`@mui/x-data-grid`) |
| --- | --- | --- |
| page 2 of 20, sorted by `first_name` | ANNE CRONYN, AUDREY OLIVIER, AUDREY BAILEY, BELA WALKEN, BEN WILLIS, BEN HARRIS, BETTE NICHOLSON, BOB FAWCETT, BURT DUKAKIS, BURT POSEY | identical |

<figure>
<img src="assets/06-before-03-page3.png">
<figcaption>Before — sorted by <code>first_name</code>, page 2 of 20.</figcaption>
</figure>

<figure>
<img src="assets/06-after-03-page3.png">
<figcaption>After — the same sort, the same page, the same ten rows. The sort arrow beside
the header is new; react-table indicated sort with a subtle border on the header
cell.</figcaption>
</figure>

**Pagination.** `1–10 of 200` → `11–20 of 200` → `21–30 of 200`, with the sort preserved.
Page sizes are still 10 / 50 / 100 / 200 / 500 / 1000, and `autoHeight` keeps the old
layout where the page grows with the page size rather than the grid scrolling internally.

**Column resizing.** MIT-tier, and measured rather than assumed — dragging `actor_id`'s
separator 120 px left:

```text
{ resizable: true, before: 243.46875, after: 123 }
```

<figure>
<img src="assets/06-after-08-resized.png">
<figcaption><code>actor_id</code> after the drag. react-table 6 could resize too, but its
handle was an invisible 1 px zone; the grid draws a separator and a resize cursor, which is
why the tip chip now points at it.</figcaption>
</figure>

**Cell rendering.** `null` renders as empty, everything else as text; arrays keep
react-table's `String()` spelling (`a,b,c`) and objects become JSON instead of
`[object Object]`.

**Row selection** and **the editable-cell flow** are §3 and §8.

### 8. The complete edit path from batch 4a, re-walked

<figure>
<img src="assets/06-before-04-editing-full.png">
<figcaption>Before — logged in as <code>admin@postgui.local</code> with "Enable table edit
feature" on. Every cell is a <code>contentEditable</code> div with the #fafafa background
and pink underline, and there is a checkbox column that does not work.</figcaption>
</figure>

<figure>
<img src="assets/06-after-04-editing-full.png">
<figcaption>After — the same state. Same background, same pink underline, same checkbox
column, same two cards below. The edit card and the download card are unchanged; they
receive the same props they always did.</figcaption>
</figure>

<figure>
<img src="assets/06-after-09-cell-in-edit.png">
<figcaption>New, and the mechanical difference that matters: a cell in edit mode is an
<code>&lt;input&gt;</code> with a focus ring, not a focused <code>contentEditable</code>
div. This is what removes the XSS sink and the markup round trip.</figcaption>
</figure>

<figure>
<img src="assets/06-before-05-pending-edit.png">
<figcaption>Before — <code>first_name</code> for <code>actor_id = 2</code> changed NICK →
NIKOLAI, with the change logged.</figcaption>
</figure>

<figure>
<img src="assets/06-after-05-pending-edit.png">
<figcaption>After — the same edit, the same change-log entry: "first_name column changed —
From 'NICK' to 'NIKOLAI' where actor_id = 2". Committed with Enter rather than by blurring a
div; blur still commits.</figcaption>
</figure>

Every step of batch 4a's route was re-driven: login → edit card mounts → editing on → cell
edit → change logged → SUBMIT (two clicks) → PATCH → persisted; and New Row → POST → 201 →
persisted → row visible in the grid. Both confirmed against PostgreSQL. Additionally:
Remove All clears pending changes and restores the original values, and the header checkbox
clears the delete selection rather than filling it:

```text
row-marked                 : 1 row with .postgui-row--deleting
after-header-checkbox      : 0 rows with .postgui-row--deleting
remove-all                 : "No unsubmitted changes found..."
```

### 9. Lint: 1473 → 1108

```
src/components/DataTable.js                               365 ->     0
-------------------------------------------------------
TOTAL                                                    1473 ->  1108
```

Exactly one file moved, and nothing rose. `--max-warnings` in `package.json` moves with it.
`DataTable.tsx` and `DataTable.test.tsx` are new `.ts`/`.tsx` files, so they are held to the
full standard from their first line and report **zero**.

One correction to the brief: there is no `DataTable` entry to remove from the ESLint grace
list. `legacyTypeScriptFiles` names five 2019 `.tsx` files and never included it; the grace
period for `DataTable.js` came from the `**/*.{js,jsx,cjs,mjs}` block, so converting the
file to TypeScript removed it automatically. `eslint.config.js`'s "16 source files are
still untyped JavaScript" comment is now 15, and CLAUDE.md's count is now 14.

### 10. Bundle size: the reversal did not happen, and it is not close

| | before (`0878f1d`) | after | delta |
| --- | --- | --- | --- |
| `index.js` | 1,116,864 B (gzip 337.43 kB) | 1,550,848 B (gzip 469.06 kB) | **+433,984 B, +38.9%** (gzip +131.6 kB, +39.0%) |
| `index.css` | 16,607 B (gzip 3.64 kB) | 8,266 B (gzip 2.20 kB) | −8,341 B, −50.2% |
| `dist/` total | 1,488 KB, 19 files | 1,904 KB, 19 files | +416 KB, +28.0% |

The brief hoped `react-table` leaving would be the first real chance to reverse three
batches of growth. It went the other way, by more than the previous three combined.

The cause is measurable rather than inferred. Building the same tree twice, once with the
`DataGrid` element replaced by a stub that renders `null` and once as shipped:

| | JS | gzip |
| --- | --- | --- |
| as shipped | 1,550.85 kB | 469.06 kB |
| `DataGrid` stubbed out | 1,067.74 kB | 325.50 kB |
| **`@mui/x-data-grid`'s marginal cost** | **+483.11 kB** | **+143.56 kB** |

Against that, `react-table@6` cost roughly 49 kB of JS (≈12 kB gzipped) plus the 8.3 kB of
`react-table.css` that accounts for the entire CSS reduction above. **The grid is about ten
times react-table's weight, twelve times gzipped.** That is the price of the batch, stated
plainly: a maintained, React-19-ready, accessible grid with working editing and selection,
for 144 kB gzipped.

It also makes code splitting a real deadline rather than a tidy-up. The 500 kB chunk warning
has been in every build since batch 2 and belongs to batch 11; the single chunk is now
1.5 MB, and the grid is a lazy-loadable leaf.

## What could not be done, and what is deliberately unchanged

- **Multi-column sorting is gone**, and cannot be brought back on the MIT tier — it is a
  forced prop, not a default. See *Not parity* above.
- **The landing route `/` is still a white screen** against a freshly reset backend
  (`film.special_features` is `text[]`; jQuery-QueryBuilder throws `Invalid type "array"`).
  Untouched on purpose — batch 7 replaces that component. Every screenshot here is
  `/db/0/table/actor/`.
- **"Error committing CHANGE LOG!" still follows every successful write**, and the 404 it
  comes from is the only error left in the console. Creating the table would move
  `primary_keys()` 70 → 71 and `definitions` 23 → 24, which batches 1–5 and
  `schemas.test.ts` pin.
- **MUI stays on 7.** v8 and v9 exist; `@mui/x-data-grid@9.13.0` accepts either, so nothing
  here constrains the choice.
- **Rows are still fetched imperatively.** `RightPane.refreshRows` is a refetch, not a
  subscription, because `RightPane` composes its URL on a button press and batch 7 rewrites
  it wholesale. The invalidation is wired and correct; the observer is batch 7's.
- **One incidental repair, declared.** `deleteChange`'s restore was guarded by
  `if (originalValue)`, which skipped the restore whenever the original value was `0`, `""`,
  `false` or `null` — so removing such a pending change left the *new* value on screen with
  nothing left to submit it. It is `oldValue !== undefined` now. Not one of the three named
  defects, but a one-token repair in code that was being rewritten anyway.
- **No Biome reformat.** `pnpm format:check` still reports the same 24 files it did after
  batch 2; no gate depends on it.

## What this changes for later batches

- **Batch 7 (jQuery-QueryBuilder → react-querybuilder) inherits two things.** The grid is no
  longer a reason to keep `RightPane`'s imperative row fetch: moving rows onto `useQuery`
  makes `invalidateRowQueries()` sufficient on its own and lets `refreshRows` be deleted.
  And the `getQBFilters` type mapping that white-screens the landing route is still
  unowned — the one-line fix is to map unrecognised OpenAPI types to `"string"`, but batch 7
  replaces the component and should decide it once.
- **Batch 9 (routing) gains a small requirement.** The grid's sort and page state now reset
  on a table change, by design. If batch 9 puts sort or page in the URL, `key={table}` is
  the thing that will fight it.
- **Batch 10 (React 19 + the React Compiler) is unblocked.** Nothing in `package.json`
  declares a React 15/16/17/18-only peer any more, `pnpm peers check` is clean, and no
  component in the tree uses a legacy lifecycle — asserted by a test, not claimed. Four
  `.js` files still hold the bulk of the remaining 1108 warnings (`Downloads` 235,
  `RightPane` 230, `NewRow` 125, `EditCard` 112); `RightPane` leaves with batch 7.
- **Batch 11 (ship) now has a hard problem rather than a nice-to-have.** 1.5 MB in one chunk.
  `@mui/x-data-grid` is 483 kB of it and sits behind a single component.
- **The v7 → v9 MUI interlude has one more thing to check**: whether MUI's `Menu` has moved
  from `aria-hidden` to `inert`, which is the precondition for the one Chrome accessibility
  warning §2 records.
