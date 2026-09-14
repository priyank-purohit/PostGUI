---
batch: 7
name: jQuery-QueryBuilder to react-querybuilder
phase: C — Features
status: complete
commits: a453a1c, 0903298, 18334f3, 5bdd4f9
---

## Purpose

The query builder is the core of PostGUI — it is how a user turns a schema into a PostgREST
query without writing one. It was driven by `jQuery-QueryBuilder` 2.5: a jQuery instance
manipulating DOM nodes underneath a React tree that believed it owned them. `RightPane.js`
held sixteen reads of a ref pointing at a `<div>` the plugin controlled, destroyed and
rebuilt the plugin on every parent render, and mirrored five props in `this.state` so that
lifecycle could work out what had changed. Three quarters of the file existed because the
builder's state lived outside React.

Replacing it with `react-querybuilder` and `@react-querybuilder/material` removes jQuery
from the project entirely and puts the builder's state inside React, where batch 9 can put
it in the URL.

It also fixes the defect four batches have worked around: **the landing route rendered
nothing.** `film.special_features` is `text[]`, PostgREST types it `"array"`, `getQBFilters`
passed that string through unmapped, and the plugin threw `ConfigError: Invalid type
"array"` — unhandled, so React unmounted the whole tree. Every screenshot in batches 5 and
6 was taken on `/db/0/table/actor/` because of it.

## Work summary

### Dependencies

| | from | to |
| --- | --- | --- |
| builder | `jQuery-QueryBuilder` **2.5.2** | `react-querybuilder` **8.23.1** |
| MUI adapter | — | `@react-querybuilder/material` **8.23.1** |
| DOM library | `jquery` **3.7.1** | none |
| templating | `dot` **1.1.3** | none |
| builder CSS | `src/styles/QueryBuilder.css`, 469 hand-written lines | `react-querybuilder/dist/query-builder.css` |
| globals | `src/vendor/jquery.js`, `src/vendor/queryBuilder.js` | none |
| patches | `patches/jQuery-QueryBuilder@2.5.2.patch` + `patchedDependencies` | none |

`dot` was declared for one reason: `jQuery-QueryBuilder/dist/js/query-builder.js` line 11
does `require('dot/doT')`. Checked before removing it — `grep -rn "\bdot\b" src/` matched
only the comment in `src/vendor/queryBuilder.js` that explained why it was there.
`jquery-extendext` went with it as a transitive dependency.

```
$ grep -c "jquery\|jQuery" pnpm-lock.yaml
0
$ /bin/ls node_modules | grep -iE "jquery|^dot$"
(no output)
```

`react-querybuilder@8` declares `@reduxjs/toolkit` and `react-redux` as **dependencies**,
not peers — it keeps the query in an internal Redux store. That is a real cost and it is
measured in §11 rather than waved at.

### `RightPane.js` → `RightPane.tsx`

892 lines of JavaScript became 671 lines of TypeScript. The code shrank by more than the
file: **733 lines of code became 449**, and comments went 89 → 175.

| jQuery-QueryBuilder | react-querybuilder |
| --- | --- |
| `$(el).queryBuilder({ filters, rules, plugins })` on a `<div>` a ref points at | `<QueryBuilder fields={...} query={...} onQueryChange={...} />` |
| `queryBuilder("destroy")` then re-init, from `componentDidUpdate` | `setQuery(EMPTY_QUERY)` in an effect keyed on `[dbIndex, table]` |
| `queryBuilder("getRules")` on Submit | `query`, which React has held all along |
| `DEFAULTS.operators` / `DEFAULTS.lang` mutated globally before each build | one operator table in `utils/queryRules.ts` |
| `filters: [{ id, label, type, input, values, operators }]` | `fields: Field[]` — `name`, `label`, `operators`, `valueEditorType`, `inputType`, `values` |
| `plugins: ["not-group"]` | `showNotToggle` |
| `getRules()` returning `null` for an invalid query | `isCompleteQuery(query)` |
| Bootstrap 3 markup styled by 469 local lines | MUI components through `QueryBuilderMaterial` |

Five mechanisms are worth naming because they are not mechanical translations.

**The re-render guard became a dependency array.** `componentDidUpdate` carried
`if (prevProps === this.props) return;`. It was load-bearing: `componentWillReceiveProps`,
which batch 4 converted it from, fired only when the *parent* re-rendered, while
`componentDidUpdate` also fires after the component's own `setState` — and this component
called `setState` on every row-limit keystroke, every checkbox and every submission.
Without it, each `setState` re-entered the lifecycle, which called `setState` again,
forever. React's update-depth guard never catches that, because no render is involved.

A function component does not need the identity test, because it has what the identity
test was approximating. `useEffect` runs when a *named* value changes, so a `setState` that
does not touch that value cannot re-trigger it. Two effects carry what the guard carried:
`[dbIndex, table, databaseUrl, requestRows]` for the one that clears the builder and reads
a preview, and `[rulesFromHistoryPane, columns, changeRules]` for the one that loads a
saved query. `react-hooks/exhaustive-deps` checks them, which nothing checked about the
guard. §4 shows both halves failing when the arrays are wrong.

**Rows are a `useMutation`.** `submitLoading`, `submitError`, `submitSuccess` and a
`setTimeout` to clear them were a mutation state machine written out by hand; they are
`rowsRequest.status` now.

