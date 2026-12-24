---
name: run-app
description: Run the whole PostGUI stack locally — PostgreSQL, PostgREST and the Vite dev server — verify all three answer, and open the app in the user's browser. Use when asked to run, start, launch or open the app, rather than starting pieces by hand.
---

# Run the full stack

Three tiers, two scripts. Run them in this order; both can be repeated, so an already-running
stack just re-verifies. If `devserver.sh start` says another process has port 8771, that is
usually another worktree: leave it alone and prefix the command with `POSTGUI_PORT=8772`.

```bash
.claude/scripts/backend.sh up        # PostgreSQL 5434 + PostgREST 3001 (starts Docker if needed)
.claude/scripts/devserver.sh start   # Vite -> http://127.0.0.1:8771, returns once it answers
```

Details of each live in the **`backend-dev`** and **`browser-test`** skills; don't restate them here.

## Verify before reporting success

`devserver.sh start` returning only proves Vite is listening — not that the app has data.
Check the boundary too:

```bash
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:8771/       # 200
curl -s "http://127.0.0.1:3001/actor?limit=2"                        # real pagila rows
```

Empty or refused on the second means the UI will load in its **offline** state — empty schema
tree and a "Cannot reach the database" toast. That is expected without a backend, but it is
not "running the app": say so rather than reporting success.

## Then open it

```bash
open http://127.0.0.1:8771
```

Only when the user asked for a browser. For scripted or headless work use **`browser-test`**,
which drives `chrome-headless` instead — never `open`, and never Google Chrome headlessly on
this machine.

## Shutting down

```bash
.claude/scripts/devserver.sh stop
.claude/scripts/backend.sh down      # keeps data; `reset` drops the volume. Every worktree
                                     # shares this backend, so only when nobody else needs it
```

## Notes

- Login credentials for the edit path: `.claude/scripts/backend.sh creds`.
- Dev server log: `.claude/.run/devserver.log`. Port and host live in `vite.config.ts`.
- `pnpm install` first only if `node_modules` is absent.
