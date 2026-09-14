---
batch: 9
name: Routing and application state
phase: C — Features
status: complete
commits: 30ecacb, 6515360, 1dd6bb3, 8d6424b
---

## Purpose

The application had no router. Screen state lived in ad-hoc component state inside
`App.tsx` (577 lines), and `HistoryPane.tsx` (604 lines) reimplemented a history stack by
hand because there was no route history to read from.

The practical cost was that **a query could not be linked to**. A user who built a filter
could not send it to a colleague or bookmark it — which, for a tool whose entire purpose
is constructing database queries, is the most valuable missing feature in the product.

What stood in for a router was `App.parseURL`: five regular expressions run over
`window.location.href` inside a constructor, before `this.state` was assigned.

```ts
let databaseRx: RegExp   = /\/db\/\d\//g;
let tableRx: RegExp      = /\/table\/\w+\/?/g;
let queryRx: RegExp      = /query=.*/g;
let rowLimitRx: RegExp   = /rowLimit=\d+/g;
let exactCountRx: RegExp = /exactCount=True|exactCount=False/g;
```

Three of the five are wrong in ways that only show up on a link somebody *else* wrote,
and none of them had a test:

| | |
| --- | --- |
| `/\/db\/\d\//` matches **one digit** | `/db/10/` read as database 1, then failed the bounds check back to 0 |
| `query=.*` is greedy to the end of the **whole URL** | `?query=…&rowLimit=100` folded `&rowLimit=100` into the JSON, so the query silently vanished |
| `exactCount` matched two literal spellings | `exactCount=true` — what every other tool in the world writes — read as `false` |
| none of them cared *where* they matched | `/table/actor` inside a `?query=` value was a table selection |

## Work summary

### Dependencies

| | from | to |
| --- | --- | --- |
| routing | `App.parseURL`, 5 regular expressions | `@tanstack/react-router` **1.170.35** |

One package added, none removed. ADR 0001 names TanStack Router in the supporting-stack
table; this is where it lands. Its marginal cost is measured in §11 rather than inferred.

### The addresses

`src/router.tsx`, 316 lines.

```
/                                            the configured database, no table
/db/$dbIndex                                 a database, no table
/db/$dbIndex/table/$table                    a table, plus ?query= &rowLimit= &exactCount=
/queryBuilder/db/$dbIndex/table/$table       2019's spelling, redirected to the above
$                                            anything else
```

`/queryBuilder/…` is what `HistoryPane`'s share button produced before this batch, so it
is every link anyone has ever been sent. It **redirects** rather than being a second
route, which means an old link upgrades itself: paste one, and what you can copy back out
is the new form. §5.

Two structural decisions are worth naming.

**The shell hangs off the root route.** There are five addresses and one screen. If each
address carried its own `component`, moving from `/db/0` to `/db/0/table/actor` would
unmount one component and mount another — and the shell is where the schema, the login
session, the column visibility and the pane toggles live. So the root route renders
`Screen`, the child routes render nothing, and the shell reads the matched path
parameters with `useParams({ strict: false })`. The root route never unmounts, which is
what makes selecting a table feel like a selection rather than a page load.

**The router type is registered.** Without

```ts
declare module "@tanstack/react-router" {
  interface Register { router: AppRouter }
}
```

`useParams`, `useSearch` and `navigate` all fall back to `RegisteredRouter`, which has no
routes in it — so `params.table` is `any` and `navigate({ to: "/db/$dbIndex" })` accepts
any string at all. That is exactly the class of boundary ADR 0001 decision 4 is about:
the `any` arrives from a library's inference rather than from an annotation anybody
wrote. The type-aware rules caught it: twelve `no-unsafe-*` errors in that one file
before the augmentation existed, and none after.

