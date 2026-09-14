/**
 * `useQuery` on top of `client.ts`.
 *
 * Batch 3 wrote `queries.ts` against the imperative surface (`queryClient.query`)
 * because every component in `src/components` was a React 16 class, and TanStack
 * Query v5's hooks call `React.useSyncExternalStore`, which React 16.13 does not have.
 * Batch 4 landed React 18, so the hooks work -- and the imperative code they replace
 * was mostly bookkeeping that the hook does for free:
 *
 * - **Refetching on a key change.** `DbSchema` used to notice `dbIndex` or `token`
 *   changing in `componentWillReceiveProps` and re-issue all three requests by hand.
 *   The token and the base URL are part of the cache key, so changing either refetches.
 * - **Cancellation on unmount.** `cancelDatabaseQueries(url)` in `componentWillUnmount`
 *   is gone. TanStack aborts the signal itself when the last observer of a fetching
 *   query goes away, which is the same `AbortController` the client already honours.
 * - **The `mounted` flag.** `DbSchema` carried one, set in `componentDidMount` and
 *   cleared in `componentWillUnmount`, and checked before every `setState` so a late
 *   response could not write to an unmounted component. The hook owns that now.
 *
 * What these do *not* do is hide the difference between "still loading", "answered
 * nothing" and "failed". That distinction is the whole point of batch 3
 * (`src/api/errors.ts`, `src/api/messages.ts`), so it is spelled out in `Read<T>` below
 * rather than collapsed into `data ?? []`.
 */
import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import {
  fetchForeignKeys,
  fetchOpenApiDocument,
  fetchPrimaryKeys,
} from "./client";
import { postgrestKeys } from "./queries";
import type {
  ForeignKey,
  OpenApiDocument,
  PrimaryKeyEntry,
} from "./schemas";

/**
 * One read of the PostgREST API, as a component sees it.
 *
 * `skipped` is a state TanStack Query has no word for and this application needs one
 * for: `config.json` can switch the foreign-key and primary-key endpoints off entirely,
 * and a database that was never asked has not failed, is not loading, and must not
 * produce a message. It is the same distinction `errors.ts` draws between a failure and
 * a well-formed empty answer.
 */
export type Read<T> =
  | { status: "skipped" }
  | { status: "pending" }
  | { status: "success"; data: T }
  | { status: "failure"; error: unknown };

/** True once a read can no longer change without new input. `skipped` counts. */
export function isSettled(read: Read<unknown>): boolean {
  return read.status !== "pending";
}

/** The data of a settled, successful read; `undefined` in every other state. */
export function dataOf<T>(read: Read<T> | undefined): T | undefined {
  return read !== undefined && read.status === "success" ? read.data : undefined;
}

function toRead<T>(result: UseQueryResult<T>, enabled: boolean): Read<T> {
  if (!enabled) {
    // A disabled query reports `pending` forever, which would be a lie here.
    return { status: "skipped" };
  }
  if (result.isSuccess) {
    return { status: "success", data: result.data };
  }
  if (result.isError) {
    return { status: "failure", error: result.error };
  }
  return { status: "pending" };
}

/**
 * `baseUrl` is `string | null` because `getDbConfig(i, "url")` is: a database entry in
 * `config.json` may have no URL. A null URL disables the query rather than firing a
 * request at `"null/"`.
 */
export function useOpenApiDocument(
  baseUrl: Nullable<string>,
  jwt: Nullable<string>,
): Read<OpenApiDocument> {
  const enabled = baseUrl !== null;
  const result = useQuery({
    queryKey: postgrestKeys.openApi(baseUrl ?? "", jwt),
    queryFn: ({ signal }) =>
      fetchOpenApiDocument(baseUrl ?? "", { token: jwt, signal }),
    enabled,
  });
  return toRead(result, enabled);
}

export function useForeignKeys(
  baseUrl: Nullable<string>,
  jwt: Nullable<string>,
  wanted: boolean,
): Read<Array<ForeignKey>> {
  const enabled = baseUrl !== null && wanted;
  const result = useQuery({
    queryKey: postgrestKeys.foreignKeys(baseUrl ?? "", jwt),
    queryFn: ({ signal }) =>
      fetchForeignKeys(baseUrl ?? "", { token: jwt, signal }),
    enabled,
  });
  return toRead(result, enabled);
}

export function usePrimaryKeys(
  baseUrl: Nullable<string>,
  jwt: Nullable<string>,
  wanted: boolean,
): Read<Array<PrimaryKeyEntry>> {
  const enabled = baseUrl !== null && wanted;
  const result = useQuery({
    queryKey: postgrestKeys.primaryKeys(baseUrl ?? "", jwt),
    queryFn: ({ signal }) =>
      fetchPrimaryKeys(baseUrl ?? "", { token: jwt, signal }),
    enabled,
  });
  return toRead(result, enabled);
}
