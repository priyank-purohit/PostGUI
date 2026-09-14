/**
 * Checks the preconditions this suite cannot create for itself, and says exactly what to
 * run when one is missing.
 *
 * Two things have to be true before a single test is worth starting, and each of them
 * fails in a way that would otherwise be reported as a mysterious test failure twenty
 * lines into the first spec:
 *
 * 1. **PostgREST is answering.** Without it the application loads into its offline state
 *    -- empty schema tree, one toast -- and every selector in the suite times out.
 * 2. **`change_log` exists.** Batch 11 added it to the backend fixture, and the edit
 *    specs assert the audit rows it receives. A stack whose volume predates that file
 *    will pass `up` and fail the write tests, so the check names `reset` rather than
 *    `up`.
 */
import { loginResponseSchema } from "../src/api/schemas";
import { POSTGREST_URL } from "../playwright.config";

const HINT_UP = "  .claude/scripts/backend.sh up";
const HINT_RESET = "  .claude/scripts/backend.sh reset";

async function loginToken(): Promise<string> {
  const response = await fetch(`${POSTGREST_URL}/rpc/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "admin@postgui.local", pass: "postgui" }),
  });
  if (!response.ok) {
    throw new Error(
      `The backend is up but login() failed (HTTP ${String(response.status)}).\n` +
        `The JWT secret is written at init, so a changed JWT_SECRET desynchronises\n` +
        `Postgres and PostgREST. Re-initialise it:\n${HINT_RESET}`,
    );
  }
  // PostgREST returns either `{token}` or `[{token}]` depending on the version and the
  // function's return type. `src/api/schemas.ts` accepts both, so this uses the
  // application's schema rather than a second opinion about the same wire format.
  const body: unknown = await response.json();
  return loginResponseSchema.parse(body).token;
}

export default async function globalSetup(): Promise<void> {
  let ok = false;
  try {
    const probe = await fetch(`${POSTGREST_URL}/`, {
      signal: AbortSignal.timeout(5_000),
    });
    ok = probe.ok;
  } catch {
    ok = false;
  }
  if (!ok) {
    throw new Error(
      `PostGUI's end-to-end suite needs the local PostgreSQL + PostgREST stack at\n` +
        `${POSTGREST_URL}, and nothing answered. Start it with:\n${HINT_UP}\n`,
    );
  }

  const token = await loginToken();
  const changeLog = await fetch(`${POSTGREST_URL}/change_log?limit=1`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (changeLog.status === 404) {
    throw new Error(
      `The backend is up but has no \`change_log\` table, so every successful row write\n` +
        `will report "Error committing CHANGE LOG!" and e2e/edit.spec.ts will fail.\n` +
        `It is created by .claude/backend/sql/70-change-log.sql, which only runs on an\n` +
        `empty volume. Re-initialise:\n${HINT_RESET}\n`,
    );
  }
}