One house rule moved to accommodate it. `throw redirect({ to: … })` is TanStack Router's
only way to redirect out of a route's `beforeLoad`, and what `redirect()` returns is a
`Response` carrying the navigation options — not an `Error`, which
`@typescript-eslint/only-throw-error` (part of `strictTypeChecked`) refuses. The rule is
right in general, so `eslint.config.js` names the *type* rather than switching the rule
off: `{ allow: [{ from: "lib", name: "Response" }] }`, with the reasoning on it.
`src/router.tsx` is the only caller.

### `src/utils/appSearch.ts` — what a link is allowed to say

243 lines. It is a boundary in the same sense `api/schemas.ts` and `utils/queryRules.ts`
are: a link is a string somebody else typed. Three rules follow.

1. **It never throws.** TanStack Router lets `validateSearch` reject a location, which
   renders an error page instead of the application. A truncated `?query=` is not a
   reason to show a stranger an error page; it is a reason to open the table they asked
   for with an empty builder and *say so*.
2. **What could not be read is named, not swallowed.** `?rowLimit=` absent and
   `?rowLimit=lots` are different situations. That is batch 3's thesis — a
   well-formed-but-wrong input must be distinguishable from a missing one — applied to
   the address bar.
3. **Validation does not happen in `validateSearch`.** This one is a correction, found by
   driving the application rather than by reading, and it is the reason the module is
   shaped the way it is. See below.

> **What `validateSearch` returns is what goes in the address bar.**
> The first version validated there and returned an `unreadable: string[]` alongside the
> values, so that `Screen` could say what was wrong. TanStack Router re-stringifies the
> validated search into the location, and navigating to `/db/0/table/actor?rowLimit=lots`
> produced this in the address bar:
>
> ```
> /db/0/table/actor?rowLimit=lots&exactCount=perhaps&unreadable=%5B%22rowLimit%22%2C%22exactCount%22%5D
> ```
>
> — a diagnostic pasted into the link being diagnosed, and into the link the user then
> copies. `validateSearch` now only says which of the three parameters exist, and each
> one is handed on exactly as written; `readAppSearch` reads them, and `Screen` reports.
> `appSearch.test.ts` pins it: *"adds nothing to what the link carried"*.

The 2019 spellings round-trip. TanStack parses each search value with `JSON.parse` and
keeps the raw string when that fails, so `exactCount=true` arrives as the boolean and
`exactCount=True` as the string `"True"`; both are accepted, and so are `rowLimit=100`
and `rowLimit="100"`.

### Submit navigates

That is the whole batch, in one function. `RightPane.handleSubmit` used to compose a
PostgREST URL, stash it in state, push it onto the history pane's list through two parent
callbacks, and fire the request itself. It now puts the query in the address bar, and one
effect — keyed on the address — does the rest.

| | 2019 → batch 8 | now |
| --- | --- | --- |
| Submit | `setUrl(target)` + `requestRows(…)` + `addToHistory(url, rules)` | `onSubmit(query, rowLimit, exactCount)` → `navigate` |
| a saved query arriving | `rulesFromHistoryPane: unknown`, acknowledged by `changeRules(null)` so it would not load twice | `urlQuery: Nullable<Query>` — loading it twice is meaningless, it is the same value |
| the ten-row preview | a special case of "a new table was selected" | the state the URL expresses by saying nothing (`preview`) |
| Back | nothing | the previous query, re-run |

Two gates decide whether a request goes out at all, and both are new. **The schema has to
have arrived** — asking for a table the database does not have gets a 404 that PostGUI
would then have to explain as something other than "the server is down"; waiting costs
nothing, because the OpenAPI document is the same TanStack query `DbSchema` is already
reading. **A query has to be one this table can answer** — `Screen` refuses a query
naming columns the table does not have, and `RightPane` waits for the columns before
seeding the builder, because react-querybuilder renders a rule's field as a MUI `Select`
and an out-of-range value is a console warning. The console budget for this project is
zero.

### `HistoryPane`: 604 lines of `any` → 376 lines of TypeScript

