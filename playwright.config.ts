/**
 * Playwright, against the real thing.
 *
 * ADR 0001 names Playwright as the end-to-end tool and the local Docker PostgREST +
 * pagila stack as what it runs against. Batches 1-10 built a 253-test Vitest suite that
 * needs no backend -- `src/setupTests.ts` swaps `globalThis.fetch` for a fake PostgREST --
 * which is the right shape for unit and component tests and cannot, by construction, tell
 * you whether the application works. This suite is the other half: a real browser, a real
 * PostgreSQL, a real PostgREST, real JWTs, and the production build.
 *
 * ## The production build, not the dev server
 *
 * `webServer` runs `pnpm preview`, which serves `dist/`. That is deliberate and it is
 * what makes this suite able to catch the class of bug batch 11 introduced on purpose:
 * the two `lazy()` boundaries in `RightPane`. A dev server resolves a dynamic import from
 * the module graph it already has; `preview` serves the chunks Rollup actually emitted,
 * with the real `modulepreload` map. Run `pnpm build` first -- `pnpm test:e2e` does.
 *
 * ## The backend is a precondition, not a fixture
 *
 * Starting PostgreSQL and PostgREST from inside a Playwright global setup would hide a
 * multi-minute first boot behind a test-runner spinner and make a Docker failure look
 * like a test failure. `globalSetup` therefore only *checks*, and fails with the command
 * to run. Locally that is `.claude/scripts/backend.sh up`; in CI it is a step in
 * `.github/workflows/ci.yml` that runs the same script.
 *
 * ## Serial, one worker
 *
 * The write tests (`edit.spec.ts`) insert, update and delete rows in a shared pagila
 * database, and the shared-link test reads a row count back. Parallel workers against one
 * database would make those flaky for reasons that have nothing to do with the
 * application. The suite is small enough that this costs seconds.
 */
import { defineConfig, devices } from "@playwright/test";

/**
 * Where `vite.config.ts` puts `preview`: 8771 unless `POSTGUI_PORT` says otherwise.
 *
 * `vite.config.ts` reads the same variable with the same three lines, and `webServer`
 * below passes this process's environment on to `pnpm preview`, so the two cannot
 * disagree. Two worktrees can therefore each have a server up. They still share one
 * database, so end-to-end runs have to take turns: `.claude/scripts/e2e-gate.sh`.
 */
const port = Number(process.env["POSTGUI_PORT"] ?? "8771");
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("POSTGUI_PORT must be a port number between 1 and 65535.");
}
export const BASE_URL = `http://127.0.0.1:${String(port)}`;

/** What `src/data/config.json` points at, and what `backend.sh up` brings up. */
export const POSTGREST_URL = "http://localhost:3001";

export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/globalSetup.ts",
  fullyParallel: false,
  workers: 1,
  forbidOnly: process.env["CI"] !== undefined,
  retries: process.env["CI"] !== undefined ? 1 : 0,
  // `html` writes the `playwright-report/` directory that ci.yml uploads. It only opens a
  // browser on a developer's terminal, never when `CI` is set.
  reporter:
    process.env["CI"] !== undefined
      ? [["github"], ["list"], ["html"]]
      : [["list"]],
  timeout: 60_000,
  expect: { timeout: 15_000 },

  use: {
    baseURL: BASE_URL,
    // 1440x900 is the size this project's before and after screenshots are taken at, so a
    // failure trace lines up with them.
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off",
  },

  projects: [
    {
      name: "chromium",
      // Playwright's own bundled Chromium. NOT `channel: "chrome"`: this machine has a
      // managed `BrowserSignin` policy on Google Chrome that makes every headless launch
      // hang forever with no error, and no flag overrides it.
      use: { ...devices["Desktop Chrome"] },
    },
  ],

  webServer: {
    command: "pnpm preview",
    url: BASE_URL,
    // Never adopt a server this run did not start. Anything already on the port may be
    // another worktree's build, or a dev server rather than `dist/`, and a green result
    // for somebody else's code looks exactly like a green result for this one. The cost
    // is having to stop your own `pnpm preview` first, or to set POSTGUI_PORT.
    reuseExistingServer: false,
    timeout: 60_000,
    stdout: "ignore",
    stderr: "pipe",
  },
});
