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
  "schema" | "foreign_keys" | "primary_keys" | "login" | "rows";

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
  endpoint: Endpoint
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

// ---------------------------------------------------------------------------------
// Writes to one row
// ---------------------------------------------------------------------------------

/**
 * What a PATCH or a DELETE meant for one row did instead, when the server said 200.
 *
 * PostgREST answers a write with the rows it changed, and until now nothing read the
 * answer. A filter that matched no row came back `200 []` and was shown, and written to
 * the change log, as a change that had been made.
 */
export type WriteMiss =
  /** No row was written. */
  | { kind: "none" }
  /** PostgREST refused it for matching more than one row (`PGRST124`). Nothing was written. */
  | { kind: "refused" }
  /** These rows were written, and they are not the one row that was picked, or not only it. */
  | { kind: "others"; rows: string[] };

/** How many rows a sentence names before it counts the rest. */
const ROWS_NAMED = 5;

/**
 * The sentence for a write that did not do what was asked.
 *
 * `where` and each of `rows` are a row's key spelled for a person: `code = A+B`.
 *
 * `none` says what the database reported and no more, because that is all that is known. A
 * row that somebody else has deleted answers this way, and so does one that a policy or a
 * trigger declined to change, including a trigger that records the deletion itself and
 * cancels the DELETE.
 */
export function describeWriteMiss(
  action: "change" | "delete",
  where: string,
  miss: WriteMiss
): string {
  const done = action === "delete" ? "deleted" : "changed";
  switch (miss.kind) {
    case "none":
      return `Nothing was ${done}: the database reported no row ${done} where ${where}. The row may have been changed or removed since it was read, or the database may not allow this.`;

    case "refused":
      return `Nothing was ${done}: the database refused, because this would have reached more than one row and it was meant for the one where ${where}.`;

    case "others": {
      // What was seen, and no more. One row with another key is usually another row, and
      // could be the right one after a trigger rewrote its key.
      const [only] = miss.rows;
      if (miss.rows.length === 1 && only !== undefined) {
        return `The database ${done} a row with a different key. This was meant for the row where ${where}, and the row it ${done} is the one where ${only}.`;
      }
      const named = miss.rows.slice(0, ROWS_NAMED).join("; ");
      const rest = miss.rows.length - ROWS_NAMED;
      return `The database ${done} ${String(miss.rows.length)} rows, and this was meant for one, the row where ${where}. It ${done}: ${named}${rest > 0 ? `; and ${String(rest)} more` : ""}.`;
    }
  }
}

/**
 * Why a row on screen cannot be edited or deleted.
 *
 * - `inexact`: its key is a number that `JSON.parse` may have rounded. A browser holds a
 *   number in 53 bits, so `9007199254740993` arrives as `...992`, and a write addressed by
 *   what arrived goes to the neighbour.
 * - `duplicate`: another row on screen has the same key. Two long numbers that round to the
 *   same short one look like this, and so does a table whose reported key is not unique.
 * - `unaddressable`: its key is missing, or is a list or an object, which this application
 *   does not know how to spell in a filter.
 */
export type RowLock = "inexact" | "duplicate" | "unaddressable";

function lockReason(lock: RowLock, several: boolean): string {
  switch (lock) {
    case "inexact":
      return `${several ? "Their" : "Its"} key is a number too long for a browser to hold exactly (more than 15 digits, or a whole number above 9007199254740991), so the key shown may be rounded and a change could reach a different row.`;

    case "duplicate":
      return `${several ? "They have" : "It has"} the same key as another row here, as far as a browser can tell, so a change could reach the wrong one.`;

    case "unaddressable":
      return `${several ? "Their" : "Its"} key is missing, or is a list or an object, and PostGUI cannot address ${several ? "them" : "it"} safely.`;
  }
}

/** For the row somebody has just tried to edit. */
export function describeLockedRow(lock: RowLock): string {
  return `This row cannot be edited or deleted here. ${lockReason(lock, false)}`;
}

/** For the edit card, which counts them. */
export function describeLockedRows(lock: RowLock, count: number): string {
  return `${String(count)} of these rows cannot be edited or deleted. ${lockReason(lock, count !== 1)}`;
}