It held **117 of the 586 remaining lint warnings** — the largest single block left after
batch 8 — in `newHistoryItem: any`, `historyArray: Array<any>`,
`deleteHistoryDialogVisibilityStyles: any` and `styleSheet: any`.

It maintained the history itself, from a prop: `RightPane` called
`addToHistory(url, rules)`, `App` put the pair in `state.newHistoryItem`, and
`componentDidUpdate` compared the prop against its own copy of it, pushed it onto
`state.historyArray`, and wrote `localStorage` from a `setState` callback. Three
components and two copies of the same list, to record that somebody pressed a button.

What it recorded was the **PostgREST** URL —
`http://localhost:3001/actor?and=(first_name.eq.PENELOPE)&limit=25000` — because in 2019
that was the only address the application had. Every fact it wanted to show had to be
recovered from that string by regular expression. And clicking an entry could not
*navigate*, because there was nowhere to navigate to: it called `changeTable` and
`changeRules` and relied on the two landing in an order neither of them controlled.

A history entry is a route now — `{ dbIndex, table, query }` — `src/utils/queryHistory.ts`
(299 lines) owns the storage and the schema, clicking an entry navigates, and a shared
link is `origin + href` from the router itself.

**Two stores, one of them read-only.** What this build writes lives under `queryHistory`;
the `[url, rules]` pairs written before this batch live under `localHistory` and are read
and converted on every read, never rewritten — the same rule batch 7 applied to the rule
format itself, so a downgrade finds `localHistory` as it left it. Converting a pair means
answering "which database is this?", which the stored URL does say: it begins with that
database's configured base URL.

### Four defects declared, not smuggled

- **The share button also opened the entry it was copying, and was mouse-only.** The link
  icon was a `<div>` (`ListItemIcon`) with an `onClick`, *inside* the `ListItemButton`, so
  React fired both handlers — copying a link loaded that query as a side effect — and a
  `<div>` takes no focus, so there was no way to share a query from the keyboard. It is an
  `IconButton` beside the row now, in the same place, with its own accessible name.
- **A failed copy said nothing at all.** `document.execCommand("Copy")` returns a boolean,
  the snackbar was shown only when it was `true`, and the `else` branch did not exist.
  This is the one clipboard call batch 8 could not replace, because reporting a failure
  means awaiting a promise. §6 has both outcomes.
- **The column rename rewrote the wrong text.** The display line was assembled into one
  string and then repaired with `displayStr.replace(columnName, displayName)`, which
  rewrites the first occurrence *anywhere* in the line — the value included. A rule
  reading `first_name contains first_name` renamed both halves. `queryLines` renames the
  field where the field is, and `queryHistory.test.ts` pins it.
- **Every rule line was laid out in a row.** The table name and each rule were siblings
  inside the list item, which makes them flex children: a nested query printed its table
  name on top of its first rule. Visible in §6's before/after pair.

One behaviour change falls out of the rewrite and is declared rather than smuggled: the
2019 list was **unbounded**, and its only protection was the `try/catch` around
`localStorage.setItem` that swallowed the quota error — so a long-lived install stopped
recording history and never said so. It is capped at 200 entries, newest kept, and a write
that fails reaches the console.

### Two lifecycle repairs the router forced

Both were found by driving the application, and both are now pinned.

**`DbSchema` oscillated between `/` and `/db/0`.** `componentDidUpdate`'s third branch
means "somebody else selected a table", and it tested for that with `state.table !==
props.table`. That was close enough while `changeTable` was a `setState` in the parent:
`handleTableClick` called `changeTable` and `changeColumns` from the same callback, so
both landed in one React batch. `changeTable` navigates now, and a navigation resolves in
a microtask while `changeColumns` is still a synchronous `setState` — so there is a render
in between carrying the *new* columns and the *old* table. It is a genuinely new props
object, so the `prevProps === this.props` guard batch 4 added does not catch it. The old
condition read it as "somebody selected no table", called `handleTableClick("")`, and
navigated to `/db/0`; the schema tree then selected the first table again. Landing on `/`
left the address at `/db/0` with nothing selected. Comparing `prevProps.table` with
`props.table` asks the question the branch actually means.

