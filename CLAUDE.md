# PostGUI

React 16 single-page app (Vite 7, pnpm, mixed TS/JS) that front-ends any PostgreSQL
database via a PostgREST API. Dormant since ~2019; now being revived.

## Branch policy

**All work for this repo goes on the `modernization` branch. Never commit to `master`.**
Cut any topic branch from `modernization` and merge back into it.

**Commit as often as the work warrants — but never push.** Do not run `git push`, create
pull requests, or publish anything to github.com. Everything stays local; publishing is
the user's call, every time.

## Every batch must prove its work

Modernization work is organized into numbered batches. Each batch writes its own section of
the programme report at `report/batches/NN-slug.md` — markdown with front matter
(`batch`, `name`, `phase`, `status`, `commits`) and three required sections:

- **Purpose** — why the batch exists, and what was broken or missing before it.
- **Work summary** — what actually changed, with real file paths.
- **Testing proof** — evidence a reader can check without rerunning anything.

Proof means artifacts, not claims: pasted command output (`tsc --noEmit`, the test run, the
production build), real numbers before and after, and before/after screenshots captured with
the **`browser-test`** skill for any change that alters rendered UI. "Verified locally" on its
own is not proof. If something could not be verified, write that down plainly rather than
wording it so it reads as passing.

Screenshots referenced by a fragment must be copied into `report/assets/` — `.claude/screenshots/`
is gitignored and `build.py` inlines images as data URIs, so paths outside the report
directory will not resolve.

Rebuild the PDF after editing any fragment:

```bash
report/build.py        # -> ~/Code/Reports/PostGUI-Modernization-Report.pdf
```

A `post-commit` hook rebuilds the PDF automatically whenever a commit touches
`report/batches/`, `report/assets/`, or `report/build.py`, so the document stays current
without anyone remembering to regenerate it. Commits that touch nothing under `report/` skip
the rebuild. The hook always exits 0 — a failed report build can never look like a failed
commit, it just prints the error.

`.git/hooks` is not tracked by git, so after a fresh clone install it once:

```bash
report/hooks/install.sh
```

## Running the app

```bash
pnpm install                            # pnpm, not npm; see below
.claude/scripts/devserver.sh start      # -> http://127.0.0.1:8771  (or: pnpm dev)
```

Batch 2 replaced Create React App with Vite, and the two environment flags that used to be
load-bearing (`CI=true`, `NODE_OPTIONS=--openssl-legacy-provider`) are gone with it. Host,
port and `strictPort` live in `vite.config.ts`, so `pnpm dev` and `devserver.sh` cannot
drift apart. `devserver.sh` exists for detached, scripted use — it writes a pid and a log
under `.claude/.run/` and knows how to wait for a rebuild.

`pnpm build` writes `dist/`; `pnpm preview` serves it on the same port.

### pnpm specifics worth knowing

- **`packageManager` is pinned** in `package.json`, and `pnpm-lock.yaml` is committed. CI
  installs with `--frozen-lockfile`.
