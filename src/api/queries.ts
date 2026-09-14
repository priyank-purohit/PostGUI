/**
 * TanStack Query on top of `client.ts`.
 *
 * ADR 0001 picks TanStack Query for server state. It arrives in this batch at the
 * imperative surface -- `queryClient.query` / `cancelQueries` -- rather than as
 * `useQuery`, because every component in `src/components` is still a React 16 class and
 * hooks cannot be called from one. What that already buys:
 *
 * - **Deduplication.** `DbSchema` and `RightPane` both need the OpenAPI document; the
 *   second caller now joins the first request instead of issuing its own.
 * - **Cancellation without a global.** `cancelQueries({ queryKey })` aborts the
 *   `AbortSignal` TanStack Query passes into the query function, which is what replaced
 *   `axios-cancel`'s mutate-the-global-instance trick.
 * - **A cache that survives a database switch**, so flipping back to a database that has
 *   already been read redraws the tree without a round trip.
 *
 * `QueryClientProvider` is mounted in `components/App.tsx` even though nothing consumes
 * the context yet, so that batch 4 can turn these calls into `useQuery` by deleting code
 * rather than adding wiring.
 *
 * **React 16 caveat, recorded honestly:** `@tanstack/react-query@5` declares
 * `peerDependencies: { react: "^18 || ^19" }` and its hooks call
 * `React.useSyncExternalStore`, which React 16.13 does not have. The imperative client
 * and `QueryClientProvider` (`createContext` + `useEffect`) do not, which is why this is
 * safe today and why no `useQuery` may be added before batch 4 lands React 18.
 */
import { CancelledError, QueryClient } from "@tanstack/react-query";

import { isAborted } from "./errors";

import {
  fetchForeignKeys,
  fetchOpenApiDocument,
  fetchPrimaryKeys,
  fetchRows,
  type FetchRowsOptions,
  type RowsResult,
} from "./client";
import type {
  ForeignKey,
  OpenApiDocument,
  PrimaryKeyEntry,
} from "./schemas";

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
  rows: (url: string) => ["postgrest", "rows", url] as const,
};

export function queryOpenApiDocument(
  baseUrl: string,
  jwt: string | null | undefined,
): Promise<OpenApiDocument> {
  return queryClient.query({
    queryKey: postgrestKeys.openApi(baseUrl, jwt),
    queryFn: ({ signal }) => fetchOpenApiDocument(baseUrl, { token: jwt, signal }),
  });
}

export function queryForeignKeys(
  baseUrl: string,
  jwt: string | null | undefined,
): Promise<ForeignKey[]> {
  return queryClient.query({
    queryKey: postgrestKeys.foreignKeys(baseUrl, jwt),
    queryFn: ({ signal }) => fetchForeignKeys(baseUrl, { token: jwt, signal }),
  });
}

export function queryPrimaryKeys(
  baseUrl: string,
  jwt: string | null | undefined,
): Promise<PrimaryKeyEntry[]> {
  return queryClient.query({
    queryKey: postgrestKeys.primaryKeys(baseUrl, jwt),
    queryFn: ({ signal }) => fetchPrimaryKeys(baseUrl, { token: jwt, signal }),
  });
}

/**
 * Rows are `staleTime: 0`: pressing Submit twice must ask the server twice, because the
 * point of the query builder is to see what is in the database *now*. The cache entry
 * still exists, which is what makes `cancelRowQuery` able to abort an in-flight request.
 */
export function queryRows(
  url: string,
  options: Omit<FetchRowsOptions, "signal"> = {},
): Promise<RowsResult> {
  return queryClient.query({
    queryKey: postgrestKeys.rows(url),
    queryFn: ({ signal }) => fetchRows(url, { ...options, signal }),
    staleTime: 0,
  });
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

/** Aborts every in-flight request for one database. Replaces `axios.cancelAll()`. */
export function cancelDatabaseQueries(baseUrl: string): Promise<void> {
  return queryClient.cancelQueries({ queryKey: postgrestKeys.database(baseUrl) });
}