**A shared link lost its query a second after loading.** `DbSchema` re-asserts its
selection once the schema arrives — `handleTableClick(this.state.table, true)` — which was
also free when `changeTable` was a `setState` with an unchanged value. Every navigation
writes `search: {}`, so re-asserting the table stripped the `?query=` off the link: the
right 119 rows on screen, and `/db/0/table/film` in the address bar. `selectTable` returns
early for the table that is already selected. §7 shows the test failing when that guard is
removed.

## Testing proof

### 1. All four gates, from a cleared `dist/` and Vite cache

```
$ rm -rf dist node_modules/.vite

$ pnpm typecheck
$ tsc --noEmit
(no output — clean)

$ pnpm test
 Test Files  19 passed (19)
      Tests  249 passed (249)
   Duration  4.02s

$ pnpm lint
✖ 434 problems (0 errors, 434 warnings)

$ pnpm build
dist/assets/index-CKaVEUDG.css     23.77 kB │ gzip:   2.52 kB
dist/assets/index-BSzmBZCP.js   1,456.79 kB │ gzip: 449.52 kB
✓ built in 1.99s
```

185 tests became 249. The four new files are `src/utils/queryHistory.test.ts` (22),
`src/utils/appSearch.test.ts` (18), `src/components/HistoryPane.test.tsx` (11) and
`src/router.test.tsx` (10), which render the whole application and then read
`window.location`.

**Lint: 586 → 434.** `HistoryPane.tsx` gave up all 117 of its warnings and `App.tsx` all
35; both come off `legacyTypeScriptFiles` in `eslint.config.js` and are held to the full
standard from now on. Nothing rose. The five new `.ts`/`.tsx` files are at zero, with no
`any`, no `as` and no disable directives.

| file | before | after |
| --- | ---: | ---: |
| `src/components/HistoryPane.tsx` | 117 | 0 |
| `src/components/App.tsx` | 35 | 0 |
| everything else | 434 | 434 |
| **total** | **586** | **434** |

### 2. The signature proof: a link that works

A three-rule query with a nested OR group, built in the UI on `film`:
`rating = PG-13 AND (length > 150 OR rental_rate < 1)`. Headless Chrome has no address
bar, so the URL is drawn into the page at the bottom of each screenshot.

<figure>
<img src="assets/09-before-01-landing.png">
<figcaption>Before. The landing view. The address bar reads
<code>http://127.0.0.1:8771/</code>, and it will read that for the rest of the
session.</figcaption>
</figure>

<figure>
<img src="assets/09-before-02-query-url.png">
<figcaption>Before. The same three-rule query, submitted: 119 of 119 rows. The address bar
still reads <code>http://127.0.0.1:8771/</code>. There is nothing to copy.</figcaption>
</figure>

<figure>
<img src="assets/09-after-02-query-url.png">
<figcaption>After. The same query, the same 119 rows, and the query is in the address
bar.</figcaption>
</figure>

```text
address: /db/0/table/film?query={"combinator":"and","not":false,"rules":[
           {"field":"rating","operator":"=","value":"PG-13"},
           {"combinator":"or","not":false,"rules":[
             {"field":"length","operator":">","value":"150"},
             {"field":"rental_rate","operator":"<","value":"1"}]}]}&rowLimit=25000
chip   : "Displaying 119 of 119 rows"
```

That URL was then opened in a **fresh, isolated browser context** — a separate cookie and
storage jar, nothing carried over but the link itself.

<figure>
<img src="assets/09-after-03-shared-link.png">
<figcaption>The link pasted into a fresh browser context. Same builder, same 119 rows,
from the URL alone.</figcaption>
</figure>