- **`pnpm-workspace.yaml` carries install policy**, not workspace members: pnpm 10+ reads
  `allowBuilds` (esbuild's postinstall) and `patchedDependencies` from there rather than
  from `package.json`.
- **There is one patch**, `patches/jQuery-QueryBuilder@2.5.2.patch`. `public/` used to hold
  a copy of `query-builder.standalone.js` that had been edited by hand to add
  `autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"` to the
  rule value input. Importing the npm package would have dropped that silently, so the edit
  is re-applied as a patch. Do not "clean it up".
- **`src/vendor/` holds the two globals** that `public/index.html` used to inject via
  `<script>` tags. `jquery.js` imports jQuery and also publishes `window.$`/`window.jQuery`
  (jQuery-QueryBuilder's UMD wrapper reads the global whenever it is not evaluated as
  CommonJS, which is what Vitest does), and `queryBuilder.js` loads the plugin on top.
  Import `dist/js/query-builder.js`, **not** `query-builder.standalone.js` — the standalone
  is three UMD modules concatenated, and the first one sets `module.exports` to `undefined`,
  which breaks the two after it under any bundler. See the comment in
  `src/vendor/queryBuilder.js`.

## Type checking is a separate step, on purpose

Vite does not type-check. That is a design decision on its part, not a breakage: esbuild
strips types without reading them, so builds stay fast and `tsc` owns correctness.

```bash
pnpm typecheck        # tsc --noEmit, ~2s, currently clean
```

It runs in CI ahead of lint, test and build. Run it yourself whenever you touch `.ts`/`.tsx`
— nothing in the dev server will tell you.

(This replaces a worse situation. CRA 3.x ran `fork-ts-checker-webpack-plugin` in a worker
that died on modern Node, so the build parked at `Files successfully emitted, waiting for
typecheck results...` forever and type errors were silently never reported at all.)

`tsconfig.json` is `strict` with `noUncheckedIndexedAccess`, `allowJs` and `checkJs: false`
— the 16 remaining `.js` files compile but are not checked, until batch 10. One setting
there is load-bearing at runtime: **`useDefineForClassFields: false`**. esbuild reads it
from `tsconfig.json`, and it decides whether class property initializers compile to
assignment (what babel-preset-react-app did) or `Object.defineProperty`. Every class
component in `src/components` predates that distinction.

## Linting and formatting

```bash
pnpm lint             # eslint . --max-warnings 1491
pnpm format           # biome format --write .
```

ESLint 9 flat config (`eslint.config.js`), typescript-eslint in **`strictTypeChecked`** mode
with `projectService`, so the rules that matter here (`no-unsafe-assignment`,
`no-unsafe-member-access`, `no-unsafe-call`, `no-unsafe-argument`, `no-unsafe-return`) have
real type information. Biome is configured for **formatting only** -- `linter.enabled` is
`false` in `biome.json` -- because it cannot yet answer "what is the inferred type of this
expression". ADR 0001, decisions 4 and 5.

Three things about it are deliberate and easy to mistake for sloppiness:

- **The warning count is pinned.** `--max-warnings 1491` is a ratchet, not a target. Every
  2019 file is linted at `warn` rather than `error`, so the whole inventory stays visible
  without blocking the batch that has to fix it -- but the number can only go down. If your
  change adds warnings, `pnpm lint` fails; fix them, or say why the baseline moved. It was
  2072 after batch 2 and 1491 after batch 3.
- **Which files get the grace period is an explicit list**, not a glob: `.js`/`.jsx`
  everywhere, plus the five pre-2026 TypeScript files named in `legacyTypeScriptFiles`, and
  only for the rules they already trip. Any **new** `.ts`/`.tsx` file is held to the full
  standard from its first line. Batch 10 deletes both lists. (`src/utils/library.ts` and
  `src/components/LeftPane.tsx` came off the list in batch 3 and are now held to the full
  standard.)
- **`as` is banned** (`consistent-type-assertions`, `assertionStyle: "never"`). `as const`
  is exempt -- the rule skips const assertions -- and `satisfies` is the preferred
  alternative. The escape hatch is an `eslint-disable` comment, and
  `eslint-comments/require-description` makes the `-- <justification>` mandatory, so every
  surviving assertion is both greppable and explained. There are currently none.

A tree-wide Biome reformat has **not** been run: it would have buried the toolchain swap in
a whole-repo whitespace diff. `pnpm format:check` therefore reports 24 unformatted files
today, and no gate depends on it.

## Tests

```bash
pnpm test               # vitest run
pnpm test:watch         # vitest
```

Vitest with jsdom, configured in the `test` block of `vite.config.ts`. 10 files, 64 tests:
render smoke tests for `App`, `LeftPane`, `RightPane`, `DataTable` and `LoginDialog`, plus
batch 3's boundary suite -- `src/api/schemas.test.ts` (the Zod schemas against captured real
PostgREST responses), `client.test.ts` (the failure taxonomy), `messages.test.ts`,
`queries.test.ts` (cancellation and deduplication) and `src/components/DbSchema.test.tsx`.

They need no backend: `src/setupTests.js` installs the fake PostgREST in
`src/testUtils/postgrest.js` by swapping `globalThis.fetch`. That is deliberately
framework-agnostic -- no `vi.mock`, no msw -- which is why the suite moved from jest to
Vitest without a rewrite. Keep it that way. (Batch 2 swapped axios's `adapter` instead;
batch 3 replaced axios with `fetch`, so the hook moved but the principle did not.)

## The PostgREST boundary lives in `src/api/`

Everything that crosses the network goes through `src/api/client.ts` (`fetch` +
`AbortController`), is validated by `src/api/schemas.ts` (Zod), fails as one of the six
kinds in `src/api/errors.ts`, and is explained to the user by `src/api/messages.ts`.
TanStack Query sits on top in `src/api/queries.ts`, used imperatively
(`queryClient.query` / `cancelQueries`) because every component is still a React 16 class.
**Do not add `useQuery` before batch 4 lands React 18** -- its hooks call
`React.useSyncExternalStore`, which React 16.13 does not have.

`axios` and `axios-cancel` are gone. If you need a new endpoint, add it to `client.ts` with
a schema; do not call `fetch` from a component.

## Backend: offline by default, or run it locally

With no backend, the UI loads with an empty schema tree and a toast reading
"Cannot reach the database at http://localhost:3001/. The server may be down, or the URL in
config.json may be wrong." That is the expected **offline** state, not a regression.
(Before batch 3 that toast said "Foreign keys function does not exist in database", which
was wrong in three different ways at once.)

For real data, use the **`backend-dev`** skill — PostgreSQL + PostgREST + the pagila
sample database, in Docker:

```bash
.claude/scripts/backend.sh up      # -> PostgREST on http://127.0.0.1:3001
.claude/scripts/backend.sh creds   # URLs + login credentials
```

Postgres is published on **5434**, not 5432, because this machine's d1g1t stacks bind
5432. PostgREST must stay on 3001 — `src/data/config.json` hardcodes it.

## Shell gotchas on this machine

`cat` and `ls` are aliased to `bat`/`eza`, which page and will hang a non-interactive
command. Use `/bin/cat`, `/bin/ls`, or `sed -n`. `/usr/bin/timeout` does not exist.

## Browser testing

Use the **`browser-test`** skill for any change that affects rendered UI. It drives headless
Chrome over the project-scoped `chrome-headless` MCP server and captures before/after
screenshots.

Never launch `/Applications/Google Chrome.app` headlessly on this machine — a managed
sign-in policy makes it hang forever. `chrome-mcp.sh` resolves a policy-free
`chrome-headless-shell` instead.
