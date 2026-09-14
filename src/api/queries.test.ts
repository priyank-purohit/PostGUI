/**
 * Cancellation, which is the half of the axios removal that is easy to break silently.
 *
 * `axios-cancel` worked by mutating the global axios instance, and it was installed in
 * exactly one place -- `RightPane.js` module scope. `DbSchema.componentWillUnmount` then
 * called `axios.cancelAll()` and worked only because something else had imported
 * RightPane first. These tests pin the replacement: an `AbortSignal` per request, routed
 * through TanStack Query's `cancelQueries`, with no module-load ordering involved.
 */
import { afterEach, describe, expect, it } from "vitest";

import {
  cancelDatabaseQueries,
  cancelRowQueries,
  isCancellation,
  queryClient,
  queryOpenApiDocument,
  queryRows,
} from "./queries";

type FetchFn = typeof globalThis.fetch;

const original: FetchFn = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = original;
  queryClient.clear();
});

/**
 * A `fetch` that never resolves until its signal aborts -- i.e. a slow server. The
 * returned array records the signal it was handed, so a test can assert on it directly.
 */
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

describe("cancellation", () => {
  it("aborts an in-flight row request and reports it as a cancellation", async () => {
    const signals = hangingFetch();
    const pending = queryRows("http://localhost:3001/actor?limit=250000");

    // Give the query function a tick to start and receive its signal.
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(signals).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(false);

    await cancelRowQueries();

    expect(signals[0]?.aborted).toBe(true);
    await expect(pending).rejects.toSatisfy(isCancellation);
  });

  it("aborts every request for one database, without any global plugin", async () => {
    const signals = hangingFetch();
    const pending = queryOpenApiDocument("http://localhost:3001", null);

    await new Promise((resolve) => setTimeout(resolve, 10));
    await cancelDatabaseQueries("http://localhost:3001");

    expect(signals[0]?.aborted).toBe(true);
    await expect(pending).rejects.toSatisfy(isCancellation);
  });

  it("deduplicates concurrent requests for the same document", async () => {
    let calls = 0;
    globalThis.fetch = () => {
      calls += 1;
      return Promise.resolve(
        new Response(JSON.stringify({ swagger: "2.0", definitions: {} })),
      );
    };

    const [first, second] = await Promise.all([
      queryOpenApiDocument("http://localhost:3001", null),
      queryOpenApiDocument("http://localhost:3001", null),
    ]);

    // DbSchema and RightPane both want this document; one round trip serves both.
    expect(calls).toBe(1);
    expect(first).toEqual(second);
  });

  it("keys the cache by token, so logging in refetches", async () => {
    let calls = 0;
    globalThis.fetch = () => {
      calls += 1;
      return Promise.resolve(
        new Response(JSON.stringify({ swagger: "2.0", definitions: {} })),
      );
    };

    await queryOpenApiDocument("http://localhost:3001", null);
    await queryOpenApiDocument("http://localhost:3001", "a.jwt.token");
    expect(calls).toBe(2);
  });
});