```
storage in that context: ["queryHistory"]     (written by the visit, not read for it)
rules in the builder   : 3
chip                   : "Displaying 119 of 119 rows"
```

Checked against PostgreSQL rather than against the UI:

```
$ docker exec postgui-db psql -U postgres -d postgui -tAc \
    "select count(*) from film where rating = 'PG-13' and (length > 150 or rental_rate < 1);"
119
```

### 3. The landing route, and what `/` becomes

<figure>
<img src="assets/09-after-01-landing.png">
<figcaption>After. <code>http://127.0.0.1:8771/</code> opened; the address bar reads
<code>/db/0/table/film</code>. Opening the first table is <code>DbSchema</code> finishing
its load, not a navigation the user made, so it <em>replaces</em> — Back from here goes
where the user came from, not to a screen with nothing selected.</figcaption>
</figure>

`router.test.tsx` asserts both halves, including the replace:

```
 ✓ the landing route > opens the first table and says so in the address bar
 ✓ the landing route > replaces the landing entry rather than pushing over it
```

### 4. Back and forward move through real history

Driven in the browser: land on `/`, click `actor` in the schema tree, build
`first_name contains PE`, submit, then press Back twice and Forward twice.

```text
start     : /db/0/table/actor?query={…first_name contains PE…}&rowLimit=25000
            table=actor rules=1  Displaying 6 of 10 rows
back 1    : /db/0/table/actor
            table=actor rules=0  Displaying 10 of 200 rows
back 2    : /db/0/table/film
            table=film  rules=0  Displaying 10 of 1,000 rows
forward 1 : /db/0/table/actor
            table=actor rules=0  Displaying 10 of 200 rows
forward 2 : /db/0/table/actor?query={…first_name contains PE…}&rowLimit=25000
            table=actor rules=1  Displaying 6 of 10 rows
```

Back steps out of the query, then out of the table; Forward puts both back, builder and
result set together. Note that `back 2` lands on `film` rather than on an empty `/` —
that is the replace in §3.

("6 of 10" is not a miscount. The chip shows the rows returned against PostgREST's
`Content-Range` total, and without "Get exact row count" that total is the query
planner's *estimate* — `count=planned`. Six rows matched; the planner guessed ten. That
is 2019 behaviour and this batch does not change it.)

### 5. A link shared before the migration still loads

The 2019 share button produced `origin + "/queryBuilder/db/N/table/X?query=" +
encodeURIComponent(JSON.stringify(rules))`, where `rules` is jQuery-QueryBuilder's format
(`condition`, `valid`, a duplicated `id`/`field`, a `type` and an `input` per rule).

<figure>
<img src="assets/09-before-04-legacy-link.png">
<figcaption>Before. The 2019 link loads the builder — and shows the ten-row preview,
"Displaying 10 of 200 rows". The query is on screen but has not been
run.</figcaption>
</figure>

<figure>
<img src="assets/09-after-06-legacy-link.png">
<figcaption>After. The same link. The <code>/queryBuilder</code> prefix has been
redirected away, so the address bar now carries the canonical path — an old link upgrades
itself — and the query has been <em>run</em>: one row, PENELOPE GUINESS.</figcaption>
</figure>

Checked at the HTTP level:

```
$ curl -s "http://127.0.0.1:3001/actor?and=(first_name.ilike.*PE*,or(last_name.eq.GUINESS,actor_id.gt.150))&limit=25000"
[{"actor_id":1,"first_name":"PENELOPE","last_name":"GUINESS","last_update":"2024-09-30T17:32:40.627694+00:00"}]
```

```
 ✓ a shared link > loads a link written by jQuery-QueryBuilder in 2019
```

### 6. The history pane

The pane in these shots is reading a `localStorage` that has both formats in it: entries
written by jQuery-QueryBuilder in `localHistory`, entries written by batch 7's format in
`localHistory`, and entries written by this batch in `queryHistory`.

