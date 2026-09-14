---
batch: 5
name: Material-UI v4 to MUI v7
phase: B — Framework
status: complete
commits: 6e3e066, 4249732
---

## Purpose

Material-UI v4 is three major versions behind, and it is the largest single blocker to
using any modern component from the MUI ecosystem — including `@mui/x-data-grid`, which
batch 6 needs. `@mui/x-data-grid@9.13.0` declares `@mui/material: "^7.3.0 || ^9.0.0"`, so
this batch is what makes batch 6 installable at all.

It is also where four of the six console warnings batch 4 left behind were supposed to
die. Two of those six are inside `react-table@6` and leave with batch 6; the other four
were MUI v4's.

The brief called this the heaviest batch in the programme by file count, on the grounds
that a JSS-to-emotion conversion would touch essentially every source file. **There was no
JSS.** That finding is recorded first because it changed the shape of the whole batch.

## Work summary

### There was no JSS, and there was no theme

The batch brief, and ADR 0001 before it, assumed the styling migration would be the bulk
of the work: `makeStyles` and `withStyles` to `sx` and `styled`. A grep of the tree at
`99a0252` returns nothing for any of it:

```
$ grep -rn "makeStyles\|withStyles\|createMuiTheme\|MuiThemeProvider\|ThemeProvider" src/
(no matches)
```

Every component styles itself with inline `style={{...}}` objects hung off a plain
`const styleSheet = {...}` at the bottom of the file. There is no `MuiThemeProvider`, no
`createMuiTheme`, and no `@material-ui/styles` import anywhere. JSS was in the dependency
tree only because `@material-ui/core` v4 bundled it — the application never called it.

That is worth stating plainly because it inverts the batch's risk profile. The expected
work (a styling-engine conversion across 26 files) did not exist. The work that *did*
exist was smaller in diff and larger in consequence: **the defaults MUI changed between
v4 and v7**, which repaint the application without a single source file mentioning them.

### Dependencies

| | from | to |
| --- | --- | --- |
| `@material-ui/core` | 4.12.4 | `@mui/material` **7.3.11** |
| `@material-ui/icons` | 4.11.3 | `@mui/icons-material` **7.3.11** |
| styling engine | JSS (bundled, unused) | `@emotion/react` 11.14.0 + `@emotion/styled` 11.14.1 |
| `typeface-roboto` | 0.0.75 | `@fontsource/roboto` 5.3.0 |

`pnpm peers check` is unchanged: the only two unmet peers left in the project are
`react-table@6.10.0` wanting React 15/16, which is batch 6's to remove. MUI v7 raised none.

**v7, not v9.** MUI's `latest` is now 9.4.0 (v8 and v9 shipped after ADR 0001 was written).
This batch stays on v7 because the ADR and the brief both name it, and because v7 is what
batch 6 needs — `@mui/x-data-grid@9.13.0` accepts `^7.3.0 || ^9.0.0`, so nothing downstream
is constrained by the choice. See *What this changes for later batches*.

### Migration route: one dependency jump, codemods in major order

MUI publishes per-major codemods, and each major's transform assumes the previous major's
output — `v6.0.0/list-item-button-prop` looks for `<ListItem button>` in its v5 import
form, `v7.0.0/grid-props` looks for the v5/v6 `<Grid item xs>` shape. So the dependency
moved 4 → 7 in one step, but the transforms ran in sequence:

