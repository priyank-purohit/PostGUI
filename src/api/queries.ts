/**
 * The `QueryClient`, the cache keys, and what is left of the imperative surface.
 *
 * ADR 0001 picks TanStack Query for server state. Batch 3 could only reach it
 * imperatively (`queryClient.query`), because every component was a React 16 class and
 * v5's hooks call `React.useSyncExternalStore`. Batch 4 landed React 18 and moved the
 * three schema reads to `useQuery` in `src/api/hooks.ts`.
 *
 * Rows are the one read that is not a subscription, and batch 7 settled what to do about
 * it: they are fetched when the user presses Submit, against a URL the query builder has
 * just composed, with `staleTime: 0` so pressing it twice asks the server twice. That is
 * a command, so `RightPane` wraps `queryRows` in a `useMutation`. It wraps *this* rather
 * than calling `fetchRows` directly because the cache entry is what gives the request a
 * signal `cancelQueries` can abort.
 *
 * What the client buys either way:
 *
 * - **Deduplication.** `DbSchema` and `RightPane` both need the OpenAPI document; the
 *   second caller joins the first request instead of issuing its own.
 * - **Cancellation without a global.** The `AbortSignal` TanStack passes into the query
 *   function replaced `axios-cancel`'s mutate-the-global-instance trick.
 * - **A cache that survives a database switch**, so flipping back to a database that has
 *   already been read redraws the tree without a round trip.
 */
import { CancelledError, QueryClient } from "@tanstack/react-query";

import { failureOf, isAborted } from "./errors";

import { fetchRows, type FetchRowsOptions, type RowsResult } from "./client";
import type { TableRow } from "./schemas";

/**
 * `retry: false` is deliberate. The default three retries with backoff would turn
 * "this database has no primary_keys() function" -- a permanent, immediately knowable
 * 404 -- into several seconds of silence before the message appears. Every failure kind
 * in `errors.ts` is either permanent (missing, unauthorized, malformed) or something the
 * user should be told about at once (unreachable).
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      refetchOnWindowFocus: false,
      staleTime: 5 * 60 * 1000,
      gcTime: 30 * 60 * 1000,
    },
  },
});

type TokenKey = string | null;

type RowOptions = Omit<FetchRowsOptions, "signal">;

function token(value: string | null | undefined): TokenKey {
  return value === undefined || value === "" ? null : value;
}

/** One place that spells the cache keys, so `cancelQueries` cannot drift from them. */
export const postgrestKeys = {
  all: ["postgrest"] as const,
  database: (baseUrl: string) => ["postgrest", baseUrl] as const,
  openApi: (baseUrl: string, jwt: string | null | undefined) =>
    ["postgrest", baseUrl, "openapi", token(jwt)] as const,
  foreignKeys: (baseUrl: string, jwt: string | null | undefined) =>
    ["postgrest", baseUrl, "foreign_keys", token(jwt)] as const,
  primaryKeys: (baseUrl: string, jwt: string | null | undefined) =>
    ["postgrest", baseUrl, "primary_keys", token(jwt)] as const,
  /** Everything that can change the answer, not the address alone. See `queryRows`. */
  rows: (url: string, options: RowOptions = {}) =>
    [
      "postgrest",
      "rows",
      url,
      token(options.token),
      options.exactCount === true ? "exact" : "estimated",
      options.range ?? null,
    ] as const,
};

/*
 * `queryOpenApiDocument`, `queryForeignKeys` and `queryPrimaryKeys` used to sit here.
 * They were the imperative stand-ins `DbSchema` called from `componentDidMount` and
 * `componentWillReceiveProps`; `useOpenApiDocument`, `useForeignKeys` and
 * `usePrimaryKeys` in `src/api/hooks.ts` replaced them outright, so they are deleted
 * rather than left as a second way to ask the same question.
 */

/**
 * Rows are `staleTime: 0`: pressing Submit twice must ask the server twice, because the
 * point of the query builder is to see what is in the database *now*. The cache entry
 * still exists, which is what makes `cancelRowQueries` able to abort an in-flight request.
 *
 * It is also what a second, identical request joins while the first is in flight, so
 * everything that makes two requests different is in the key. It was the address alone
 * until two batches of one table, which differ in their `Range` header only, turned out to
 * share an answer: the second was saved under its own name with the first one's rows.
 *
 * A batch is dropped as soon as it has been handed over. Each has an entry of its own, up
 * to 250,000 rows long, and nothing reads it again.
 */