<figure>
<img src="assets/09-before-03-history.png">
<figcaption>Before. Table name and rule lines are siblings in the list item, so they lay
out in a row — the sixth entry prints <code>actor</code> on top of
<code>AND</code>.</figcaption>
</figure>

<figure>
<img src="assets/09-after-04-history.png">
<figcaption>After. One <code>ListItemText</code> per entry: table name, then the rules,
then "… 1 more" for what a hover would reveal. Every entry here came out of the same
<code>localStorage</code> as the shot above.</figcaption>
</figure>

The share button, read out of the running page. `writeText` was replaced with a capturing
stub because headless Chrome refuses clipboard access outright — which is itself the
second reading below:

```text
# with the clipboard available
navigated  : false                                  <- 2019: true, it opened the entry too
snackbar   : "Link copied!"
copied     : http://127.0.0.1:8771/db/0/table/film?query={"combinator":"and","not":false,
             "rules":[{"field":"rating","operator":"=","value":"PG-13"},{"combinator":"or",
             "not":false,"rules":[{"field":"length","operator":">","value":"150"},
             {"field":"rental_rate","operator":"<","value":"1"}]}]}

# with the clipboard denied (headless Chrome's default)
snackbar   : "PostGUI could not reach the clipboard. Check the browser's permissions
              for this page."                        <- 2019: nothing at all
```

```
 ✓ opening and sharing > navigates when an entry is clicked
 ✓ opening and sharing > does not open the entry when the share button is pressed
 ✓ opening and sharing > says so when the clipboard refuses
 ✓ what it shows > reads and converts an entry written before batch 9
 ✓ deleting > empties both stores, once confirmed
 …11 passed
```

### 7. The two lifecycle repairs, broken on purpose

`src/router.test.tsx` renders the whole application and then reads `window.location`. With
the `selectTable` early-return removed — the guard described in §"Two lifecycle repairs" —
four of its ten tests fail, and the one that names the defect is the third:

```
$ pnpm exec vitest run src/router.test.tsx
     × runs the query it carries and puts it in the builder                    1123ms
     × still has its query in the address bar once the schema has loaded       1126ms
     × loads a link written by jQuery-QueryBuilder in 2019                     1122ms
     × opens the table with an empty builder when the query cannot be read      161ms
 Tests  4 failed | 6 passed (10)
```

The `DbSchema` repair is pinned by the landing-route tests: with the old
`state.table !== props.table` condition the application never settles on a table at all,
so `renderApp`'s `waitFor(() => expect(window.location.pathname).toContain("/table/"))`
never resolves.

### 8. Malformed and hostile links

Every case below is a **full page load** of the URL in the running browser — not a
simulated navigation — read back out of the page. The rule throughout is that a link
PostGUI cannot honour leaves the user with a working application and a sentence, and that
the link itself is left exactly as it arrived so the reader can see what was wrong.

| the link says | what happens | what it says |
| --- | --- | --- |
| `?query={"combinator":"and","rules":[{"field"` (truncated) | table opens, builder empty, ten-row preview | *This link's saved query could not be read, so the query builder is empty.* |
| `?query={"rules":"all of them"}` (valid JSON, wrong shape) | same | same |
| `?query=…"operator":"DROP TABLE"…` | same — the operator table is a closed list | same |
| `?query=…"field":"nope"…` | table opens, query **not** run | *This link's query filters on `nope`, which `actor` does not have.* |
| `/db/0/table/nosuchtable` | no request is sent at all | *This database has no table called `nosuchtable`.* |
| `/db/9/table/actor` | database 0 is used | *This link names database 9, and this deployment has 1.* |
| `?rowLimit=lots&exactCount=perhaps` | defaults are used | *PostGUI could not read `rowLimit` in this link. PostGUI could not read `exactCount` in this link.* |
| `/totally/made/up` | the shell renders, the first table opens | *PostGUI has no page at that address.* |
| `?query=…"__proto__":{"polluted":true}` | query loads, `__proto__` is stripped by Zod | nothing — `Object.prototype.hasOwnProperty.call({}, "polluted") === false` |
| `?rowLimit=5&exactCount=True` (2019 spelling) | honoured | nothing — *Displaying 5 of 200 rows* |

