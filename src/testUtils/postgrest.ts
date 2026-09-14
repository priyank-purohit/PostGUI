/**
 * A tiny stand-in for a PostgREST server.
 *
 * Deliberately framework-agnostic: no `jest.mock()`, no `msw`, nothing that had to be
 * re-learned when this suite moved from jest to Vitest in batch 2. Batch 2 faked the
 * network through axios's own `adapter` hook; batch 3 replaced axios with `fetch` +
 * `AbortController`, so this now swaps `globalThis.fetch` for a function. Still a plain
 * assignment, still no runner-specific API.
 *
 * Fixture shapes are copied from a real pagila-backed PostgREST instance
 * (see .claude/skills/backend-dev), trimmed to two tables.
 */

/** Matches `src/data/config.json` -> databases[0].url. */
export const API_URL: string = "http://localhost:3001";

/** GET / -- the OpenAPI document DbSchema turns into the schema tree. */
export const OPENAPI = {
  swagger: "2.0",
  info: { title: "PostgREST API", version: "12.2.3" },
  host: "0.0.0.0:3000",
  basePath: "/",
  definitions: {
    actor: {
      required: ["actor_id", "first_name", "last_name", "last_update"],
      properties: {
        actor_id: {
          description: "Note:\nThis is a Primary Key.<pk/>",
          format: "integer",
          type: "integer",
        },
        first_name: { format: "text", type: "string" },
        last_name: { format: "text", type: "string" },
        last_update: {
          default: "now()",
          format: "timestamp with time zone",
          type: "string",
        },
      },
      type: "object",
    },
    film_actor: {
      required: ["actor_id", "film_id", "last_update"],
      properties: {
        actor_id: {
          description:
            "Note:\nThis is a Primary Key.<pk/>\nThis is a Foreign Key to `actor.actor_id`.<fk table='actor' column='actor_id'/>",
          format: "integer",
          type: "integer",
        },
        film_id: {
          description: "Note:\nThis is a Primary Key.<pk/>",
          format: "integer",
          type: "integer",
        },
        last_update: {
          default: "now()",
          format: "timestamp with time zone",
          type: "string",
        },
      },
      type: "object",
    },
  },
};

/** GET /rpc/foreign_keys -- drives the FK chips in the left pane. */
export const FOREIGN_KEYS = [
  {
    constraint_name: "film_actor_actor_id_fkey",
    table_name: "film_actor",
    column_name: "actor_id",
    foreign_table: "actor",
    foreign_column: "actor_id",
  },
];

/**
 * GET /rpc/primary_keys -- gates the row-editing feature.
 *
 * Note the composite key on film_actor: before the pg_catalog rewrite in
 * `scripts/CREATE FUNCTION.sql` this endpoint returned `[]` to every non-owner role,
 * which is exactly what silently disabled editing in production.
 */
export const PRIMARY_KEYS = [
  { table: "actor", primary_keys: ["actor_id"] },
  { table: "film_actor", primary_keys: ["actor_id", "film_id"] },
];

/** GET /actor -- two rows, real column types. */
export const ACTOR_ROWS = [
  {
    actor_id: 1,
    first_name: "PENELOPE",
    last_name: "GUINESS",
    last_update: "2024-09-30T17:32:40.627694+00:00",
  },
  {
    actor_id: 2,
    first_name: "NICK",
    last_name: "WAHLBERG",
    last_update: "2023-06-20T08:56:33.966744+00:00",
  },
];

/**
 * POST /rpc/login.
 *
 * `tokenExpiry` is a *millisecond epoch*, not a duration: `Auth.isAuthenticated()`
 * compares it against `Date.now()`. Batch 2's fixture said `3600`, which is neither --
 * it parsed, but it was already 1970, so this fixture described a login that could never
 * succeed. api/schemas.ts now requires the field and Auth rejects an expired one, which
 * is what turned the wrong value into something visible.
 */
export const LOGIN_RESPONSE = {
  token: "test.jwt.token",
  tokenExpiry: Date.now() + 60 * 60 * 1000,
};

/** A JSON response, as PostgREST would send it. */
function respond(data: unknown, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    statusText: "OK",
    headers: { "Content-Type": "application/json", ...headers },
  });
}

/**
 * Routes one request to a canned PostgREST response.
 * Anything unrecognised resolves to `[]` rather than rejecting, so a component that
 * grew a new call does not fail the smoke test with a misleading network error.
 */
export function routeRequest(url: string): Response {
  const path = url.replace(/^https?:\/\/[^/]+/, "");

  if (/\/rpc\/foreign_keys/.test(path)) {
    return respond(FOREIGN_KEYS);
  }
  if (/\/rpc\/primary_keys/.test(path)) {
    return respond(PRIMARY_KEYS);
  }
  if (/\/rpc\/login/.test(path)) {
    return respond(LOGIN_RESPONSE);
  }
  if (path === "" || path === "/") {
    return respond(OPENAPI);
  }
  if (/^\/actor/.test(path)) {
    return respond(ACTOR_ROWS, {
      "content-range": `0-1/${String(ACTOR_ROWS.length)}`,
    });
  }
  return respond([], { "content-range": "*/0" });
}

/** The URL a `fetch` was given, however it was spelled. */
function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") {
    return input;
  }
  return input instanceof URL ? input.href : input.url;
}

/**
 * Swaps `globalThis.fetch` for the fake one. Returns a restore function.
 * Every component reaches the network through `src/api/client.ts`, which uses the
 * global `fetch`, so one swap covers all of them.
 */
export function installPostgrestMock(): () => void {
  const previous = globalThis.fetch;
  globalThis.fetch = (input: RequestInfo | URL): Promise<Response> =>
    Promise.resolve(routeRequest(urlOf(input)));
  return () => {
    globalThis.fetch = previous;
  };
}
