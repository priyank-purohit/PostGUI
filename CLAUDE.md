# PostGUI

React 16 single-page app (Create React App 3.4.1, mixed TS/JS) that front-ends any
PostgreSQL database via a PostgREST API. Dormant since ~2019; now being revived.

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
npm install --legacy-peer-deps          # npm's default resolver rejects the 2019 peer tree
.claude/scripts/devserver.sh start      # -> http://127.0.0.1:8771
```

Two env flags are load-bearing; `devserver.sh` sets both, so prefer it over `npm start`:

- `CI=true` — react-scripts 3.x registers `process.stdin.on('end') -> devServer.close()`.
  Started detached (no TTY), that fires immediately and the server exits with code 0 after
  printing only "Starting the development server...". Looks like a hang; it's a clean exit.
- `NODE_OPTIONS=--openssl-legacy-provider` — webpack 4 hashes with MD4, which OpenSSL 3
  (Node 17+) refuses.

## Type checking is NOT done by the dev server

CRA 3.x runs `fork-ts-checker-webpack-plugin` in a worker that dies on modern Node. After
the first couple of rebuilds the typecheck result never arrives, so the build parks at
`Files successfully emitted, waiting for typecheck results...` and never prints
`Compiled successfully!`. The bundle is emitted and hot-reloaded normally — only the
reporting is lost, which means **type errors silently never surface in the dev server**.

Run them yourself:

```bash
npx tsc --noEmit      # ~2s, currently clean
```

`devserver.sh wait-compile` therefore treats `Files successfully emitted` as build-ready.

## Linting is dead — and eslint is load-bearing anyway

There is no ESLint config in this repo: no `.eslintrc`, no `eslintConfig` key, no `lint` script.
CRA injects `eslint-config-react-app` as a baseConfig through `eslint-loader`.
**No file is actually being linted.**

`eslint@6.8.0` is nonetheless a declared devDependency, and must stay one.
`react-scripts/config/webpack.config.js:347` does `eslintPath: require.resolve('eslint')` at
config-load time, so without a top-level copy the toolchain breaks in two ways:

- the dev server dies outright (`Cannot find module 'eslint'`, exit 7);
- `npm run build` emits `Failed to load parser '@typescript-eslint/parser'` for every source
  file, and with `CI=true` (which GitHub Actions sets) those warnings are **errors**, so the
  build fails.

It used to be undeclared, hoisted by hand with `npm install --no-save`, which every fresh
install silently dropped. It is declared now, so `npm ci --legacy-peer-deps` reproduces a
working tree and CI can build. Do NOT remove it.

Watch out for `node_modules/.cache`: eslint-loader caches per file, so a second build reuses
the cached results and succeeds even when the parser cannot load. A green build immediately
after a red one proves nothing. `rm -rf node_modules/.cache` before trusting a build.

`npx tsc --noEmit` is the only working quality gate until the Vite migration replaces this
toolchain with ESLint 9 + typescript-eslint.

## Tests

```bash
CI=true npm test        # react-scripts test --env=jsdom; CI=true stops it entering watch mode
```

Render smoke tests only, for `App`, `LeftPane`, `RightPane`, `DataTable` and `LoginDialog`.
They need no backend: `src/setupTests.js` swaps axios's adapter for the fake PostgREST in
`src/testUtils/postgrest.js`, and stubs the `window.$` / `window.download` globals that
`public/index.html` normally supplies via `<script>` tags. Written with
`@testing-library/react` and no jest-only globals so they port to Vitest in Batch 2.

## Backend: offline by default, or run it locally

With no backend, the UI loads but the schema tree is empty and a "Foreign keys function
does not exist in database" toast appears. That is the expected **offline** state, not a
regression.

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
