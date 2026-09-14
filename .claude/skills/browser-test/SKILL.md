---
name: browser-test
description: Visually verify a PostGUI change in a real browser using headless Chrome. Boots the CRA dev server, captures before/after screenshots via the chrome-headless MCP server, and compares them. Use whenever a change affects rendered UI, or when asked to screenshot, visually check, smoke-test, or prove a UI change actually works.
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
.claude/scripts/devserver.sh start     # idempotent; waits for a real "Compiled" marker
```

`start` returns only once the bundle has actually compiled — HTTP 200 alone is not proof,
because webpack-dev-server serves `public/` before the bundle is ready.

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

`wait-compile` blocks until *that* edit has rebuilt, and exits non-zero on
`Failed to compile`. Skipping it is the usual cause of an "after" shot that looks identical
— you photographed the old bundle.

It returns on `Files successfully emitted`, because CRA's typecheck worker dies on modern
Node and `Compiled successfully!` often never prints. The bundle is live at that point, but
**type errors are never reported by the dev server** — run `npx tsc --noEmit` (~2s) as a
separate check whenever you touch `.ts`/`.tsx`.

Hot reload updates the page in place. Re-navigate (or `mcp__chrome-headless__navigate_page`
with the same URL) if the app holds client-side state you need to reset.

### 5. Capture "after" and compare

Write to `after-<view>.png` alongside the before shot, then:

```bash
shasum .claude/screenshots/<slug>/{before,after}-<view>.png
```

Identical hashes mean the UI did not change — treat that as a failed verification unless the
change was genuinely invisible, and say so rather than claiming success.

Then `Read` both PNGs and describe the actual visual delta. Report what you *see*, not what
you expect to see.

### 6. Check the console

```
mcp__chrome-headless__list_console_messages pageId=1
```

Flag any new errors the change introduced.

## Expected offline noise — not regressions

No PostgREST backend runs at `http://localhost:3001` by default, so a clean baseline still
shows an empty schema tree, a `Foreign keys function does not exist in database` toast, and
failed XHRs to `localhost:3001`. Only report console/network errors that are *new* relative
to the before shot.

## Housekeeping

`.claude/screenshots/` and `.claude/.run/` are gitignored. Keep a task's before/after pair
until the work is reviewed; delete stale slugs when starting unrelated work.