export function queryRows(
  url: string,
  options: RowOptions = {}
): Promise<RowsResult> {
  return queryClient.query({
    queryKey: postgrestKeys.rows(url, options),
    queryFn: ({ signal }) => fetchRows(url, { ...options, signal }),
    staleTime: 0,
    ...(typeof options.range === "string" ? { gcTime: 0 } : {}),
  });
}

/** What follows the slash in `Content-Range` (`0-9/200`), or `null` if it is no number. */
function totalIn(contentRange: string | null): number | null {
  const total = /\/(\d+)$/.exec(contentRange ?? "")?.[1];
  return total === undefined ? null : Number(total);
}

export interface RowBatch {
  rows: TableRow[];
  /** How many rows the query matches, counted. `null` if the server did not say. */
  total: number | null;
}

/**
 * `size` rows of a query, starting at row `start`, for a batch download.
 *
 * It always asks for a whole batch and lets the server stop at the last row. Whoever calls
 * this may know a total, but that can be an estimate or a minute old, and a range cut short
 * to fit it leaves rows out without saying so.
 *
 * A batch that starts after the last row is an answer and not a failure: no rows, and the
 * real total, which PostgREST sends along with its 416.
 *
 * **`Range` only works on a GET.** PostgREST 11 made it RFC 9110-conformant, and `fetchRows`
 * issues a GET; batch 4a verified the whole contract against v16.3. Do not move this onto a
 * POST to carry a longer query.
 */
export async function queryRowBatch(
  url: string,
  batch: { start: number; size: number; token: string | null }
): Promise<RowBatch> {
  const { start, size, token: jwt } = batch;
  try {
    const { rows, contentRange } = await queryRows(url, {
      token: jwt,
      exactCount: true,
      range: `${String(start)}-${String(start + size - 1)}`,
    });
    return { rows, total: totalIn(contentRange) };
  } catch (error) {
    const failure = failureOf(error);
    const total =
      failure?.kind === "http" && failure.status === 416
        ? totalIn(failure.contentRange)
        : null;
    if (total === null || total > start) {
      throw error;
    }
    return { rows: [], total };
  }
}

/**
 * True for both ways a request can end because someone asked it to.
 *
 * There are two, and missing either one produces an unhandled rejection: the client
 * throws `ApiError { kind: "aborted" }` when `fetch` sees an aborted signal, and
 * TanStack Query rejects the *outer* promise with its own `CancelledError` when
 * `cancelQueries` gets there first. Neither is a fault worth reporting.
 */
export function isCancellation(error: unknown): boolean {
  return error instanceof CancelledError || isAborted(error);
}

/** Aborts any in-flight row request. Replaces `axios.cancel("qbAxiosReq")`. */
export function cancelRowQueries(): Promise<void> {
  return queryClient.cancelQueries({ queryKey: ["postgrest", "rows"] });
}

/**
 * Marks every cached row query stale, so the next read of one goes to the server.
 *
 * Batch 4a, Finding 3b: a successful PATCH left the grid redisplaying the pre-write value
 * while PostgreSQL held the new one, because nothing invalidated the rows after a
 * mutation. This is half of that fix. The other half has to be an explicit refetch
 * (`RightPane.refreshRows`), and the reason is worth writing down rather than
 * rediscovering: invalidation repaints a component only through an *observer*, and rows
 * have none -- they are a mutation, which is a command rather than a subscription (see
 * the note at the top of this file). Batch 6 expected batch 7 to move them onto
 * `useQuery` and delete the refetch; batch 7 found it cannot, because pressing Submit
 * twice against an unchanged URL must ask the server twice and a query keyed on that URL
 * would not.
 *
 * It is not redundant *today* even though `queryRows` sets `staleTime: 0`. An entry that
 * is merely stale can still be handed to a caller while a background refetch runs, and
 * anything else holding the same key -- a second pane, a retried download -- would
 * otherwise read the pre-write rows out of the cache.
 */
export function invalidateRowQueries(): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: ["postgrest", "rows"] });
}

/*
 * `cancelDatabaseQueries(baseUrl)` used to sit here, called from
 * `DbSchema.componentWillUnmount`. Batch 4 deleted it: `DbSchema` reads the database
 * with `useQuery` now, and TanStack aborts a fetching query's signal itself when the
 * last observer of that query goes away. `postgrestKeys.database` is kept because it is
 * the prefix the three schema keys are built on.
 */
