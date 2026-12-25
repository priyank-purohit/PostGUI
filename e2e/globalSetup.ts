/**
 * Checks the preconditions this suite cannot create for itself, and says exactly what to
 * run when one is missing.
 *
 * Three things have to be true before a single test is worth starting, and each of them
 * fails in a way that would otherwise be reported as a mysterious test failure twenty
 * lines into a spec:
 *
 * 1. **PostgREST is answering.** Without it the application loads into its offline state
 *    -- empty schema tree, one toast -- and every selector in the suite times out.
 * 2. **`change_log` exists.** Batch 11 added it to the backend fixture, and the edit
 *    specs assert the audit rows it receives. A stack whose volume predates that file
 *    will pass `up` and fail the write tests, so the check names `reset` rather than
 *    `up`.
 * 3. **The first ten `actor` rows come back as 1 to 10.** `export.spec.ts` compares an
 *    export of them byte for byte, and the application asks for a preview without an
 *    `order`, so PostgreSQL answers in the order the rows are stored. An `UPDATE` moves a
 *    row, even one that puts the old value back, and the database is shared: one edit to
 *    PENELOPE GUINESS in anybody's browser breaks two tests for everybody.
 */
import {
  loginResponseSchema,
  tableRowsResponseSchema,
} from "../src/api/schemas";
import { POSTGREST_URL } from "../playwright.config";

const HINT_UP = "  .claude/scripts/backend.sh up";
const HINT_RESET = "  .claude/scripts/backend.sh reset";
const HINT_CLUSTER =
  "  docker exec postgui-db psql -U postgres -d postgui -c 'CLUSTER actor USING actor_pkey'";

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
        `Postgres and PostgREST. Re-initialise it:\n${HINT_RESET}`
    );
  }
  // PostgREST returns either `{token}` or `[{token}]` depending on the version and the
  // function's return type. `src/api/schemas.ts` accepts both, so this uses the
  // application's schema rather than a second opinion about the same wire format.
  const body: unknown = await response.json();
  return loginResponseSchema.parse(body).token;
}

export default async function globalSetup(): Promise<void> {
  let ok: boolean;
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
        `${POSTGREST_URL}, and nothing answered. Start it with:\n${HINT_UP}\n`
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
        `It is created by scripts/CREATE TABLE change_log.sql, which only runs here on\n` +
        `an empty volume. Re-initialise:\n${HINT_RESET}\n`
    );
  }

  // Exactly the request the application makes for a preview. Asking for `actor_id` alone
  // would be a different query, which PostgreSQL may answer from an index, in its order.
  const preview = await fetch(`${POSTGREST_URL}/actor?limit=10`);
  const body: unknown = await preview.json();
  const ids = tableRowsResponseSchema.parse(body).map((row) => row["actor_id"]);
  if (ids.length !== 10 || ids.some((id, index) => id !== index + 1)) {
    throw new Error(
      `The first ten \`actor\` rows are ${JSON.stringify(ids)}, not 1 to 10, so the\n` +
        `byte-for-byte checks in e2e/export.spec.ts would fail. Somebody has updated one\n` +
        `of those rows, which moves it. Put the table back in primary-key order with:\n` +
        `${HINT_CLUSTER}\n` +
        `If that does not do it, a row was added or deleted. Re-initialise:\n${HINT_RESET}\n`
    );
  }
}
