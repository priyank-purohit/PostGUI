/**
 * A tiny stand-in for a PostgREST server, plus the browser globals PostGUI expects
 * a real page to have already provided.
 *
 * Deliberately framework-agnostic: no `jest.mock()`, no `msw`, nothing that has to be
 * re-learned when this suite moves to Vitest. Network faking is done through axios's
 * own `adapter` hook, and the globals are plain assignments to `window`.
 *
 * Fixture shapes are copied from a real pagila-backed PostgREST instance
 * (see .claude/skills/backend-dev), trimmed to two tables.
 */

/** Matches `src/data/config.json` -> databases[0].url. */
export const API_URL = "http://localhost:3001";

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

/** POST /rpc/login -- Auth.js reads `token` and `tokenExpiry`. */
export const LOGIN_RESPONSE = {
  token: "test.jwt.token",
  tokenExpiry: 3600,
};

function respond(config, data, headers) {
  return {
    data: data,
    status: 200,
    statusText: "OK",
    headers: headers || {},
    config: config,
    request: {},
  };
}

/**
 * Routes one axios request to a canned PostgREST response.
 * Anything unrecognised resolves to `[]` rather than rejecting, so a component that
 * grew a new call does not fail the smoke test with a misleading network error.
 */
export function routeRequest(config) {
  var url = String(config.url || "");
  var path = url.replace(/^https?:\/\/[^/]+/, "");

  if (/\/rpc\/foreign_keys/.test(path)) {
    return respond(config, FOREIGN_KEYS);
  }
  if (/\/rpc\/primary_keys/.test(path)) {
    return respond(config, PRIMARY_KEYS);
  }
  if (/\/rpc\/login/.test(path)) {
    return respond(config, LOGIN_RESPONSE);
  }
  if (path === "" || path === "/") {
    return respond(config, OPENAPI);
  }
  if (/^\/actor/.test(path)) {
    return respond(config, ACTOR_ROWS, {
      "content-range": "0-1/" + ACTOR_ROWS.length,
    });
  }
  return respond(config, [], { "content-range": "*/0" });
}

/**
 * Swaps axios's adapter for the fake one. Returns a restore function.
 * Every component reaches the network through the default axios instance
 * (`import axios from "axios"`), so one swap covers all of them.
 */
export function installPostgrestMock(axios) {
  var previous = axios.defaults.adapter;
  axios.defaults.adapter = function (config) {
    return Promise.resolve(routeRequest(config));
  };
  return function restore() {
    axios.defaults.adapter = previous;
  };
}

/**
 * PostGUI loads jQuery and the jQuery-QueryBuilder plugin from `public/index.html`
 * script tags, not from the bundle, so `window.$` simply does not exist under a test
 * renderer. RightPane calls `window.$(el).queryBuilder(...)` in componentDidMount AND
 * (unguarded) in componentWillUnmount, so without this stub every unmount throws.
 *
 * Replacing this pair of globals with a real import is part of the planned
 * react-querybuilder migration; until then, tests need the same globals the page has.
 */
export function installJQueryStub(win) {
  var target = win || window;
  var previousJQuery = target.$;
  var previousDownload = target.download;

  function queryBuilder(method) {
    if (method === "getRules") {
      return { condition: "AND", rules: [], valid: true };
    }
    return undefined;
  }
  // RightPane writes to `$(el).queryBuilder.constructor.DEFAULTS.{operators,lang}`.
  queryBuilder.constructor = { DEFAULTS: { operators: [], lang: {} } };

  var api = { queryBuilder: queryBuilder, on: function () { return api; } };
  target.$ = function () { return api; };
  target.jQuery = target.$;
  // `public/download.js`, used by the Downloads pane.
  target.download = function () {};

  return function restore() {
    target.$ = previousJQuery;
    target.jQuery = previousJQuery;
    target.download = previousDownload;
  };
}

/**
 * `src/components/App.tsx` calls `ReactDOM.render(..., document.getElementById("root"))`
 * at module scope, so merely importing it needs a #root element to exist. (That import
 * time side effect is itself a bug -- index.js renders App a second time -- but fixing it
 * belongs to the component rewrite, not here.)
 */
export function ensureRootElement(doc) {
  var d = doc || document;
  if (!d.getElementById("root")) {
    var root = d.createElement("div");
    root.id = "root";
    d.body.appendChild(root);
  }
}