| codemod | what it did here |
| --- | --- |
| `v5.0.0/preset-safe` | every `@material-ui/*` import → `@mui/*`; `colors/x` default imports → `{ x } from '@mui/material/colors'`; `size="large"` added to 15 `IconButton`s (v5 shrank the default padding, so this preserves v4's metrics); the `withMobileDialog` shim |
| `v5.0.0/variant-prop` | `variant="standard"` added to 8 `TextField`s — v5 changed the default from `standard` to `outlined`, and without this every input in the app grows a box |
| `v6.0.0/list-item-button-prop` | `<ListItem button>` → `<ListItemButton>` at 7 sites |
| `v7.0.0/grid-props` | `<Grid item sm={12} md={6}>` → `<Grid size={{ sm: 12, md: 6 }}>` at 5 sites |
| `deprecations/snackbar-props` | `ContentProps` → `slotProps.content` at 7 sites |
| `deprecations/text-field-props` | `InputProps` → `slotProps.input` in `Navigation.js` |
| `deprecations/dialog-props` | `TransitionComponent` → `slots.transition` in `Help.js` |

Two operational notes for anyone repeating this:

- **The v5 codemods need `@material-ui/core` still installed.** `optimal-imports`, which
  `preset-safe` includes, does `require('@material-ui/core/es/colors')` at transform time.
  Running it after `pnpm remove` produces 11 `Transformation error` lines and a
  half-migrated tree. The order is: reinstall v4 → codemod → install v7 → remove v4.
- **`v6.0.0/list-item-button-prop` only rewrites the opening element.** It left seven
  `</ListItem>` closing tags against `<ListItemButton>` openings, and the tree does not
  parse until they are fixed by hand — `tsc` catches all seven at once with
  `TS17002: Expected corresponding JSX closing tag for 'ListItemButton'`.

`WebWorker.js` was reverted after each codemod run: jscodeshift rewrote its line endings
and changed nothing else.

### Done by hand

**`withMobileDialog` → `useMediaQuery`** (`src/components/NewRow.js`). The v5 codemod does
not migrate it; it inserts a `FIXME` shim that hardcodes `fullScreen={false}`, which
silently deletes the behaviour. The v4 HOC computed `fullScreen = isWidthDown('sm', width)`
— true for the `xs` and `sm` ranges — which is `theme.breakpoints.down('md')` in v5+. So
the breakpoint below is not a new choice, it is the old default written down:

```js
export default function ResponsiveDialogContainer(props) {
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down("md"));
  return <ResponsiveDialog {...props} fullScreen={fullScreen} />;
}
```

`ResponsiveDialog` is a class and a class cannot call a hook, so this is the same
function-component-wrapper shape `DbSchema.tsx` uses to get `useQuery` into a class
(CLAUDE.md, *The PostgREST boundary lives in `src/api/`*). It also still supplies the
`fullScreen` prop that `ResponsiveDialog.propTypes` requires, so the contract the HOC used
to satisfy is satisfied the same way.

**`Help.js`'s transition became a `forwardRef` component.** It was a method on the class:

```js
transition(props) { return <Slide direction="up" {...props} />; }
```

`Modal` types its `children` as `elementAcceptingRef` and renders the transition as that
child, so a component that cannot hold a ref failed the check on every render. That is
warning 2 in the inventory below, and warning 5 with it. It is now a module-scope `forwardRef` — module scope
deliberately, because a new function identity per render would remount the transition.

**`Help.js`'s title.** `<Typography variant="title" color="default">` uses two
Material-UI **v0/v1** spellings that outlived their APIs. v4 already rejected both at
runtime and fell back to black `body1`, which is what the Help header has actually
rendered as for years. It is now `variant="h6" color="inherit"` — the v1+ successor of
`title`, and the only *deliberate* visual change in this batch.

**`ListItemSecondaryAction` → `ListItem secondaryAction`** (`EditCard.js`). Deprecated in
v5 and an `@typescript-eslint/no-deprecated` finding. The `onClick` moved from the wrapper
onto the `IconButton`, where it belonged — on the wrapper it also fired for clicks on the
padding around the button.

**`color="inherit"` restored on two Buttons.** The v5 codemod *deletes* `color="default"`
rather than converting it. That is wrong: the prop falls through to `color="primary"`, so
the grey LOGIN chip in the app bar would have turned indigo and the login dialog's CANCEL
blue. `inherit` is the documented replacement and MUI renders it identically — Button's
`containedInherit` variant is literally `grey[300]` with contrast text.

### The theme: what v5 changed that no source file mentions

Because there was never a theme, the application read MUI's built-in defaults — and v5
changed three of them. Each is invisible in a diff and obvious on screen.

| default | v4 | v5+ | what it repaints here |
| --- | --- | --- | --- |
| `palette.primary` | indigo | blue | app bar, focused inputs, the selected-table highlight |
| `palette.secondary` | pink | purple | the submit FAB, the row-count chip, the edit switch |
| `Checkbox`/`Radio`/`Switch` `color` | `secondary` | `primary` | file-format radios, "Include table headers", "Enable table edit feature" |
| `Button` `color` | `default` (near-black) | `primary` | RESET, REMOVE ALL, New Row's Cancel/Reset, two history-pane buttons |

The palette one is not a neutral change here, because **this codebase hardcodes the v4
defaults in its own components**: `Navigation.js` paints the feature-discovery overlays
`indigo[500]` and `pink[500]`, and `DbSchema.tsx` paints the selected table `indigo[100]`
with an `indigo[400]` icon. Inherit v5's default and those five call sites stop matching
the chrome they were chosen to match — an indigo overlay over a blue app bar, an indigo
row highlight beside a purple FAB.

So `App.tsx` now creates a theme, and it carries exactly the v4 defaults, at v4's own
`createPalette` shades:

```ts
const theme = createTheme({
  palette: {
    primary: { light: indigo[300], main: indigo[500], dark: indigo[700] },
    secondary: { light: pink.A200, main: pink.A400, dark: pink.A700 },
    error: { light: red[300], main: red[500], dark: red[700] },
  },
  components: {
    MuiCheckbox: { defaultProps: { color: "secondary" } },
    MuiRadio: { defaultProps: { color: "secondary" } },
    MuiSwitch: { defaultProps: { color: "secondary" } },
    MuiButton: { defaultProps: { color: "inherit" } },
  },
});
```

Two call sites *do* name a colour (`RightPane`'s exact-row-count checkbox asks for
`primary`, `Downloads`' column picker for `secondary`); an explicit prop beats
`defaultProps`, so neither moves. This is compatibility, not design — whichever batch
restyles the UI on purpose should delete the `components` block and let those sites choose.

It is also the v5+ *shape* batches 6 and 7 need: one place that owns palette, typography
and component defaults, which is where `@mui/x-data-grid` and the replacement query
builder will hang their styling.

### Fonts

`typeface-roboto` declared all twenty faces — 100/300/400/500/700/900, each with an italic
— in one stylesheet, so the build emitted **24 font files, 452,332 bytes**, whether or not
anything rendered them. `@fontsource/roboto` splits them one module per weight per subset,
so what ships is what is asked for: the four weights the default theme names (300, 400,
500, 700), latin subset only.

`latin-300.css` rather than the bare `300.css` the MUI docs show, because the bare module
pulls in all eight subsets — cyrillic, greek, vietnamese and the `-ext` variants — which is
**64 files, 874,532 bytes**. Every face carries a `unicode-range`, so those subsets change
nothing a browser downloads; only what the build emits. `typeface-roboto` was latin-only,
so `latin-` is the same coverage as before, and the import list in `App.tsx` says how to
add more.

Result: **8 files, 173,196 bytes** — 61.7% less than v4, and the whole `dist/` file count
drops from 35 to 19.

## Testing proof

### 1. All four gates, from a clean `dist/` and a cleared Vite cache

```
$ rm -rf dist node_modules/.vite

$ pnpm typecheck
$ tsc --noEmit
(no output — clean)

$ pnpm test
$ vitest run
 RUN  v4.1.11 /Users/priyankpurohit/Code/github/PostGUI
 Test Files  11 passed (11)
      Tests  71 passed (71)
   Duration  1.36s

$ pnpm lint
✖ 1473 problems (0 errors, 1473 warnings)

$ pnpm build
dist/assets/index-BZAZLtVv.css     16.61 kB │ gzip:   3.64 kB
dist/assets/index-D4dT-o05.js   1,116.86 kB │ gzip: 337.43 kB
✓ built in 1.51s
```

### 2. The console, before and after, with every state actually visited

Batch 4 recorded that its own brief undercounted the components using legacy lifecycles,
because the capture it was drawn from was taken logged out. The same thing happened again,
and it was caught by deliberately walking the states.

The brief for this batch named **four** MUI warnings. A capture on the table route alone
finds three of them; the Help dialog adds three more the brief never listed, and one of
those is a Chrome accessibility warning rather than a React one. The full before inventory,
taken at 1440×900 against the live pagila stack after visiting the table view, the Help
dialog, the login dialog, the logged-in edit card with editing enabled and a pending
change, the New Row dialog, the history drawer and the database picker:

| # | message | origin | in the brief? |
| --- | --- | --- | --- |
| 1 | `Material-UI: The withMobileDialog function is deprecated` | `NewRow.js` | yes |
| 2 | `Invalid prop children supplied to ForwardRef(Modal2) … at Help` | `Help.js` transition | yes |
| 3 | `findDOMNode is deprecated` (stack: `ButtonBase2`) | react-transition-group in v4's ripple | yes |
| 4 | `findDOMNode is deprecated in StrictMode … an instance of Transition2` | react-transition-group in v4's `Fade`/`Modal` | yes |
| 5 | `Function components cannot be given refs` | same cause as 2 | **no** |
| 6 | `Invalid prop color of value "default" supplied to ForwardRef(Typography2)` | `Help.js` | **no** |
| 7 | `Invalid prop variant of value "title" supplied to ForwardRef(Typography2)` | `Help.js` | **no** |
| 8 | `Blocked aria-hidden on an element because its descendant retained focus` | Chrome, on v4's `Modal` | **no** |
| 9 | `componentWillMount has been renamed … ReactTable2` | inside `react-table@6` | batch 6's |
| 10 | `componentWillReceiveProps has been renamed … ReactTable2, ReactTablePagination2` | inside `react-table@6` | batch 6's |

Warnings 5–7 only appear once the Help dialog is opened; 1 and 2 fire on first paint even
logged out; 8 is emitted by Chrome, not React, when v4's `Modal` puts `aria-hidden` on
`#root` while focus is still inside it.

**After, in the same states, walking the same route:**

```
--- [1] ---
warn: Warning: componentWillMount has been renamed ...
Please update the following components: ReactTable2

--- [2] ---
warn: Warning: componentWillReceiveProps has been renamed ...
Please update the following components: ReactTable2, ReactTablePagination2
```

**Nine down to two, and the two survivors are the two batch 6 owns.** All four the brief
listed are gone, and so are the three it did not. No errors, no unhandled rejections.

Warning 8 going away is MUI v7 using `inert` on the background instead of `aria-hidden` —
which is exactly what the Chrome message recommends.

### 3. A methodological note, since this is the second batch to hit it

The capture above nearly missed everything. The first attempt against a dev server that had
been running since batch 4 reported **zero** console messages on a page that was in fact
emitting five — Vite's module graph was stale and the page was being served pre-batch-4
modules. `devserver.sh restart` fixed it. A console inventory is only as complete as the
states visited *and* the build actually loaded; both need checking.

### 4. Before / after, every state

This is a styling migration, so the pairs are not byte-identical. Every pair below was
compared pixel-by-pixel and then looked at. Percentages are differing pixels over total.

| state | differing px | note |
| --- | --- | --- |
| table view | 1.97% | chip metrics, 1 px shifts |
| table view, full page | 1.61% | **capture width 1466 → 1440 px** — see item 5 |
| Help dialog | 0.28% | the deliberate `title` → `h6` change |
| login dialog | 5.24% | `autoFocus` now works — see below |
| logged in, full page | 1.94% | |
| editing enabled, full page | 1.97% | |
| editing with a pending change, full page | 2.03% | |
| New Row dialog | 6.94% | `autoFocus` now works |
| history drawer | 1.16% | |
| database picker | 3.25% | menu anchoring — see below |

<figure>
<img src="assets/05-before-01-table.png">
<figcaption>Material-UI v4, <code>/db/0/table/actor/</code>. (The landing route
<code>/</code> is a white screen against this backend; that is batch 7's, recorded in
batch 4a's Finding 1.)</figcaption>
</figure>

<figure>
<img src="assets/05-after-01-table.png">
<figcaption>MUI v7, same route. Indigo app bar, pink FAB, pink row-count chip — because the
theme pins them. Without it this frame is blue and purple. The measurable differences are
the foreign-key chip in the left pane sitting about 20&nbsp;px further from the right edge
(<code>ListItemButton</code>'s padding differs from v4's <code>ListItem button</code>) and
sub-pixel shifts elsewhere. The query builder is untouched — it is Bootstrap-styled, not
MUI.</figcaption>
</figure>

<figure>
<img src="assets/05-cmp-controls.png">
<figcaption>The controls the theme exists for, v4 above and v7 below, cropped from the
logged-in editing state. Switch, radio and REMOVE ALL all keep their v4 colours. With an
empty <code>createTheme()</code> the switch and radio are indigo and REMOVE ALL is blue —
that was the first v7 render, before the theme was written.</figcaption>
</figure>

<figure>
<img src="assets/05-before-03-editing.png">
<figcaption>Material-UI v4, logged in as <code>admin@postgui.local</code> with editing
enabled and one pending change. This is the state batch 4 found its console capture had
never visited.</figcaption>
</figure>

<figure>
<img src="assets/05-after-03-editing.png">
<figcaption>MUI v7, same state. The change log, the edit affordances and the two side-by-side
cards are unchanged. <code>EditCard</code>'s trash button moved from a deprecated
<code>ListItemSecondaryAction</code> wrapper to <code>ListItem</code>'s
<code>secondaryAction</code> prop and renders in the same place.</figcaption>
</figure>

<figure>
<img src="assets/05-before-05-help.png">
<figcaption>Material-UI v4's Help dialog. "Help" renders as black <code>body1</code> —
<code>variant="title"</code> has not been a valid variant since v1, so v4 warned and fell
back.</figcaption>
</figure>

<figure>
<img src="assets/05-after-05-help.png">
<figcaption>MUI v7. The title is now <code>h6</code>: 20&nbsp;px, medium weight. This is the
one deliberate visual change in the batch, and it is what the markup was asking for in the
first place. Nothing else in the dialog moved.</figcaption>
</figure>

<figure>
<img src="assets/05-before-02-login.png">
<figcaption>Material-UI v4's login dialog. Note that neither field is focused, even though
<code>LoginDialog.tsx:71</code> sets <code>autoFocus</code> on the first one.</figcaption>
</figure>

<figure>
<img src="assets/05-after-02-login.png">
<figcaption>MUI v7. Identical apart from the email field now being focused — v4's
<code>TrapFocus</code> took focus to the dialog paper after mount and defeated the field's
own <code>autoFocus</code>; v5+'s <code>FocusTrap</code> honours it. A prop that had been
inert for years started working. CANCEL stays near-black because of the
<code>MuiButton</code> default.</figcaption>
</figure>

<figure>
<img src="assets/05-before-04-newrow.png">
<figcaption>Material-UI v4's New Row dialog — the component that was wrapped in
<code>withMobileDialog</code>.</figcaption>
</figure>

<figure>
<img src="assets/05-after-04-newrow.png">
<figcaption>MUI v7, with <code>useMediaQuery</code> in its place. Same layout, same
non-full-screen rendering at 1440&nbsp;px. CANCEL and RESET are near-black, not indigo —
they never named a colour, so they were relying on the v4 <code>Button</code> default. The
only other difference is the pink ring on SUBMIT: it carries <code>autoFocus</code>, which,
as in the login dialog, now takes effect.</figcaption>
</figure>

<figure>
<img src="assets/05-before-06-dbpicker.png">
<figcaption>Material-UI v4's database picker. The menu is positioned <em>over</em> its
anchor, with the selected item aligned to it — v4's <code>getContentAnchorEl</code>
behaviour.</figcaption>
</figure>

<figure>
<img src="assets/05-after-06-dbpicker.png">
<figcaption>MUI v7. <code>getContentAnchorEl</code> was removed in v5, so the menu now opens
below its anchor like every other MUI menu, and the selected item carries v5's
primary-tinted <code>Mui-selected</code> background instead of v4's flat grey. This is the
one place in the app where v5's behaviour change is visible as behaviour rather than
colour. It is documented upstream and was not worked around.</figcaption>
</figure>

### 5. One thing got measurably better: the page stopped overflowing horizontally

The full-page captures are 1466 px wide before and 1440 px after, at a 1440 px viewport —
26 px of horizontal overflow that is now gone. Measured in the page rather than inferred,
by checking out `99a0252` into the working tree, reinstalling, and reading the live DOM:

```
Material-UI v4                              MUI v7
------------------------------------------  ------------------------------------------
document.scrollWidth : 1466                 document.scrollWidth : 1440
clientWidth          : 1440                 clientWidth          : 1440

Grid container (RightPane, spacing={10})    Grid container (RightPane, spacing={10})
  class  MuiGrid-spacing-xs-10                class  MuiGrid-spacing-xs-10
  width  1077.92px                             width  997.92px
  margin -40px                                 margin 0px
  gap    —                                     gap    80px
  right  1465.59px      <- 25.6px over        right  1425.59px
```

v4's `Grid` implemented `spacing` as `width: calc(100% + 80px); margin: -40px`, so a
container was always wider than its parent. v7's Grid uses CSS `gap` and is exactly as wide
as its parent. `body { overflow-x: hidden }` in `src/styles/index.css` had been hiding the
consequence.

### 6. Bundle size: honestly, the JavaScript got bigger

| | before (`99a0252`) | after | delta |
| --- | --- | --- | --- |
| `index.js` | 1,033,179 B (gzip 311.24 kB) | 1,116,864 B (gzip 337.43 kB) | **+83,685 B, +8.1%** (gzip +26.19 kB, +8.4%) |
| `index.css` | 18,887 B (gzip 3.98 kB) | 16,607 B (gzip 3.64 kB) | −2,280 B, −12.1% |
| Roboto | 24 files, 452,332 B | 8 files, 173,196 B | −279,136 B, −61.7% |
| `dist/` total | 1,696 KB, 35 files | 1,488 KB, 19 files | −208 KB, −12.3% |

**MUI v7 plus emotion is bigger than Material-UI v4 plus JSS for this application**, by
about 26 kB gzipped. That is the number, reported as found rather than buried: the brief
guessed it might go the other way. The likely reason is that v4's JSS was already in the
bundle and largely unused by this app, whereas v7 ships emotion's runtime plus
`@mui/system`'s style engine, which every `@mui/material` component pulls in whether or not
the application ever writes a `sx` prop.

The total deployable artifact still shrinks by 12%, entirely because of the font change.
Nothing here is code-split yet; the 500 kB chunk warning has been in every build since
batch 2 and belongs to batch 11.

### 7. Lint

1474 → **1473**, and the ratchet in `package.json` moves with it. Per file, exactly one
number changed, and nothing rose:

```
src/components/Help.js   4 -> 3
TOTAL                 1474 -> 1473
```

`Help.js` loses an `@typescript-eslint/unbound-method` warning: `TransitionComponent={this.transition}`
passed an unbound method, and the `forwardRef` component does not.

Two findings appeared and were fixed rather than ratcheted:

- `EditCard.js` gained an `@typescript-eslint/no-deprecated` for `ListItemSecondaryAction`
  (112 → 113). Converting it to `ListItem secondaryAction` took it back to 112.
- `DbSchema.tsx` is held to the **full** standard, not the legacy grace list, so its
  `Snackbar ContentProps` would have been a `no-deprecated` **error**, not a warning. The
  `deprecations/snackbar-props` codemod caught it before it could fail the gate.

No new `.ts`/`.tsx` files were added, so the "new files at zero" rule is vacuously met.

## What could not be done, and what is deliberately unchanged

- **`react-table@6`'s two lifecycle warnings remain.** They are inside the dependency and
  leave with it in batch 6. `pnpm peers check` still reports react-table wanting React
  15/16 for the same reason.
- **The landing route `/` is still a white screen** against a freshly reset backend
  (`film.special_features` is `text[]`, jQuery-QueryBuilder throws `Invalid type "array"`).
  Untouched on purpose — batch 7 replaces that component and should decide the type mapping
  once. Every screenshot here is `/db/0/table/actor/`.
- **"Error committing CHANGE LOG!" still follows every successful write**, because the
  local backend has no `change_log` table. Adding it would move `primary_keys()` 70 → 71 and
  `definitions` 23 → 24, which batches 1–4 and `schemas.test.ts` pin.
- **The delete checkbox is still dead and the grid still shows stale rows after a write.**
  Both are `DataTable.js`, both are batch 6's.
- **Biome formatting was not run over the migrated files.** `pnpm format:check` still
  reports the same 24 unformatted files it did after batch 2; a tree-wide reformat would
  bury this diff, and no gate depends on it. The codemod's own output (a `>` folded onto the
  previous line where it added `size="large"`) is left as jscodeshift produced it.
- **No `sx` or `styled` was introduced.** With no JSS to convert there was nothing to convert
  it *to*, and rewriting 117 working inline `style={{...}}` props into `sx` would have been a
  large, untestable diff for no behavioural gain. The emotion engine is installed and the
  theme is in place, so the next component that wants `sx` can use it.

## What this changes for later batches

- **Batch 6 (`react-table` → `@mui/x-data-grid`) is unblocked.**
  `@mui/x-data-grid@9.13.0` declares `@mui/material: "^7.3.0 || ^9.0.0"`, so the current
  release installs against MUI 7.3.11 without a downgrade. It should also pick up the two
  `DataTable.js` defects batch 4a found (the delete checkbox's `e.join is not a function`,
  and no cache invalidation after a mutation) and wire the grid's styling through the theme
  this batch added rather than through more inline `style` objects.
- **MUI 8 and 9 exist now.** `@mui/material@latest` is 9.4.0. This batch deliberately
  stopped at the version ADR 0001 and the brief name, and nothing downstream requires more.
  The v7 → v9 hop is a much smaller exercise than v4 → v7 was — the codemods are
  `v8.0.0/*` and `v9.0.0/*` and this tree has no JSS, no `sx`, and one theme file — so it is
  worth doing as an interlude once batch 6 lands, rather than being folded into it.
- **Batch 7 (query builder) inherits an unstyled island.** `src/styles/QueryBuilder.css` is
  469 lines of hand-written Bootstrap-ish CSS and is completely untouched by this batch —
  the query builder is pixel-identical before and after. When `react-querybuilder` replaces
  it, `@react-querybuilder/material` will read the theme in `App.tsx`, which is the first
  time the query builder will match the rest of the application.
- **Batch 9 (routing) is unaffected.** Nothing in this batch touches URL parsing.
- **Whoever restyles the UI on purpose should delete `theme.components`.** The four
  `defaultProps` entries exist only to reproduce Material-UI v4's defaults; they are a
  compatibility shim with a written expiry, not a design decision.
