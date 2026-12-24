---
name: browser-test
description: Visually verify a PostGUI change in a real browser using headless Chrome. Boots the Vite dev server, captures before/after screenshots via the chrome-headless MCP server, and compares them. Use whenever a change affects rendered UI, or when asked to screenshot, visually check, smoke-test, or prove a UI change actually works.
---

# Browser testing PostGUI

Drives the running app in headless Chrome and proves a change with before/after
screenshots. Everything runs locally; nothing is published.

## Tools to use

Use the **`chrome-headless`** MCP server (tools named `mcp__chrome-headless__*`), defined in
this repo's `.mcp.json`.

Do **not** use the global `chrome-devtools` plugin server here. It launches
`/Applications/Google Chrome.app`, which a managed sign-in policy on this machine blocks —
it hangs forever with no error. `chrome-mcp.sh` points at a policy-free
`chrome-headless-shell` instead, with `--headless --isolated --viewport 1440x900`.

If `mcp__chrome-headless__*` tools are missing, the MCP server has not loaded — tell the
user to restart Claude Code in this directory, and fall back to reporting that the visual
check could not run. Do not silently skip it.

## Workflow

### 1. Start the dev server

```bash
.claude/scripts/devserver.sh start     # returns once the server answers; safe to repeat
```

If another worktree has port 8771, `start` says so and exits 1. It never hands you that
server, because you would be photographing somebody else's code. Take a port of your own, and
use it in every URL below:

```bash
export POSTGUI_PORT=8772
.claude/scripts/devserver.sh start     # -> http://127.0.0.1:8772
```

Vite has no build step to wait for at startup — it transforms each module when the browser
asks for it — so `start` returning means the server is serving, and the first navigation is
what actually compiles the app. That is the opposite of the CRA setup this replaced, where
HTTP 200 arrived long before the bundle did.

Other subcommands: `status`, `stop`, `restart`, `logs [n]`, `mark`, `wait-compile <mark>`.

### 2. Get the page ID

```
mcp__chrome-headless__list_pages
```

Page-ID routing is on, so **every** page-scoped call needs `pageId`, and it is a **number**
(`1`), not a string (`"1"`). Fetch it once and reuse it.

### 3. Capture "before"

```
mcp__chrome-headless__navigate_page   pageId=1  url="http://127.0.0.1:8771/"
mcp__chrome-headless__take_screenshot pageId=1  filePath="<abs repo path>/.claude/screenshots/<slug>/before-<view>.png"
```

`filePath` must be an **absolute path under `.claude/screenshots/`** — that directory is the
server's only writable workspace root, and relative paths resolve against the process cwd,
not the workspace, so they get rejected.

Pick a `<slug>` per task (e.g. `left-pane-scroll`) and a `<view>` per screen state. Use
`fullPage=true` for long pages. Take screenshots of *every* state the change touches, not
just the default one.

### 4. Make the change, then wait for the rebuild

```bash
MARK=$(.claude/scripts/devserver.sh mark)    # BEFORE editing source
# ... edit files ...
.claude/scripts/devserver.sh wait-compile "$MARK"
```

`wait-compile` blocks until Vite has processed *that* edit and exits non-zero if the module
failed to transform. Skipping it is the usual cause of an "after" shot that looks identical
— you photographed the old bundle.

The markers it watches for are Vite's HMR log lines:

```
22:27:29 [vite] (client) hmr update /src/components/Help.tsx
22:27:31 [vite] (client) page reload src/index.tsx
22:27:31 [vite] Internal server error: <path>/src/components/Help.tsx: Unexpected token (117:6)
```

Vite does **not** type-check, by design — run `pnpm typecheck` (about 0.8s) as a separate step
whenever you touch `.ts`/`.tsx`.

Hot reload updates the page in place. Re-navigate (or `mcp__chrome-headless__navigate_page`
with the same URL) if the app holds client-side state you need to reset.

### 5. Capture "after" and compare

Write to `after-<view>.png` alongside the before shot, then:

```bash
shasum .claude/screenshots/<slug>/{before,after}-<view>.png
```

Identical hashes mean the UI did not change — treat that as a failed verification unless the
change was genuinely invisible, and say so rather than claiming success. (For a change that
is *supposed* to be invisible, such as the batch-2 toolchain swap, identical hashes are the
result you want. Two caveats when chasing that: the feature-discovery prompt animates, so
dismiss it first with a `mousedown` on `document.body`, and a focused text field blinks a
caret, which shows up as ~19 differing pixels in a 1×19 box. Everything else renders
deterministically.)

Then `Read` both PNGs and describe the actual visual delta. Report what you *see*, not what
you expect to see.

### 6. Check the console

```
mcp__chrome-headless__list_console_messages pageId=1
```

Flag any new errors the change introduced.

## Expected offline noise — not regressions

No PostgREST backend runs at `http://localhost:3001` by default, so a clean baseline still
shows an empty schema tree, a `Cannot reach the database at http://localhost:3001/` toast, and
failed `fetch` requests to `localhost:3001`. Only report console/network errors that are
*new* relative to the before shot.

## Housekeeping

Run `.claude/scripts/devserver.sh stop` when you are done: a server left on 8771 makes the
next end-to-end run refuse to start. `stop` only ever stops this checkout's own server.

`.claude/screenshots/` and `.claude/.run/` are gitignored. Keep a task's before/after pair
until the work is reviewed; delete stale slugs when starting unrelated work.
