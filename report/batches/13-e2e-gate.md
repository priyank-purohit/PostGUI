---
batch: 13
name: An end-to-end gate the other batches can trust
phase: E — Follow-up
status: complete
commits: a7368b6, 124f6e2, b528601, 7a13ff0, b59e6f3
---

## Purpose

The 29 end-to-end tests from batch 11 were run again after three months and all passed. What
was wrong was around them:

- **A green run could be a green run of somebody else's code.** Without `CI` set, Playwright
  used whatever was already listening on port 8771. With several worktrees on one machine,
  that could be another worktree's build, or a dev server.
- **The helper scripts could break another worktree's work.** `backend.sh up` from a second
  checkout recreated the database container. `devserver.sh stop` killed every process on the
  port, and `devserver.sh start` reported somebody else's server as its own.
- **One edit in the UI could fail two tests for everybody**, with nothing to say why.
- **The CI workflow could not pass.** Its Node 20 leg crashes before anything is installed,
  and it uploaded a report that nothing wrote.

Follow-up batches run at the same time in separate worktrees, against one database. They all
needed the suite to mean something first, so this went ahead of them. The CI half waited for
batch 14, which chose the versions CI has to run.

No file under `src/` changed, so there are no screenshots.

## Work summary

### 1. A run tests its own build, or fails (`playwright.config.ts`, `vite.config.ts`)

`reuseExistingServer` is now `false` everywhere. If the port is taken, the run stops at once.

`POSTGUI_PORT` moves the dev server, `preview`, `devserver.sh` and the suite together. The
default is still 8771. Anything that is not a port number is refused, by both tools.

CI mode also writes the HTML report. `ci.yml` had uploaded `playwright-report/` since batch
11, and no reporter had ever created it.

### 2. The scripts keep to their own checkout (`.claude/scripts/`)

- **`backend.sh up` passes `--no-recreate`.** The compose file bind-mounts `sql/`, and
  Compose counts that path as part of the service's configuration. From another checkout the
  path differs, so Compose saw a changed service and replaced the container. The price is
  that `up` no longer applies an edit to `docker-compose.yml`. `restart` does.
- **`devserver.sh` acts only on the server it started**, recognised by its pid file and by
  the process's working directory. The second check matters because a pid file outlives a
  reboot and pids are reused.
- **`e2e-gate.sh` is new.** It builds, then runs the suite with no retries, behind a
  machine-wide lock. The lock is needed because every checkout writes to the same database,
  whatever port it uses.

### 3. The suite checks the row order it depends on (`e2e/globalSetup.ts`)

The application asks for a table preview without an `order`, so PostgreSQL returns rows in
the order they are stored. Any `UPDATE` moves a row, even one that puts the old value back.
`export.spec.ts` compares the first ten actors byte for byte. The setup step now checks that
they are 1 to 10 and, if not, prints the command that repairs the table.

### 4. A workflow that can pass (`.github/workflows/ci.yml`)

- The Node matrix goes from 20 and 24 to **24 and 26**, the two lines `engines` admits.
- The four actions move from `@v4` to `checkout@v7`, `pnpm/action-setup@v6`,
  `setup-node@v7` and `upload-artifact@v7`. All four `@v4` releases ask for Node 20, which
  GitHub removed from its runners in September 2026. `pnpm/action-setup` needed v6 anyway:
  its release notes put pnpm 11 support there.
- Both jobs have a time limit, 10 and 15 minutes.

`CLAUDE.md` and the `backend-dev`, `browser-test` and `run-app` skills describe all of this.
Two of the skills still quoted the offline message that batch 3 replaced; that is fixed too.

## Testing proof

### A foreign listener on 8771

Run on the merged tree, with a small Python web server on the port:

```
$ pnpm test:e2e
Error: http://127.0.0.1:8771 is already used, make sure that nothing is running on the
port/url or set reuseExistingServer:true in config.webServer.
[exit 1]
$ POSTGUI_PORT=8772 pnpm test:e2e
  29 passed (24.2s)
[exit 0]
```

While planning this batch, the old configuration was seen to do the opposite: with a server
already on 8771 it started none of its own and passed against that one.

### `backend.sh up` from a second worktree

A Compose dry run from this worktree against the running stack, which changes nothing:

```
up -d                     Container postgui-db Recreate
                          Container postgui-db Recreated
up -d --no-recreate       Container postgui-db Running
                          Container postgui-api Running
```

Then the real script. The container ids and start times are the same before and after:

```
/postgui-db   f9c0eacc08c2  started=2026-12-24T00:17:32.398825626Z  restarts=0
/postgui-api  0982a579a7eb  started=2026-12-24T00:17:34.977090585Z  restarts=0
```

First boot, `restart`, and an `up` after the owning checkout had been deleted were run on
throwaway copies of the stack, with their own names and ports. All three worked, and the 200
actors survived the `restart`.

### `devserver.sh` with somebody else on the port

