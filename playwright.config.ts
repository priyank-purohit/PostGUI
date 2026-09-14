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

/** Where `vite.config.ts` puts both the dev server and `preview`. */
export const BASE_URL = "http://127.0.0.1:8771";

/** What `src/data/config.json` points at, and what `backend.sh up` brings up. */
export const POSTGREST_URL = "http://localhost:3001";

export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/globalSetup.ts",
  fullyParallel: false,
  workers: 1,
  forbidOnly: process.env["CI"] !== undefined,
  retries: process.env["CI"] !== undefined ? 1 : 0,
  reporter:
    process.env["CI"] !== undefined ? [["github"], ["list"]] : [["list"]],
  timeout: 60_000,
  expect: { timeout: 15_000 },

  use: {
    baseURL: BASE_URL,
    // 1440x900 is what every screenshot in report/assets was captured at, so a failure
    // trace lines up with the report.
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
    reuseExistingServer: process.env["CI"] === undefined,
    timeout: 60_000,
    stdout: "ignore",
    stderr: "pipe",
  },
});
