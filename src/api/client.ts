/**
 * The single typed door onto PostgREST.
 *
 * Before this batch there were six modules importing `axios` directly (`Auth`,
 * `DbSchema`, `RightPane`, `DataTable`, `Downloads`, `NewRow`), every call returning
 * `AxiosResponse<any>`, and cancellation handled by `axios-cancel` -- a plugin that
 * mutates the global axios instance and was installed in exactly one place
 * (`RightPane.js` module scope), which `DbSchema.componentWillUnmount` then silently
 * depended on. Rendering `DbSchema` without importing `RightPane` first threw.
 *
 * Everything here uses `fetch` + `AbortController` instead, so cancellation is a
 * per-request object rather than a global registry, there is no load-order coupling
 * left to depend on, and `axios`/`axios-cancel` are gone from `package.json`.
 *
 * Every response is parsed with Zod (`schemas.ts`) before it is returned, and every
 * failure is an `ApiError` carrying an `ApiFailure` (`errors.ts`). Nothing in this file
 * hands out `any`.
 */
import { ApiError, failureOf, type PostgrestErrorBody } from "./errors";
import {
  foreignKeysResponseSchema,
  loginResponseSchema,
  openApiDocumentSchema,
  type ForeignKey,
  type LoginSession,
  type OpenApiDocument,
  type PrimaryKeyEntry,
  type TableRow,
  postgrestErrorSchema,
  primaryKeysResponseSchema,
  tableRowsResponseSchema,
} from "./schemas";
import type { z } from "zod";

export interface AuthOptions {
  /** A JWT from `/rpc/login`. Omitted or null means "call as the anonymous role". */
  token?: string | null;
  signal?: AbortSignal;
}

interface RawRequest extends AuthOptions {
  url: string;
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  headers?: Record<string, string>;
}

interface RawResponse {
  status: number;
  contentRange: string | null;
  text: string;
}

function authHeaders({ token }: AuthOptions): Record<string, string> {
  return token === undefined || token === null || token === ""
    ? {}
    : { Authorization: `Bearer ${token}` };
}

/** PostgREST answers 4xx with a JSON body; anything else we keep as plain text. */
function readErrorBody(text: string): PostgrestErrorBody | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  const result = postgrestErrorSchema.safeParse(parsed);
  if (!result.success) {
    return null;
  }
  const { code, message, details, hint } = result.data;
  return {
    code: code ?? null,
    message: message ?? null,
    details: typeof details === "string" ? details : null,
    hint: hint ?? null,
  };
}

/**
 * One HTTP round trip. Throws `ApiError` for everything that is not a 2xx, and maps the
 * status onto the failure taxonomy -- 404 becomes `missing`, 401/403 become
 * `unauthorized`, a thrown `fetch` becomes `unreachable`.
 */
async function raw(request: RawRequest): Promise<RawResponse> {
  const { url, method = "GET", body, headers = {}, signal } = request;

  const init: RequestInit = {
    method,
    headers: {
      Accept: "application/json",
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...authHeaders(request),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    ...(signal === undefined ? {} : { signal }),
  };

  let response: Response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    if (signal?.aborted === true) {
      throw new ApiError({ kind: "aborted", url });
    }
    throw new ApiError({
      kind: "unreachable",
      url,
      detail: error instanceof Error ? error.message : String(error),
    });
  }

  const text = await response.text();

  if (!response.ok) {
    const parsedBody = readErrorBody(text);
    if (response.status === 404) {
      throw new ApiError({
        kind: "missing",
        url,
        status: 404,
        body: parsedBody,
      });
    }
    if (response.status === 401 || response.status === 403) {
      throw new ApiError({
        kind: "unauthorized",
        url,
        status: response.status,
        body: parsedBody,
      });
    }
    throw new ApiError({
      kind: "http",
      url,
      status: response.status,
      body: parsedBody,
      contentRange: response.headers.get("content-range"),
    });
  }

  return {
    status: response.status,
    contentRange: response.headers.get("content-range"),
    text,
  };
}