```
$ .claude/scripts/devserver.sh start
port 8771 is in use by pid 71777, running in /private/var/folders/…/tmp.pM8slnbuHf
This script did not start it, so it will neither use it nor stop it.
For a second server: POSTGUI_PORT=<free port> …/devserver.sh start
[exit 1]
$ .claude/scripts/devserver.sh stop
nothing to stop: this checkout has no dev server running
port 8771 is still in use by pid 71777, …; left alone
[exit 0]
-- a stale pid file whose pid now belongs to somebody else
$ .claude/scripts/devserver.sh stop
nothing to stop: this checkout has no dev server running
[exit 0]
dummy after two stops, a restart and a stale-pid stop: alive, serving 'not PostGUI'
```

The ordinary cycle was run as well: start, start again, status, restart, stop, and a start
over a dead pid.

### The lock

```
lockf -k -t 0 /tmp/postgui-e2e.lock true, while a run holds it     already locked, exit 75
```

The Linux half of the script uses `flock`. It was run in an Ubuntu container with a stand-in
for `pnpm`: arguments reach the command, its exit status comes back, and a held lock gives 75.

### The row-order check

A no-op `UPDATE` of actor 1, on the local sample database. The checksum covers every column
of every row, so it shows that only the row's position changed:

```
before      first ten: [1,2,3,4,5,6,7,8,9,10]    rows: 200   md5: 8e4ccb6f…
after       first ten: [2,3,4,5,6,7,8,9,10,11]   rows: 200   md5: 8e4ccb6f…

export.spec.ts, with the check switched off      2 failed, 1 passed

the suite, with the check on                     exit 1, no test started
  Error: The first ten `actor` rows are [2,3,4,5,6,7,8,9,10,11], not 1 to 10, so the
  byte-for-byte checks in e2e/export.spec.ts would fail. Somebody has updated one
  of those rows, which moves it. Put the table back in primary-key order with:
    docker exec postgui-db psql -U postgres -d postgui -c 'CLUSTER actor USING actor_pkey'

that command, then the suite                     first ten: 1 to 10, same md5; 29 passed
```

### The suite

```
$ .claude/scripts/e2e-gate.sh
8b84536, before anything                         29 passed (27.8s)
b528601, after parts 1 to 3                      29 passed (31.0s)
b5356bb, with batches 12 and 14 merged           29 passed (24.0s)

$ .claude/scripts/e2e-gate.sh --repeat-each=5
b59e6f3, final                                   145 passed (2.1m)
```

The first of those ran the plan's own command, before the script existed. No run used a
retry.

### The gates

At `7a13ff0`, and the same five passed before each earlier commit:

```
pnpm typecheck       exit 0
pnpm lint            exit 0
pnpm test            22 files, 268 tests passed
pnpm format:check    exit 0
pnpm build           initial 828.16 kB / 260.04 kB gzipped, total 1534.83 / 471.69; exit 0
```

### The workflow, without GitHub

**The workflow has never run on GitHub.** The branch is not pushed. This is what was done
instead.

`actionlint` 1.7.12 finds nothing in the new file.

Both jobs were run in clean `ubuntu:26.04` containers with two CPUs, which is the release
`ubuntu-latest` names today. Only tracked files were copied in. The backend was a first boot
of the repository's own `backend.sh up` on an empty volume. pnpm and Node were installed by
**the published code of `pnpm/action-setup@v6` and `actions/setup-node@v7`**, started the way
a runner starts it:

| Step | Node 24.24.0 | Node 26.15.1 |
| --- | --- | --- |
| `pnpm/action-setup@v6` | pnpm 11.29.1 | pnpm 11.29.1 |
| `pnpm install --frozen-lockfile` | pass | pass |
| `pnpm typecheck`, `pnpm lint`, `pnpm build` | pass | pass |
| `pnpm test` | 268 passed | 268 passed |
| `playwright install --with-deps chromium` | pass | pass |
| `CI=true pnpm test:e2e` | **29 passed (27.3s)** | **29 passed (24.8s)** |
| `playwright-report/index.html` | written | written |
| whole run, downloads included | 119 s | 118 s |

CI runs the end-to-end suite on Node 24 only. The Node 26 run is extra.

### Not verified

- **Everything that needs GitHub:** `actions/checkout`, the pnpm cache (outside GitHub the
  cache service cannot be reached, so `setup-node` skipped it), the artifact upload, and
  `backend.sh up` on a runner's own Docker.
- **amd64.** The containers were arm64. GitHub's runners are not.
- **That the old actions really fail.** They ask for a Node version GitHub says it has
  removed. Nobody has watched one run since.
- **What the old `devserver.sh stop` did to another worktree** was read from the script, not
  run, because running it would have been the harm.

## What the plan got wrong

- **Node 26 needs no workaround.** Under Vitest 4, 43 unit tests failed there, and the plan
  passed Node a flag to fix it. Batch 14's Vitest 5 fixes it, so the flag was left out.
- **The plan's container proof used Ubuntu 24.04.** `ubuntu-latest` has moved to 26.04 since,
  so the proof was repeated there.
- **Its row-order query could have missed the problem.** It asked for `actor_id` alone, which
  PostgreSQL may answer from an index, in the index's order. The check sends exactly the
  request the application sends.
- **This batch briefly said `restart` was needed when the checkout that created the
  containers is gone.** A test showed that `up` is enough, and the comment was corrected.