<figure>
<img src="assets/09-after-07-broken-link.png">
<figcaption>A truncated <code>?query=</code>. The table is open, the builder is empty, the
preview is on screen, the link is untouched in the address bar, and the snackbar says
which part of the link could not be read.</figcaption>
</figure>

The notice **latches**. Some of these are about an address that then corrects itself —
`/totally/made/up` renders the shell, `DbSchema` opens the first table, and the router
replaces the address with `/db/0/table/film` about a second later. A message that
disappears when the problem is worked around is a message nobody reads.

Six of the ten rows are also `router.test.tsx` tests, so they fail if a message stops
being said:

```
 ✓ an address this application does not have > renders the database and says what happened
 ✓ an address this application does not have > says so when the database index is not one this deployment has
 ✓ an address this application does not have > says so when the table is not one this database has
 ✓ an address this application does not have > opens the table with an empty builder when the query cannot be read
 ✓ an address this application does not have > says which column a query names that the table has not got
```

### 9. The console is still at zero

`devserver.sh restart`, then a full page load of `/db/0/table/film`, logged in, row
editing on:

```
msgid=2738 [debug] [vite] connecting...
msgid=2739 [debug] [vite] connected.
msgid=2740 [info]  Download the React DevTools for a better development experience …
```

Three lines. Nothing else — no MUI out-of-range value from a rule the field list does not
have, no duplicate React keys, no `colDef` warning from the grid.

`src/App.test.js` still pins the lifecycle reading, and this batch made it **stronger**
rather than weaker. `RouterProvider` resolves its first match after mount rather than
during it, so a synchronous `render(<App/>)` now returns an empty container — which would
have made `expect(offendingComponents()).toEqual([])` pass by measuring a tree that had
not been built. The three tests in that file now `await screen.findByText("Query
Builder")` first, and the canary is untouched:

```
 ✓ renders without crashing
 ✓ renders the three-pane shell
 ✓ names no component in React's legacy-lifecycle warning
```

<figure>
<img src="assets/09-after-08-logged-in.png">
<figcaption>Logged in as <code>admin@postgui.local</code> with row editing on, at
<code>/db/0/table/film</code>. Checkbox selection, editable cells and the edit card are
unchanged; the address bar is the only difference from batch 8.</figcaption>
</figure>

### 10. `key={table}`, and what is deliberately not in the URL

The brief warned that the grid's `key={table}` would fight this batch: batch 6 made sort
and page reset on a table change by design, using a remount to do it.

**Sort order and page number are not in the URL, and that is a decision rather than an
omission.** Three reasons, in increasing order of weight:

1. `DataTable` renders `<DataGrid key={table}>`, so a table change remounts the grid and
   discards uncontrolled grid state — which is the *point* of the key.
2. Making sort and page survive that would mean controlling them
   (`sortModel`/`paginationModel` fed from the URL), which undoes the reset-on-table-change
   the remount exists to produce — and re-opens batch 6's other reason for the key, a sort
   model naming the previous table's columns.
3. Route history **is** the query history now. Every sort click and every page step would
   become an entry in it, and in the history pane. What a link is for here is the query.

The brief's real requirement — *do not let a remount silently discard URL state* — is met
by construction: nothing this batch puts in the URL is owned by the grid. `dbIndex`,
`table`, `query`, `rowLimit` and `exactCount` are all read by `Screen` and `RightPane`,
which sit **above** the remounting `DataGrid`, so a table change re-reads them from the
route rather than losing them. The reasoning is written out on `AppSearch` and at the top
of `Screen.tsx` so the next batch does not have to re-derive it.

### 11. What TanStack Router costs, measured

