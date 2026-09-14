/**
 * User-facing copy for every way a PostgREST call can go wrong.
 *
 * This module exists so the sentences are in one greppable place rather than inlined in
 * a `.catch` -- which is how three different failures ended up sharing one wrong
 * sentence for eight years. Read the table below as the specification for what the app
 * now claims, and `messages.test.ts` as the proof that no two states share a sentence.
 *
 * The distinction the batch-3 brief asks for, spelled out for `/rpc/primary_keys`:
 *
 * | what happened                       | what the user is told                          |
 * |-------------------------------------|------------------------------------------------|
 * | container stopped, nothing listening| "Cannot reach the database at <url>."           |
 * | `DROP FUNCTION primary_keys()`      | "This database has no primary_keys function..." |
 * | the function returned `[]`          | "...reports no primary keys. Row editing off."  |
 * | it returned `{"nope": 1}`           | "...answered in a shape PostGUI does not..."    |
 */
import type { ApiFailure } from "./errors";

export type Endpoint =
  | "schema"
  | "foreign_keys"
  | "primary_keys"
  | "login"
  | "rows";

const SUBJECT: Record<Endpoint, string> = {
  schema: "the database schema",
  foreign_keys: "foreign key information",
  primary_keys: "primary key information",
  login: "the login response",
  rows: "table rows",
};

/** The PostgREST function behind an endpoint, where there is one. */
const FUNCTION_NAME: Partial<Record<Endpoint, string>> = {
  foreign_keys: "foreign_keys",
  primary_keys: "primary_keys",
  login: "login",
};

function serverDetail(body: { message: string | null } | null): string {
  const message = body?.message;
  return message === undefined || message === null || message === ""
    ? ""
    : ` The server said: ${message}`;
}

/**
 * The sentence to show a user for one failure at one endpoint.
 *
 * Note what is *not* here: an empty result. `[]` parses, so it never reaches this
 * function -- `describeEmpty` below covers it, and the caller decides which to call.
 */
export function describeFailure(
  failure: ApiFailure,
  endpoint: Endpoint,
): string {
  const subject = SUBJECT[endpoint];
  const fn = FUNCTION_NAME[endpoint];

  switch (failure.kind) {
    case "unreachable":
      return `Cannot reach the database at ${failure.url}. The server may be down, or the URL in config.json may be wrong.`;

    case "missing":
      return fn === undefined
        ? `No PostgREST API at ${failure.url} — the server answered, but there is nothing there (404).`
        : `This database has no ${fn}() function — it answered 404. Install it from scripts/CREATE FUNCTION.sql, or switch it off in config.json.`;

    case "unauthorized":
      // Login is the one endpoint where 401/403 is the *expected* answer to a wrong
      // password, so it gets its own sentence rather than the generic permissions one.
      if (endpoint === "login") {
        return `Login failed — the database rejected these credentials.${serverDetail(failure.body)}`;
      }
      return fn === undefined
        ? `Not authorized to read ${subject} (HTTP ${String(failure.status)}). Try logging in.${serverDetail(failure.body)}`
        : `Not authorized to call ${fn}() (HTTP ${String(failure.status)}). The function exists but this role may not execute it.${serverDetail(failure.body)}`;

    case "http":
      return `The database returned HTTP ${String(failure.status)} for ${subject}.${serverDetail(failure.body)}`;

    case "malformed":
      return `The database answered for ${subject} in a shape PostGUI does not understand (${failure.detail}).`;

    case "aborted":
      return `Request for ${subject} was cancelled.`;
  }
}

/**
 * The sentence for a well-formed response that contains nothing.
 *
 * This is the case that had no sentence at all before: `primary_keys()` returning `[]`
 * crashed on `response.data[0]["primary_keys"]` and was reported as a missing function,
 * and an anonymous OpenAPI document with no `definitions` key -- a real response, see
 * `src/testUtils/fixtures/openapi-postgrest7-anonymous.json` -- silently produced an
 * empty schema tree with no message whatsoever.
 */
export function describeEmpty(endpoint: Endpoint): string {
  switch (endpoint) {
    case "schema":
      return "The database exposes no tables to you. If it is not public, log in for full access.";
    case "foreign_keys":
      return "This database reports no foreign keys.";
    case "primary_keys":
      return "This database reports no primary keys, so row editing stays disabled.";
    case "login":
    case "rows":
      return "The database returned no data.";
  }
}
