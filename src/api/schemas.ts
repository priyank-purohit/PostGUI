/**
 * Zod schemas for every response PostGUI reads off a PostgREST server.
 *
 * ADR 0001, decisions 4-6: this is the file the whole `any` ban rests on. `JSON.parse`
 * is declared as returning `any` in TypeScript's own lib definitions, so no compiler
 * flag can catch a wrong-shaped response -- only a runtime check can. Everything that
 * crosses the network arrives here as `unknown` and leaves as a named type.
 *
 * Two properties are deliberate and worth not "tidying up":
 *
 * 1. **Objects are loose, not strict.** PostgREST adds keys between versions, and a new
 *    key is not a failure. What matters is that the keys we *read* exist and have the
 *    type we assume. `src/testUtils/fixtures/` carries three real OpenAPI documents --
 *    PostgREST 7.0.1 authenticated, 7.0.1 anonymous, and 12.2.3 -- and all three parse.
 * 2. **Empty is valid, not an error.** `primary_keys()` returning `[]` parses fine. It
 *    is the *caller's* job to say "this database reports no primary keys", which is a
 *    different sentence from "this database has no primary_keys function". Conflating
 *    those two is the eight-year-old bug this batch exists to kill.
 */
import { z } from "zod";

// ---------------------------------------------------------------------------------
// JSON
// ---------------------------------------------------------------------------------

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

/** Recursive, so the annotation has to be written by hand -- Zod cannot infer a cycle. */
export const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema),
  ]),
);

// ---------------------------------------------------------------------------------
// GET / -- the OpenAPI (Swagger 2.0) document
// ---------------------------------------------------------------------------------

/** One column, as PostgREST describes it. `type` drives the query builder's operators. */
export const openApiPropertySchema = z.looseObject({
  type: z.string().optional(),
  format: z.string().optional(),
  description: z.string().optional(),
  maxLength: z.number().optional(),
});

/** One table or view. */
export const openApiDefinitionSchema = z.looseObject({
  type: z.string().optional(),
  required: z.array(z.string()).optional(),
  properties: z.record(z.string(), openApiPropertySchema).default({}),
});

/**
 * `swagger` is required on purpose: it is the one field that says "this really is a
 * PostgREST/Swagger document". Without it, pointing `config.json` at any server that
 * happens to answer 200 with JSON produces an empty schema tree and no explanation --
 * which is what happened before this batch.
 *
 * `definitions` is optional on purpose, and this is not theoretical: the captured
 * `openapi-postgrest7-anonymous.json` fixture has **no `definitions` key at all**,
 * because an anonymous role that can see no tables gets a document with only `paths`.
 * "Valid document, zero tables" is a real state that deserves a real message.
 */
export const openApiDocumentSchema = z.looseObject({
  swagger: z.string(),
  info: z
    .looseObject({
      title: z.string().optional(),
      version: z.string().optional(),
      description: z.string().optional(),
    })
    .optional(),
  host: z.string().optional(),
  basePath: z.string().optional(),
  definitions: z.record(z.string(), openApiDefinitionSchema).default({}),
});

export type OpenApiProperty = z.infer<typeof openApiPropertySchema>;
export type OpenApiDefinition = z.infer<typeof openApiDefinitionSchema>;
export type OpenApiDocument = z.infer<typeof openApiDocumentSchema>;
export type OpenApiDefinitions = OpenApiDocument["definitions"];

// ---------------------------------------------------------------------------------
// GET /rpc/foreign_keys -- see scripts/CREATE FUNCTION.sql
// ---------------------------------------------------------------------------------

export const foreignKeySchema = z.object({
  constraint_name: z.string(),
  table_name: z.string(),
  column_name: z.string(),
  foreign_table: z.string(),
  foreign_column: z.string(),
});

export const foreignKeysResponseSchema = z.array(foreignKeySchema);

export type ForeignKey = z.infer<typeof foreignKeySchema>;

// ---------------------------------------------------------------------------------
// GET /rpc/primary_keys -- see scripts/CREATE FUNCTION.sql
// ---------------------------------------------------------------------------------

export const primaryKeyEntrySchema = z.object({
  table: z.string(),
  primary_keys: z.array(z.string()),
});

export const primaryKeysResponseSchema = z.array(primaryKeyEntrySchema);

export type PrimaryKeyEntry = z.infer<typeof primaryKeyEntrySchema>;

// ---------------------------------------------------------------------------------
// POST /rpc/login -- see scripts/Authentication.sql
// ---------------------------------------------------------------------------------

/**
 * `tokenExpiry` is REQUIRED, and that is the fix for the first of this batch's three
 * bugs. `Auth.js` read `data.tokenExpiry` off a function that never returned it, got
 * `undefined`, and fell through to `expiry >= 0 ? expiry : Date.now() + 60 * 60 * 1000`
 * -- silently minting a one-hour client-side session for a server that had said nothing
 * of the kind. Requiring the field turns that into a reported failure.
 *
 * It is a millisecond epoch, because `Auth.isAuthenticated()` compares it against
 * `Date.now()`. Whether the value is in the future is a separate question from whether
 * it is well formed, so the "already expired" case is decided in `Auth`, not here.
 */
const loginPayloadSchema = z.object({
  token: z.string().min(1),
  tokenExpiry: z.number(),
});

/**
 * PostgREST changed this shape across versions. A function returning a composite type
 * answers with a bare object on PostgREST 9+, and with a one-element array on the 5-8
 * series that PostGUI was written against -- which is why `Auth.js` read `data[0]`.
 * Against the PostgREST 16.3 server in `.claude/backend/`, `data[0]` is `undefined`.
 * Accept both rather than pick a side.
 *
 * Batch 4a proved both branches against that live 16.3 server rather than a fixture, by
 * swapping the database's `login()` between `RETURNS basic_auth.jwt_token` (bare object)
 * and `RETURNS SETOF basic_auth.jwt_token` (one-element array) and calling
 * `client.login()` against each. Both parse.
 */
function isUnknownArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

export const loginResponseSchema = z.preprocess(
  (value) => (isUnknownArray(value) && value.length === 1 ? value[0] : value),
  loginPayloadSchema,
);

export type LoginSession = z.infer<typeof loginPayloadSchema>;

// ---------------------------------------------------------------------------------
// GET /<table> -- table rows
// ---------------------------------------------------------------------------------

/**
 * A row is an object of JSON values; the columns depend on the table, so this cannot be
 * narrower without generating a schema per table at runtime. It still buys the thing
 * that matters: `rows[0].foo` is `JsonValue | undefined`, not `any`, so nothing
 * downstream can quietly become `any` again.
 */
export const tableRowSchema = z.record(z.string(), jsonValueSchema);
export const tableRowsResponseSchema = z.array(tableRowSchema);

export type TableRow = z.infer<typeof tableRowSchema>;

// ---------------------------------------------------------------------------------
// PostgREST's own error body
// ---------------------------------------------------------------------------------

/** Every 4xx/5xx PostgREST emits looks like this. Nothing in it is guaranteed. */
export const postgrestErrorSchema = z.looseObject({
  code: z.string().nullish(),
  message: z.string().nullish(),
  details: z.unknown().nullish(),
  hint: z.string().nullish(),
});

export type PostgrestError = z.infer<typeof postgrestErrorSchema>;