Batches 6, 7 and 8 measured a dependency's marginal cost by building with it stubbed out
rather than by inferring it from a version-to-version delta. Same method: a
`resolve.alias` pointing `@tanstack/react-router` at a nine-line module exporting the same
names `src/router.tsx` imports, so rollup resolves them and drops the real package. Both
builds are of **this** tree, from a cleared `dist/` and Vite cache; both gzip figures are
`zlib.gzipSync(level: 9)` over the emitted file, so they are comparable to each other.

| build | raw | gzip |
| --- | ---: | ---: |
| with the router | 1,456.79 kB | 448.69 kB |
| router stubbed | 1,381.42 kB | 422.80 kB |
| **marginal cost** | **+75.37 kB** | **+25.89 kB** |

Against batch 8's bundle the whole-batch delta is **+78.01 kB raw / +27.33 kB gzipped**
(1,378.78 → 1,456.79 kB; 422.19 → 449.52 kB, as Vite reports it). So the router accounts
for 75.4 kB of the 78.0, and the remaining ~2.6 kB is the balance of everything else this
batch did: `router.tsx`, `appSearch.ts`, `queryHistory.ts` and `Screen.tsx` added, against
`App.parseURL`, two thirds of `HistoryPane` and two dead `library.ts` helpers removed.

It goes the wrong way, which is what the brief asked to be reported honestly. It is also
the largest single addition left in the bundle after `@mui/x-data-grid` (483 kB), and like
the grid it is a candidate for batch 11's code splitting only in part — the router has to
be present to decide what to load.

### 12. Line counts

| | before | after |
| --- | ---: | ---: |
| `src/components/App.tsx` | 577 | 130 |
| `src/components/Screen.tsx` | — | 470 |
| `src/router.tsx` | — | 316 |
| `src/utils/appSearch.ts` | — | 243 |
| `src/components/HistoryPane.tsx` | 604 | 376 |
| `src/utils/queryHistory.ts` | — | 299 |

`App.tsx` is 130 lines of theme and providers; the 432-line `Layout` class is gone, and
with it sixteen `this.method = this.method.bind(this)` lines and the module-level
`let auth: Nullable<Auth> = null` that made two mounted copies of the application share
one session.

## What this changes for later batches

- **Batch 10 (React 19, closing the type system)** has three fewer files to convert than
  it expected: `HistoryPane.tsx` and `App.tsx` are off `legacyTypeScriptFiles`, which now
  holds only `DbPicker.tsx`, `LoginDialog.tsx` and `SubmitButton.tsx` (34 warnings
  between them). The `.js` grace list is untouched — `NewRow.js` (125), `EditCard.js`
  (112) and the two `FeatureDiscoveryPrompt` files (82) are 319 of the remaining 434. One
  new constraint: `src/router.tsx` carries a `declare module` augmentation registering the
  router type, and it is load-bearing rather than decorative — remove it and twelve
  `no-unsafe-*` errors come back.
- **Batch 11 (E2E, code splitting, deploy)** gains and loses something. It gains real
  addresses: a Playwright test can now navigate to `/db/0/table/film?query=…` instead of
  driving the query builder click by click, which makes an E2E suite dramatically cheaper
  to write and much less brittle. It loses a little room on the bundle: +75 kB of router
  sits above any split point, because the router is what decides which chunk to load.
  The deployment requirement it might have acquired — the built artifact is a directory of
  static files and now has client-side routes, so the server has to return `index.html`
  for any unmatched path — **is already met**, and that is worth checking rather than
  assuming. `scripts/Sample NGINX Config File.txt` has carried
  `location / { try_files $uri /index.html; }` since 2019, because `App.parseURL` needed
  deep paths too. `vite preview` answers a cold `GET /db/0/table/film` with 200 and the
  application shell:

  ```
  $ pnpm build && pnpm preview
  $ curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:8771/db/0/table/film
  200
  ```