Batch 6's note here was wrong and this batch is where it shows. It expected `useQuery` to
make `invalidateRowQueries()` sufficient on its own and let `refreshRows` be deleted. Rows
cannot be a query: pressing Submit twice against an unchanged URL must ask the server twice
— that is the whole point of the tool — and a `useQuery` keyed on that URL would be asked
to refetch a key it already holds. So `refreshRows` survives, and what it does is invalidate
and re-run the mutation. The mutation function still goes through `queryRows`, so the
request still lands in TanStack's cache with an `AbortSignal` TanStack owns, and
`cancelRowQueries()` still aborts it — the Cancel affordance is unchanged and
`queries.test.ts` needed no edit.

**The `type="subtitle1"` headings became `variant=`.** `Typography type=` has not been a
prop since Material-UI v1; MUI spreads it onto the DOM node, so "Query Builder", "Options"
and "Query Results" have been rendering as `body1` paragraphs for years. They are the
`subtitle1` and `body1` the author asked for, which makes the first and third real `<h6>`
elements. Declared because it changes the accessibility tree, not just the pixels.

**Three snackbar timers are gone.** `this.timer` chains that showed a message and cleared
it 2,500 or 8,000 ms later are `autoHideDuration` on the MUI `Snackbar`.

**The rows carry the table they came from.** `RowsView.table` is not decoration — see
defect 2 in §8.

### `src/utils/queryRules.ts` — the saved-query boundary

229 lines of code and 236 of comment. It owns four things that used to live in three places
and share no definition of what a rule *is*:

- **The type.** `Query` is react-querybuilder's `RuleGroupType` narrowed so a rule's value
  is `string | number | boolean | null` rather than the library's `any`. That single
  narrowing is what keeps `no-unsafe-member-access` quiet across the whole builder without
  one assertion.
- **The schema.** `parseSavedQuery(unknown)` returns a `Query` or `null`. A saved query
  arrives from `localStorage.localHistory` or the `?query=` parameter of a shared link,
  both of which anyone can edit, and `JSON.parse` returns `any` — so it is a boundary in
  exactly the sense ADR 0001 decisions 4–6 mean, and it gets the same treatment a PostgREST
  response gets.
- **The operators.** One table: name, label, the PostgREST operator it becomes, and how its
  value is spelled. `library.getQueryFields` decides which subset a column offers; this
  decides what each one means.
- **The filter.** `buildFilterParam(query)` is `RightPane.recursiveRulesExtraction` moved
  out of the component and given a type, kept character-for-character compatible with it.

`App.parseURL` — the last unguarded `JSON.parse` in the application after batch 3 typed the
PostgREST boundary — now goes through `parseSavedQueryJson`. Before: `JSON.parse` on a
string taken straight out of the address bar, inside the constructor, annotated
`Nullable<string>` while actually holding an object. Malformed JSON threw a `SyntaxError`
before `this.state` was assigned; well-formed JSON of the wrong shape reached the plugin and
threw there.

`rulesFromHistoryPane` is typed **`unknown`**, which is the honest type rather than a looser
one: the history pane hands it straight out of `localStorage`, and what is in there was
written by two different builders.

### The saved format was migrated, and old queries are converted on read

The brief said "migrate the saved-query format, or convert it explicitly. Decide and
document which." **Both, and the split is deliberate.**

What is *written* is react-querybuilder's `RuleGroupType`. What is *read* is either.

```json
// jQuery-QueryBuilder, still in localStorage and in every link shared before this batch
{"condition":"AND","not":false,"valid":true,
 "rules":[{"id":"first_name","field":"first_name","type":"string",
           "input":"text","operator":"equal","value":"PENELOPE"}]}

// what is written now
{"combinator":"and","not":false,
 "rules":[{"field":"first_name","operator":"=","value":"PENELOPE"}]}
```

Migrating rather than adapting is the decision, and the reason is batch 9: a query that is
going into the URL as a route search param should be the query builder's own type, not a
translation of a dead library's serialization that every reader would have to learn. The
new shape drops what was redundant — `condition` → `combinator`, no duplicated `id`/`field`,
no `type`/`input` (the *field* knows those, not the rule), no `valid` flag (validity is
computed, not remembered).

Converting rather than rewriting is the other half. `parseSavedQuery` tries the current
schema first and jQuery-QueryBuilder's second; **nothing rewrites `localStorage` in place**,
so an entry written in 2019 stays as it was written and is converted each time it is read.
Downgrading the application does not lose history.

`toSavedQuery` strips the builder's internal UUIDs (`id`, `valueSource`) before a query is
written down, by running it back through its own schema. That is worth about 55 characters
per rule in a link someone is about to paste into a chat window.

One conversion is not lossless and it is an improvement: **a legacy query naming an operator
this build cannot compose is rejected rather than silently turned into `eq`.**
`translateOperatorToPostgrest` ended in `return "eq"`, so a typo in a hand-edited link
became an equality test against the value.

### The array type mapping, and what the operators should be

`getQueryFields` replaces `getQBFilters`. The old mapping was one line:

```ts
type = pgRestType === "number" || pgRestType === "numeric" ? "double" : pgRestType;
```

Every other OpenAPI type went through untouched, into a `filters` option the plugin
validates against a closed list. The mapping is **total** now: `integer`, `number`/`numeric`
→ `double`, `boolean`, `array`, and everything else — including a type no version of
PostgREST emits yet, and including a column PostgREST gives no `type` at all (pagila's
`actor_info.film_info` is `jsonb`, which arrives with a `format` and no `type`) — reads as
text and gets the text operators. A query builder that cannot filter a column perfectly is
useful; one that unmounts the application is not.

