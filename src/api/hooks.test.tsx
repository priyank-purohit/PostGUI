/**
 * The hooks batch 3 could not write.
 *
 * `@tanstack/react-query@5`'s hooks call `React.useSyncExternalStore`, which React 16.13
 * does not have, so batch 3 shipped the imperative `queryClient.query` surface and a note
 * saying no `useQuery` could be added before batch 4 landed React 18. These tests are the
 * other half of that note: they exercise the hooks directly, without a component.
 *
 * What is actually being pinned is `Read<T>` -- the four-state answer that keeps
 * "nobody asked" distinct from "asked and got nothing" and from "asked and it failed".
 * TanStack Query has no word for the first one: a disabled query reports `pending`
 * forever, which would leave `DbSchema` waiting for an answer that is never coming, and
 * would make the difference between a switched-off endpoint and a hung server invisible
 * -- the same class of confusion batch 3 exists to have removed.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import React from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  isSettled,
  useForeignKeys,
  useOpenApiDocument,
  usePrimaryKeys,
} from "./hooks";

const BASE_URL = "http://localhost:3001";

let client: QueryClient;

/** A fresh client per test, so one test's cache cannot answer the next one's question. */
function wrapper({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

const originalFetch = globalThis.fetch;

beforeEach(() => {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  client.clear();
});

describe("Read<T>", () => {
  it("is skipped, not pending, when config switches the endpoint off", () => {
    const { result } = renderHook(
      () => useForeignKeys(BASE_URL, null, false),
      { wrapper },
    );

    expect(result.current.status).toBe("skipped");
    // Skipped is settled: nothing is coming, so a caller waiting for all three reads
    // to finish must not wait on this one.
    expect(isSettled(result.current)).toBe(true);
  });

  it("is skipped when the database has no URL in config.json", () => {
    const { result } = renderHook(() => useForeignKeys(null, null, true), {
      wrapper,
    });

    expect(result.current.status).toBe("skipped");
  });

  it("reaches success with the parsed rows", async () => {
    const { result } = renderHook(
      () => usePrimaryKeys(BASE_URL, "test.jwt.token", true),
      { wrapper },
    );

    expect(result.current.status).toBe("pending");
    expect(isSettled(result.current)).toBe(false);

    await waitFor(() => {
      expect(result.current.status).toBe("success");
    });
    if (result.current.status !== "success") {
      throw new Error("unreachable");
    }
    expect(result.current.data.length).toBeGreaterThan(0);
  });

  it("reaches failure, carrying the error, when the server is down", async () => {
    globalThis.fetch = () => Promise.reject(new TypeError("fetch failed"));

    const { result } = renderHook(
      () => usePrimaryKeys(BASE_URL, "test.jwt.token", true),
      { wrapper },
    );

    await waitFor(() => {
      expect(result.current.status).toBe("failure");
    });
    if (result.current.status !== "failure") {
      throw new Error("unreachable");
    }
    expect(result.current.error).toBeInstanceOf(Error);
  });

  it("an empty answer is a success, not a failure", async () => {
    globalThis.fetch = () => Promise.resolve(new Response("[]"));

    const { result } = renderHook(
      () => usePrimaryKeys(BASE_URL, "test.jwt.token", true),
      { wrapper },
    );

    await waitFor(() => {
      expect(isSettled(result.current)).toBe(true);
    });
    expect(result.current.status).toBe("success");
  });
});

/**
 * The three properties that used to be asserted against the imperative wrappers in
 * `queries.test.ts`. They moved here with the functions: `queryOpenApiDocument` and
 * `cancelDatabaseQueries` are gone, and these are the call sites that make the requests
 * now.
 */
describe("what the cache does for the components", () => {
  /** A `fetch` that hangs until its signal aborts -- i.e. a slow server. */
  function hangingFetch(): Array<AbortSignal | undefined> {
    const signals: Array<AbortSignal | undefined> = [];
    globalThis.fetch = (_input, init) => {
      const signal = init?.signal ?? undefined;
      signals.push(signal);
      return new Promise((_resolve, reject) => {
        signal?.addEventListener("abort", () => {
          reject(new DOMException("The operation was aborted.", "AbortError"));
        });
      });
    };
    return signals;
  }

  it("deduplicates concurrent requests for the same document", async () => {
    let calls = 0;
    globalThis.fetch = () => {
      calls += 1;
      return Promise.resolve(
        new Response(JSON.stringify({ swagger: "2.0", definitions: {} })),
      );
    };

    // DbSchema and RightPane both want this document; one round trip serves both.
    const { result } = renderHook(
      () => [
        useOpenApiDocument(BASE_URL, null),
        useOpenApiDocument(BASE_URL, null),
      ],
      { wrapper },
    );

    await waitFor(() => {
      expect(result.current[0]?.status).toBe("success");
    });
    expect(calls).toBe(1);
    expect(result.current[1]?.status).toBe("success");
  });

  it("keys the cache by token, so logging in refetches", async () => {
    // Widened deliberately: `{ jwt: null }` would infer `jwt: null`, and the rerender
    // below passes a string.
    const initialJwt: { jwt: Nullable<string> } = { jwt: null };
    let calls = 0;
    globalThis.fetch = () => {
      calls += 1;
      return Promise.resolve(
        new Response(JSON.stringify({ swagger: "2.0", definitions: {} })),
      );
    };

    const { result, rerender } = renderHook(
      ({ jwt }: { jwt: Nullable<string> }) => useOpenApiDocument(BASE_URL, jwt),
      { wrapper, initialProps: initialJwt },
    );
    await waitFor(() => {
      expect(result.current.status).toBe("success");
    });

    rerender({ jwt: "a.jwt.token" });
    await waitFor(() => {
      expect(calls).toBe(2);
    });
  });

  /**
   * The claim that let `DbSchema.componentWillUnmount` stop calling
   * `cancelDatabaseQueries(url)` by hand. Asserted rather than assumed: TanStack aborts
   * the signal when the last observer of a fetching query goes away.
   */
  it("aborts the in-flight request when the last observer unmounts", async () => {
    const signals = hangingFetch();

    const { unmount } = renderHook(
      () => useOpenApiDocument(BASE_URL, null),
      { wrapper },
    );

    await waitFor(() => {
      expect(signals).toHaveLength(1);
    });
    expect(signals[0]?.aborted).toBe(false);

    unmount();

    await waitFor(() => {
      expect(signals[0]?.aborted).toBe(true);
    });
  });
});