/**
 * The boundary itself: text in, named type out. Anything that does not satisfy the
 * schema becomes a `malformed` failure naming the offending fields, instead of an
 * `undefined` that turns into a `TypeError` three components away.
 */
function parseOrThrow<T>(schema: z.ZodType<T>, text: string, url: string): T {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    throw new ApiError({
      kind: "malformed",
      url,
      detail: `response was not JSON (${error instanceof Error ? error.message : "unknown"})`,
    });
  }

  const result = schema.safeParse(json);
  if (!result.success) {
    throw new ApiError({
      kind: "malformed",
      url,
      detail: result.error.issues
        .slice(0, 3)
        .map((issue) => {
          const path = issue.path.map((part) => String(part)).join(".");
          return path === "" ? issue.message : `${path}: ${issue.message}`;
        })
        .join("; "),
    });
  }
  return result.data;
}

async function getValidated<T>(
  schema: z.ZodType<T>,
  url: string,
  options: AuthOptions
): Promise<T> {
  const response = await raw({ url, ...options });
  return parseOrThrow(schema, response.text, url);
}

/** Trailing slashes differ between deployments; PostgREST does not care, URLs do. */
function join(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, "")}${path}`;
}

// ---------------------------------------------------------------------------------
// Endpoints
// ---------------------------------------------------------------------------------

/** `GET /` -- the OpenAPI document the schema tree is built from. */
export function fetchOpenApiDocument(
  baseUrl: string,
  options: AuthOptions = {}
): Promise<OpenApiDocument> {
  return getValidated(openApiDocumentSchema, join(baseUrl, "/"), options);
}

/** `GET /rpc/foreign_keys` -- drives the FK chips in the left pane. */
export function fetchForeignKeys(
  baseUrl: string,
  options: AuthOptions = {}
): Promise<ForeignKey[]> {
  return getValidated(
    foreignKeysResponseSchema,
    join(baseUrl, "/rpc/foreign_keys"),
    options
  );
}

/** `GET /rpc/primary_keys` -- gates row editing. `[]` is a valid answer, not an error. */
export function fetchPrimaryKeys(
  baseUrl: string,
  options: AuthOptions = {}
): Promise<PrimaryKeyEntry[]> {
  return getValidated(
    primaryKeysResponseSchema,
    join(baseUrl, "/rpc/primary_keys"),
    options
  );
}

/** `POST /rpc/login` -- returns a validated `{ token, tokenExpiry? }`, or throws. */
export async function login(
  baseUrl: string,
  credentials: { email: string; password: string },
  options: AuthOptions = {}
): Promise<LoginSession> {
  const url = join(baseUrl, "/rpc/login");
  const response = await raw({
    url,
    method: "POST",
    body: { email: credentials.email, pass: credentials.password },
    ...options,
  });
  return parseOrThrow(loginResponseSchema, response.text, url);
}

export interface RowsResult {
  rows: TableRow[];
  /** Verbatim `Content-Range`, e.g. `0-9/200`. Callers do their own arithmetic. */
  contentRange: string | null;
}

export interface FetchRowsOptions extends AuthOptions {
  /** `count=exact` is accurate and slow; `count=estimated` is the default. */
  exactCount?: boolean;
  /** A raw `Range` header value, e.g. `"0-999"`, for batched downloads. */
  range?: string | null;
}

/** `GET <url>` -- table rows, for a URL the query builder or downloads pane composed. */
export async function fetchRows(
  url: string,
  options: FetchRowsOptions = {}
): Promise<RowsResult> {
  const { exactCount = false, range = null, ...auth } = options;
  const headers: Record<string, string> = {
    Prefer: exactCount ? "count=exact" : "count=estimated",
  };
  if (range !== null) {
    headers["Range"] = range;
  }
  const response = await raw({ url, headers, ...auth });
  return {
    rows: parseOrThrow(tableRowsResponseSchema, response.text, url),
    contentRange: response.contentRange,
  };
}

/** `POST <url>` with `Prefer: return=representation` -- inserts and returns the row. */
export async function insertRows(
  url: string,
  row: Record<string, JsonInput>,
  options: AuthOptions = {}
): Promise<TableRow[]> {
  const response = await raw({
    url,
    method: "POST",
    body: row,
    headers: { Prefer: "return=representation" },
    ...options,
  });
  return parseOrThrow(tableRowsResponseSchema, response.text, url);
}

/**
 * What a write meant for one row asks of the server, beside the row it wrote.
 *
 * `max-affected=1` makes PostgREST refuse a PATCH or a DELETE whose filter matches more than
 * one row, and roll it back: HTTP 400, `PGRST124`. A filter on a whole primary key cannot
 * match two, so this never fires unless the filter that arrived is not the one that was
 * sent, or the key is not the table's. It is what stands between a mistake of that kind and
 * the rows. PostgREST only honours it beside `handling=strict`.
 *
 * Measured against real servers, because the pair must not break one that lacks it:
 *
 * | PostgREST            | a filter matching two rows                           |
 * |----------------------|------------------------------------------------------|
 * | 9.0, 10.2, 11.2      | preference ignored; both rows written, as before     |
 * | 12.0 (and 12.1)      | **every** write refused: `PGRST122`, see below       |
 * | 12.2, 16.3           | refused with `PGRST124`, nothing written             |
 *
 * It limits how many rows, not which. An answer of one row still has to be the right one,
 * and an answer of none is not an error to PostgREST at all; the caller checks both.
 */
const ONE_ROW_AT_MOST = "handling=strict, max-affected=1";

/**
 * True when the server refused the preference itself, having done nothing.
 *
 * `handling=strict` arrived in PostgREST 12.0 and `max-affected` in 12.2. A server between
 * the two knows that it must refuse a preference it does not recognise, and does not
 * recognise this one: `PGRST122`, "Invalid preferences given with handling=strict", for a
 * write of any size. It refuses before it opens a transaction, so sending the write again
 * without the preference cannot write anything twice.
 */
function refusedThePreference(error: unknown): boolean {
  const failure = failureOf(error);
  return (
    failure?.kind === "http" &&
    failure.status === 400 &&
    failure.body?.code === "PGRST122"
  );
}

async function writeOneRow(
  request: Omit<RawRequest, "headers"> & { method: "PATCH" | "DELETE" }
): Promise<TableRow[]> {
  let response: RawResponse;
  try {
    response = await raw({
      ...request,
      headers: { Prefer: `return=representation, ${ONE_ROW_AT_MOST}` },
    });
  } catch (error) {
    if (!refusedThePreference(error)) {
      throw error;
    }
    response = await raw({
      ...request,
      headers: { Prefer: "return=representation" },
    });
  }
  return parseOrThrow(tableRowsResponseSchema, response.text, request.url);
}

/**
 * `PATCH <url>` -- updates the one row the URL's filter selects, and answers with the rows
 * the database says it changed.
 *
 * That is one row when it worked. It is none when the filter matched nothing, or when a
 * policy or a trigger left the row as it was: PostgREST answers 200 either way. The caller
 * has to look.
 */
export function patchRow(
  url: string,
  patch: Record<string, JsonInput>,
  options: AuthOptions = {}
): Promise<TableRow[]> {
  return writeOneRow({ url, method: "PATCH", body: patch, ...options });
}

/** `DELETE <url>` -- deletes the one row the URL's filter selects. See `patchRow`. */
export function deleteRow(
  url: string,
  options: AuthOptions = {}
): Promise<TableRow[]> {
  return writeOneRow({ url, method: "DELETE", ...options });
}

/** What a caller is allowed to put *into* a row. Mirrors `JsonValue`, minus the cycle. */
export type JsonInput = string | number | boolean | null | undefined;