**Array columns get five operators**, and the choices are the substantive part:

| operator | label | PostgREST | PostgreSQL |
| --- | --- | --- | --- |
| `arrayContains` | contains all of | `cs` | `@>` |
| `arrayContainedBy` | is contained by | `cd` | `<@` |
| `arrayOverlaps` | overlaps | `ov` | `&&` |
| `notNull` | is not null | `not.is` | `IS NOT NULL` |
| `null` | is null | `is` | `IS NULL` |

The three set operators take the same comma-separated list `in` already takes —
`Trailers,Commentaries` — and `buildFilterParam` wraps it in the `{}` PostgreSQL wants, so
no new input affordance is needed. Two omissions are deliberate:

- **No `=` / `!=`.** Equality against a whole array is a comparison a user almost never
  wants (order and duplicates count), and it is the one place where getting the `{a,b}`
  literal's quoting wrong changes the answer silently rather than erroring.
  `arrayContains` with every element is the same query, spelled safely.
- **No string `contains`.** `ilike` on a `text[]` is a type error at the database. Offering
  an operator that always 500s is worse than not offering it.

`arrayContains` is first in the list, because react-querybuilder takes a new rule's default
operator from the head of it — which is why `operatorOptions` preserves the caller's order
instead of the table's.

### Two repairs declared, not smuggled

- **`regex` mapped to `rx`, which is not a PostgREST operator and never has been.** A live
  v16.3 server answers `PGRST100 … unexpected "r" expecting "not" or operator (eq, gt, ...)`.
  It is only offered when a database sets `regexSupport` in `config.json`, which no shipped
  configuration does, so the broken mapping was unreachable and stayed unnoticed. It is
  `match` (PostgreSQL's `~`) now.
- **Numeric `in` has never worked.** `getQBFilters` forced a text input for `integer` and
  `double`, but jQuery-QueryBuilder then validated the field as an integer, so `1,2,3` was
  rejected and `getRules()` returned `null` — the query submitted as a bare `?limit=N` with
  an "Incomplete query" snackbar. Measured on the pre-migration application in §5. There is
  no validator in the way now.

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
 Test Files  13 passed (13)
      Tests  143 passed (143)
   Duration  3.39s

$ pnpm lint
✖ 874 problems (0 errors, 874 warnings)

$ pnpm build
dist/assets/index-CKaVEUDG.css     23.77 kB │ gzip:   2.52 kB
dist/assets/index-CMGUNIyM.js   1,510.75 kB │ gzip: 456.33 kB
✓ built in 1.83s
```

74 tests became 143. The three new files are `src/utils/queryRules.test.ts` (51),
`src/utils/library.test.ts` (11) and `src/components/RightPane.test.tsx` (9, replacing the
old file's 2).

### 2. `/` renders — this batch's signature proof

<figure>
<img src="assets/07-before-01-landing-white.png">
<figcaption>Before. <code>http://127.0.0.1:8771/</code> with the backend up, on a freshly
reset pagila. Nothing. Not a blank layout — an unmounted tree.</figcaption>
</figure>

Read out of the page at that moment:

```
[error] Uncaught ConfigError: Invalid type "array"
[error] The above error occurred in the <RightPane> component:
            at RightPane (http://127.0.0.1:8771/src/components/RightPane.js:28:5)
            …
        Consider adding an error boundary to your tree to customize error handling behavior.
[error] Uncaught ConfigError: Invalid type "array"
```

<figure>
<img src="assets/07-after-01-landing-renders.png">
<figcaption>After. The same URL. The landing view selects <code>film</code>, the builder is
an empty AND group, and the first ten rows are on screen — including
<code>special_features</code>, the column that used to bring the page down.</figcaption>
</figure>

Console on that page, after a `devserver.sh restart`:

```
msgid=1736 [debug] [vite] connecting...
msgid=1737 [debug] [vite] connected.
msgid=1738 [info]  Download the React DevTools for a better development experience …
```

Three lines. Nothing else.

### 3. The array operators, end to end against the live backend

<figure>
<img src="assets/07-after-03-array-filter.png">
<figcaption><code>special_features</code> selected on <code>film</code>. The operator list
is <em>contains all of / is contained by / overlaps / is not null / is null</em>, and
<em>contains all of</em> is the default because it is first.</figcaption>
</figure>

<figure>
<img src="assets/07-after-04-array-results.png">
<figcaption>Submitted. 535 of 535 rows, every one of them carrying
<code>Trailers</code>.</figcaption>
</figure>

```text
url  : http://localhost:3001/film?and=(special_features.cs.{Trailers})&limit=25000
saved: {"combinator":"and","not":false,
        "rules":[{"field":"special_features","operator":"arrayContains","value":"Trailers"}]}
chip : "Displaying 535 of 535 rows"
```

Checked against PostgreSQL rather than against the UI:

```
$ docker exec postgui-db psql -U postgres -d postgui -tAc \
    "select count(*) from film where special_features @> '{Trailers}';"
535
```

The three operators were verified at the HTTP level first, because `cs`/`cd`/`ov` are not
operators this codebase had ever emitted:

```
$ curl -s "$B/film?special_features=cs.{Trailers}&limit=1&select=film_id,title,special_features"
[{"film_id":7,"title":"AIRPLANE SIERRA","special_features":["Trailers","Deleted Scenes"]}]
$ curl -s "$B/film?special_features=ov.{Trailers,Commentaries}&limit=1&select=film_id,title,special_features"
[{"film_id":483,"title":"JERICHO MULAN","special_features":["Commentaries"]}]
$ curl -s "$B/film?special_features=cd.{Trailers,Commentaries,...}&limit=1&select=film_id,title,special_features"
[{"film_id":483,"title":"JERICHO MULAN","special_features":["Commentaries"]}]
```

And the mapping is pinned by `src/utils/library.test.ts`, whose fixture carries the two
shapes that used to be fatal — `{"type":"array","format":"text[]"}` and a `jsonb` column
with no `type` at all:

```
 ✓ gives an array column PostgREST's three set operators and the null tests
 ✓ defaults an array column to `contains all of`, not `is null`
 ✓ does not offer an array column the string `contains`
 ✓ treats a column PostgREST gives no type as text
 ✓ treats a type this build has never heard of as text
 ✓ keeps the 2019 mapping for the types it did recognise
 ✓ gives numeric columns the comparison operators and a text input
 …11 passed
```

### 4. The re-render guard, and what it actually pinned

**A correction to the brief.** It says the guard is pinned by a test that fails with
`expected 50 to be less than or equal to 4`. That test is `DbSchema.test.tsx`'s "selecting
the first table settles", and it renders `DbSchema`, not `RightPane`. `RightPane.test.js`
rendered the component once with static props and asserted on two strings, which cannot see
a loop that needs a state change to start. **The guard was unpinned.** Its replacement is
not.

`RightPane.test.tsx` asserts the two properties the guard bought, by counting the row reads
that reach the network:

```
 ✓ reads the rows of the selected table once on mount
 ✓ does not re-read rows when its own state changes
 ✓ settles when the parent re-renders in response to a submitted query
```

Both were then broken on purpose, to check that the tests can see it.

**Widen a dependency array** — add `rowLimit` to the effect that reads the preview:

```
 × does not re-read rows when its own state changes
   AssertionError: expected 2 to be 1
 Tests  1 failed | 8 passed (9)
```

**Remove one entirely** — `useEffect(() => { … })` with no array at all:

```
$ pnpm exec vitest run src/components/RightPane.test.tsx --testTimeout=4000
 RUN  v4.1.11 /Users/priyankpurohit/Code/github/PostGUI
(nothing further; killed by a watchdog after 70 s)
```

No output, no failure, no return — which is exactly what batch 4 recorded when the same
loop existed one component up: *"the symptom was a hung test run, not a failure."* Worth
knowing that CI would catch this as a job timeout rather than a red test.

### 5. The URLs are the same URLs

Every expectation below was read off the **running 2019 application** before the swap, by
building the rule in jQuery-QueryBuilder and pressing Submit, then read off the running
application after. Not derived from the implementation.

| rule | pre-migration URL | post-migration URL |
| --- | --- | --- |
| `first_name equal PENELOPE` | `?and=(first_name.eq.PENELOPE)&limit=25000` | identical |
| `first_name contains PE` | `?and=(first_name.ilike.*PE*)&limit=25000` | identical |
| `first_name in NICK,ED` | `?and=(first_name.in.(NICK,ED))&limit=25000` | identical |
| `last_name is_not_null` | `?and=(last_name.not.is.null)&limit=25000` | identical |
| `last_name is_null` | `?and=(last_name.is.null)&limit=25000` | identical |
| `first_name equal O'HARA` | `?and=(first_name.eq."O'HARA")&limit=25000` | identical |
| `PE AND (GUINESS OR >150)` | `?and=(first_name.ilike.*PE*,or(last_name.eq.GUINESS,actor_id.gt.150))&limit=25000` | identical |
| `actor_id in 1,2,3` | `http://localhost:3001/actor` — **`getRules()` returned `null`** | `?and=(actor_id.in.(1,2,3))&limit=25000` |

The last row is the numeric-`in` repair. Everything else is byte-identical, and the nested
case is the interesting one because the recursion had to be ported exactly:

```text
before: http://localhost:3001/actor?and=(first_name.ilike.*PE*,or(last_name.eq.GUINESS,actor_id.gt.150))&limit=25000
after : http://localhost:3001/actor?and=(first_name.ilike.*PE*,or(last_name.eq.GUINESS,actor_id.gt.150))&limit=25000
rows  : 1  ("Displaying 1 of 3 rows")  — the same single row, PENELOPE GUINESS
```

#### One thing learned about PostgREST while writing the tests

The 2019 code wraps a value in `"` when it contains a non-word character, for `=`, `!=` and
`contains`. Checked on a live v16.3 server, that rule is **only** correct because every URL
this builder composes goes through `and=(...)`:

```
$ curl -s "$B/actor?first_name=eq.%22NICK%22&limit=2"            # bare filter
[]
$ curl -s "$B/actor?and=(first_name.eq.%22NICK%22)&limit=2"      # inside and=()
[{"first_name":"NICK"}, {"first_name":"NICK"}]
```

Quotes are stripped inside the logical-operator syntax and are part of the literal outside
it. Wildcards survive the quoting (`and=(title.ilike."*ACADEMY DINO*")` matches). The
behaviour is preserved as-is; this is recorded because the test expectation looked wrong
until the server settled it.

### 6. Before and after, one state at a time

**The empty builder.**

<figure>
<img src="assets/07-before-02-builder-empty.png">
<figcaption>Before. Bootstrap 3 markup styled by 469 local lines: a bordered panel, a small
green "Add rule"/"Add group" pair, a NOT button beside an AND/OR radio pair, and one
placeholder rule reading <code>------</code> with its own grey Delete button — jQuery-Query-
Builder always starts with an empty rule.</figcaption>
</figure>

<figure>
<img src="assets/07-after-02-builder-empty.png">
<figcaption>After. A MUI select for the combinator, a Switch for NOT, outlined ADD RULE and
ADD GROUP. No placeholder rule: an empty group is a legal state, and pressing Submit on it
produces the same "Incomplete query" the placeholder used to. The group reads as a group
because it has a tinted box, which is the same affordance the old panel had.
(Row 2 is missing from this reading and row 11 has moved up: an <code>UPDATE</code> earlier
in the session moved that row in PostgreSQL's heap, and the preview query has no
<code>ORDER BY</code>. Not a grid behaviour.)</figcaption>
</figure>

**A filter under construction.**

<figure>
<img src="assets/07-before-03-filter-under-construction.png">
<figcaption>Before. <code>first_name contains PE</code>. Two bare
<code>&lt;select&gt;</code> elements and a text input the plugin templated by hand; the
value box is underlined because <code>QueryBuilder.css</code> restyled it to look like
Material.</figcaption>
</figure>

<figure>
<img src="assets/07-after-05-filter-under-construction.png">
<figcaption>After. The same rule. The selects are MUI <code>Select</code>s and the value is
a MUI <code>TextField</code>, so they are Material rather than styled to resemble it —
they carry the theme's focus ring, keyboard behaviour and label conventions for free. The
row's remove control is an outlined ✕ where the old one was a grey "Delete".</figcaption>
</figure>

**A submitted query.**

<figure>
<img src="assets/07-before-04-submitted-results.png">
<figcaption>Before. Six rows, "Displaying 6 of 10 rows".</figcaption>
</figure>

<figure>
<img src="assets/07-after-06-submitted-results.png">
<figcaption>After. The same six rows, the same chip, from the same URL. The grid below the
builder is batch 6's and is untouched.</figcaption>
</figure>

**A multi-rule group.**

<figure>
<img src="assets/07-before-05-multi-rule-group.png">
<figcaption>Before. <code>first_name contains PE</code> AND a nested OR group. Nesting is
shown by a second bordered panel indented inside the first.</figcaption>
</figure>

<figure>
<img src="assets/07-after-07-multi-rule-group.png">
<figcaption>After. The same query. The nested group has its own box and the rules inside it
are connected to it by tree lines. Those lines are the reason this batch imports
<code>query-builder.css</code> rather than the layout-only stylesheet — see defect 3 in §8.
</figcaption>
</figure>

**The logged-in editing state.**

<figure>
<img src="assets/07-before-06-logged-in-editing.png">
<figcaption>Before. Logged in as <code>admin@postgui.local</code> with "Enable table edit
feature" on: the builder, the grid with editable cells and a checkbox column, the edit card
and the download card.</figcaption>
</figure>

<figure>
<img src="assets/07-after-11-logged-in-editing.png">
<figcaption>After. The same state, with a query loaded from the history pane. Everything
below the builder is unchanged — <code>EditCard</code>, <code>NewRow</code> and
<code>Downloads</code> receive the same props they always did, with one rename
(<code>qbFilters</code> → <code>columnFields</code>).</figcaption>
</figure>

**"Incomplete query" still means what it meant.**

<figure>
<img src="assets/07-after-13-incomplete-query.png">
<figcaption>Submit with an empty builder. The snackbar reads "Incomplete query", the query
runs as a bare <code>?limit=25000</code>, and the history entry is
<code>["http://localhost:3001/actor", null]</code> — which the history pane renders as "Get
random rows...". Verbatim from the path jQuery-QueryBuilder's <code>getRules()</code>
returning <code>null</code> used to take.</figcaption>
</figure>

### 7. The saved-query path, end to end, with a query built before the migration

The exact `localStorage.localHistory` value was read off the running application immediately
before the swap and written back afterwards. It is jQuery-QueryBuilder's format, byte for
byte:

```json
["http://localhost:3001/actor?and=(first_name.eq.PENELOPE)&limit=25000",
 {"condition":"AND","rules":[{"id":"first_name","field":"first_name","type":"string",
   "input":"text","operator":"equal","value":"PENELOPE"}],"not":false,"valid":true}]
```

<figure>
<img src="assets/07-after-09-history-both-formats.png">
<figcaption>The history pane with both formats in it. The entries written since the swap
and the ones written before it render identically, because <code>parseSavedQuery</code>
converts on read and the operator labels accept both vocabularies —
<code>first_name = PENELOPE</code> at the bottom is the legacy entry, whose stored operator
is <code>equal</code>.</figcaption>
</figure>

<figure>
<img src="assets/07-after-10-legacy-query-loaded.png">
<figcaption>The legacy entry clicked. It loads into react-querybuilder as
<code>first_name = PENELOPE</code>.</figcaption>
</figure>

Submitted:

```text
url             : http://localhost:3001/actor?and=(first_name.eq.PENELOPE)&limit=25000
                  (byte-identical to the URL stored with the 2019 entry)
rows            : PENELOPE GUINESS, PENELOPE PINKETT, PENELOPE CRONYN, PENELOPE MONROE
written back as : {"combinator":"and","not":false,
                   "rules":[{"field":"first_name","operator":"=","value":"PENELOPE"}]}
legacy entry    : still in localStorage, unmodified
```

**Shared links, all four cases**, driven by navigating to the URL:

| `?query=` | result |
| --- | --- |
| current format, `last_name contains WAHL` | loads: `last_name` / `contains` / `WAHL` |
| jQuery-QueryBuilder format, `first_name equal NICK` | loads: `first_name` / `=` / `NICK` |
| `{not json` | app renders, empty builder, no console error |
| `{"combinator":"xor","rules":[{"field":"a"}]}` | app renders, empty builder, no console error |

The last two are the ones that mattered: under the old code the first threw a `SyntaxError`
out of `App`'s constructor and the second threw inside the plugin, and either way the tree
failed to mount.

`src/utils/queryRules.test.ts` pins the boundary with 51 tests, of which 20 are malformed
input:

```
 ✓ rejects null / undefined / a string / a number / an array / an empty object
 ✓ rejects a group with no combinator
 ✓ rejects a group whose combinator is not and/or
 ✓ rejects a group whose rules are not an array
 ✓ rejects a rule with no field / whose field is empty / with no operator
 ✓ rejects a rule naming an operator this build does not have
 ✓ rejects a rule whose value is an object
 ✓ rejects a nested group that is itself malformed
 ✓ rejects an unknown operator rather than silently composing eq
 ✓ returns null rather than throwing on "" / "{" / "not json at all" / "[1,2,3]" / "\"a string\""
```

### 8. The full query path, and three defects found by driving it

Login → editing on → build a filter → Submit → rows → sort → paginate → edit a cell →
Submit → PATCH → re-read → New Row → POST → row visible → switch tables. Network trace for
the write half, read off the page:

```
GET    http://localhost:3001/                          [200]
GET    http://localhost:3001/rpc/foreign_keys          [200]
GET    http://localhost:3001/actor?limit=10            [206]   <- one preview per table
POST   http://localhost:3001/rpc/login                 [200]
GET    http://localhost:3001/rpc/primary_keys          [200]
PATCH  http://localhost:3001/actor?and=(actor_id.eq.2) [200]
POST   http://localhost:3001/change_log                [404]   <- batch 4a, Finding 2
GET    http://localhost:3001/actor?limit=10            [206]   <- refreshRows
GET    http://localhost:3001/actor?and=(actor_id.eq.2)&limit=25000  [200]
PATCH  http://localhost:3001/actor?and=(actor_id.eq.2) [200]
POST   http://localhost:3001/change_log                [404]
GET    http://localhost:3001/actor?and=(actor_id.eq.2)&limit=25000  [200]   <- refreshRows
POST   http://localhost:3001/actor                     [201]
POST   http://localhost:3001/change_log                [404]
```

**`refreshRows` still works, proved by a value the client never wrote:**

```text
before      : 2 BATCHSEVEN WAHLBERG 2026-09-14T07:29:11.590943+00:00
pending     : 2 NICK       WAHLBERG 2026-09-14T07:29:11.590943+00:00   (local edit)
after Submit: 2 NICK       WAHLBERG 2026-09-14T07:30:10.541604+00:00   (re-read)
```

```
$ docker exec postgui-db psql -U postgres -d postgui -c \
    "select actor_id, first_name, last_name, last_update from actor where actor_id = 2;"
 actor_id | first_name | last_name |          last_update
----------+------------+-----------+-------------------------------
        2 | NICK       | WAHLBERG  | 2026-09-14 07:30:10.541604+00
```

**`insertNewRow` still works**, and now without mutating an array in place:

```text
after POST 201: [{"id":"[\"9008\"]","t":"9008 BATCH SEVENB 2026-09-14T07:36:00.795678+00:00"},
                 {"id":"[\"2\"]",   "t":"2 NICK WAHLBERG 2026-09-14T07:30:10.541604+00:00"}]
```

**Row ids survive table switching**, including a composite key and a view with none:

```text
actor          -> ["1"]  ["3"]  ["4"]
film_actor     -> ["1","1"]  ["1","23"]  ["1","25"]
sales_by_store -> #0  #1
actor          -> ["1"]  ["3"]  ["4"]
film           -> ["483"]  ["310"]  ["349"]
```

**Sorting and pagination are unchanged**, and land on batch 6's recorded page 2:

```text
page 2 of 20, sorted by first_name:
  ANNE, AUDREY, AUDREY, BELA, BEN, BEN, BETTE, BOB, BURT, BURT
  "11–20 of 200"
```

Three defects were found by driving the application rather than reading it. All three are
in `0903298`.

**Defect 1 — the builder's action buttons were three filled pink blocks per rule.**
`MaterialActionElement` hardcodes `variant="contained" color="secondary"`, which in this
theme is pink A400 — the Submit FAB's colour, three lines below. The adapter takes no prop
for it (the values are literals inside the component), so the quietest correct lever is a
scoped style: outlined in the theme's primary. The destructive ✕ no longer reads louder
than "Add rule".

**Defect 2 — the grid warned about duplicate keys after a table switch.**

```
Warning: Encountered two children with the same key, `undefined`. …
    at GridVirtualScrollerRenderZone2 …
    at DataTable (http://127.0.0.1:8771/src/components/DataTable.tsx:108:5)
    at RightPane (http://127.0.0.1:8771/src/components/RightPane.tsx:60:5)
```

Clearing the rows from an effect leaves one render in which `table` is the newly selected
one and `rows` are still the previous table's, and `DataTable` keys every row by the
*current* table's primary keys — so several rows get the same id. This is the same class of
defect as batch 6's `_id` quirk, reintroduced from the other side. The rows now carry the
table they were read from (`RowsView.table`) and the render shows none until the two agree,
which fixes it where the two values are produced rather than working around it in the grid.

**Defect 3 — a nested group was six pixels of indentation.** The first version imported
`query-builder-layout.css`, on the assumption that the full stylesheet would fight the
Material controls. Diffed, it does not: everything the full file adds is a border and
background on `.ruleGroup`, the drag-and-drop indicators, and the `border-style`/
`border-color` of the branch lines — whose *geometry* the layout file draws but never makes
visible. It touches no form control, because every one of those is a MUI component here. So
the full file is imported, its blue palette is repointed at the theme through its own four
custom properties, and `queryBuilder-branches` switches the lines on.

### 9. The console is still at zero

`devserver.sh restart` before every capture. Walking the landing route, a table view, a
filter under construction, a submitted query, a multi-rule group, the history drawer, a
legacy query loaded from it, four shared links (two of them malformed), the login dialog,
the logged-in edit card, a cell edit, a committed edit, the New Row dialog, an inserted row,
five table switches including a composite-key table and a primary-key-less view, sorting,
pagination, and an empty submission:

```
msgid=2495 [debug] [vite] connecting...
msgid=2496 [debug] [vite] connected.
msgid=2497 [info]  Download the React DevTools for a better development experience …
msgid=2462 [clear] console.clear [3 times]
msgid=2465 [error] Failed to load resource: the server responded with a status of 404 (Not Found)
```

Zero React warnings, zero MUI warnings, zero unhandled rejections. What is left is Vite's
housekeeping, `EditCard.handleSubmitClick`'s own `console.clear()` (2019 code, untouched),
and the `POST /change_log` 404 that follows every successful write because the local backend
never creates that table — batch 4a's Finding 2, deliberately unfixed.

`src/App.test.js` still pins the legacy-lifecycle reading, canary and all, unweakened:

```js
it("names no component in React's legacy-lifecycle warning", () => {
  render(<App />);
  expect(offendingComponents()).toEqual([]);
  console.warn("Warning: componentWillReceiveProps has been renamed, …", "CanaryComponent");
  expect(offendingComponents()).toEqual(["CanaryComponent"]);
  resetLifecycleWarnings();
});
```

### 10. Lint: 1108 → 874

```
src/components/RightPane.js                               229 ->     0   (deleted)
src/vendor/jquery.js                                        2 ->     0   (deleted)
src/components/HistoryPane.tsx                            119 ->   117
src/components/App.tsx                                     36 ->    35
-------------------------------------------------------
TOTAL                                                    1108 ->   874
```

Nothing rose. `--max-warnings` in `package.json` moves with it. The five new `.ts`/`.tsx`
files — `RightPane.tsx`, `queryRules.ts`, `RightPane.test.tsx`, `queryRules.test.ts`,
`library.test.ts` — are held to the full standard from their first line and report **zero**:
no `any`, no `as`, no disable directives.

The ban is doing work rather than being satisfied by accident. Six errors had to be fixed
in the new test files before `pnpm lint` passed, and two of them changed the design rather
than the test: `parseSavedQuery(parsed) as Query` became a `mustParse` helper that throws,
and reading `.name` off a react-querybuilder `Field["operators"]` entry — a union of six
shapes — became a small Zod schema asserting the one shape `getQueryFields` actually
produces. The third was `rulesFromHistoryPane`, which the test wanted to hand a legacy
object: the honest fix was typing the prop `unknown`, which is what it is.

### 11. Bundle size: down, for the first time in five batches

| | before (`27ff2ff`) | after | delta |
| --- | --- | --- | --- |
| `index.js` | 1,550.85 kB (gzip 469.06 kB) | 1,510.75 kB (gzip 456.33 kB) | **−40.10 kB, −2.6%** (gzip −12.73 kB, −2.7%) |
| `index.css` | 8.27 kB (gzip 2.20 kB) | 23.77 kB (gzip 2.52 kB) | +15.50 kB (gzip **+0.32 kB**) |
| `dist/` total | 1,904 KB, 19 files (batch 6's reading) | 1,876 KB, 19 files | −28 KB |

It is a reduction, and it is a small one. The two sides, both measured rather than inferred:

**What left.** The three packages that were in the bundle only for the query builder,
bundled on their own with esbuild at the same versions the lockfile pinned:

```
$ printf 'import $ from "jquery";\nimport "jQuery-QueryBuilder/dist/js/query-builder.js";\nwindow.$ = $;\n' > entry.js
$ npx esbuild entry.js --bundle --minify --format=esm --outfile=out.js
minified bytes: 166629      (jquery + jQuery-QueryBuilder + dot + jquery-extendext)
gzipped bytes:   51702
```

plus the 8.72 kB of `src/styles/QueryBuilder.css`.

**What arrived.** Built twice, once with the `QueryBuilder` and `QueryBuilderMaterial`
elements replaced by stubs that render `null` and once as shipped — the same method batch 6
used for the data grid:

| | JS | gzip | CSS | gzip |
| --- | --- | --- | --- | --- |
| as shipped | 1,510.75 kB | 456.33 kB | 23.77 kB | 2.52 kB |
| builder stubbed out | 1,380.80 kB | 417.08 kB | 1.02 kB | 0.34 kB |
| **marginal cost** | **+129.95 kB** | **+39.25 kB** | **+22.75 kB** | **+2.18 kB** |

So: **167 kB of JavaScript left and 130 kB arrived.** The two sides nearly cancel, and the
reason the incoming figure is as large as it is is that `react-querybuilder@8` ships
`@reduxjs/toolkit` and `react-redux` as dependencies — it keeps the query in an internal
Redux store. A query builder that costs about four fifths of what a jQuery plugin plus
jQuery itself cost is not the win the batch hoped for.

The arithmetic reconciles: −166.6 + 130.0 = −36.6 kB against a measured −40.1 kB, the
remaining ~3.5 kB being `RightPane` itself going from 733 lines of code to 449. Gzipped:
−51.7 + 39.3 = −12.4 against a measured −12.7.

The CSS line is the pleasing one. 469 hand-written lines of Bootstrap overrides became a
vendored stylesheet that is 15.5 kB *larger* raw and **0.32 kB larger gzipped**, because
react-querybuilder's CSS is long, repetitive and compresses to almost nothing.

For the trend: 1,116.9 kB after batch 5 → 1,550.9 kB after batch 6 → 1,510.8 kB now. Batch
6's +434 kB is still the whole story of this programme's bundle, and batch 11 still has
1.5 MB in one chunk to deal with, of which `@mui/x-data-grid` is 483 kB and the query
builder is 130 kB. Both are lazy-loadable leaves.

## What could not be done, and what is deliberately unchanged

- **The saved format is not versioned.** `parseSavedQuery` distinguishes the two formats by
  shape (`combinator` vs `condition`), which works because they differ in a required key,
  but a third format would need a real discriminator. Adding one now would mean writing a
  version into every saved query and having no way to read the ones already stored.
- **`translateOperatorToHuman` / `translateOperatorTojQB` are gone from `library.ts`.** The
  first is `operatorLabel` in `queryRules.ts`, which accepts both vocabularies; the second
  had exactly one caller and it was inside a commented-out block at the bottom of
  `App.tsx`.
- **Four PostgREST operators are available and still not offered.** react-querybuilder
  ships `beginsWith`, `endsWith`, `doesNotContain` and `notIn` as defaults, and PostgREST
  expresses all four (`ilike.v*`, `ilike.*v`, `not.ilike`, `not.in`).
  `translateOperatorToPostgrest` never had an entry for them, so offering them would have
  been a feature rather than a migration. It is a small, separate change.
- **Date and timestamp columns are still text.** PostgREST types them `"string"` with a
  `format`, and both builders treat them as text boxes. react-querybuilder has a date value
  editor; wiring it up is a feature, not parity.
- **`HistoryPane.tsx` is still 117 warnings of `any`.** It was edited (it reads the new
  format, converting old entries on the way in) but not converted; batch 10 owns it.
- **"Error committing CHANGE LOG!" still follows every successful write.** Creating the
  table would move `primary_keys()` 70 → 71 and `definitions` 23 → 24, which batches 1–6
  and `schemas.test.ts` pin.
- **MUI stays on 7**, and nothing here constrains the v7 → v9 interlude:
  `@react-querybuilder/material` declares `@mui/material: ">=5"`.
- **No code splitting.** Batch 11's.
- **No Biome reformat.** `pnpm format:check` still reports the same 24 files.

## What this changes for later batches

- **Batch 8 (exports) is unaffected.** The brief said batches 7 and 8 touch disjoint files
  and can run in parallel. Almost: this batch touched `NewRow.js` (the `qbFilters` →
  `columnFields` rename, four call sites) and added four props to `DataTableProps`.
  `Downloads.js` — batch 8's file, and the largest remaining warning count at 235 — was not
  touched at all.
- **Batch 9 (routing) gets the type it needs.** `Query` and `parseSavedQuery` already exist
  and are already what `?query=` is parsed with; putting a query in a TanStack Router
  search param is now a matter of wiring, not design. Two things to know: `App.parseURL`'s
  five hand-written regexes are still the router, and a query in the URL should go through
  `toSavedQuery` first or every rule carries a UUID.
- **Batch 10 (React 19 + closing the type system) loses a file and gains a pattern.**
  `RightPane.js` is gone, so the remaining untyped `.js` files are 13, and the warning
  inventory is `Downloads.js` 235, `NewRow.js` 125, `EditCard.js` 112, `WebWorker.js` 53,
  the two `FeatureDiscoveryPrompt` files 82, `RightPaneChips.js` 31 and `Navigation.js` 26 —
  plus `HistoryPane.tsx` 117 and `App.tsx` 35 on the TypeScript grace list. `RightPane.tsx`
  is the first application component written as a function with hooks, and the guard
  discussion in its header is the argument batch 10 will need for every other class it
  converts.
- **Batch 11 (ship) gains a second lazy-loadable leaf.** `@react-querybuilder/material` is
  130 kB behind a single component that only matters once a table is selected.
- **A note for whoever revisits `config.json`.** `getQueryFields` now accepts an
  `operators` override naming any of the 14 operators in the table, including the array
  ones, and silently drops a name it cannot compose. There is no documentation of the
  config format anywhere in the repository; that is a real gap and it is not this batch's.
