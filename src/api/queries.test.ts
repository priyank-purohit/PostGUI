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

import type { FetchRowsOptions } from "./client";
import {
  cancelRowQueries,
  invalidateRowQueries,
  isCancellation,
  queryClient,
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
});

/**
 * One address can be asked four different questions at once: two batches of it, a count
 * and an estimate, and what two different roles may see. The key was the address alone, so
 * the second question joined the first request and was handed its answer.
 */
describe("which requests share an answer", () => {
  const URL_ASKED = "http://localhost:3001/rental?limit=2500000";
  const DIFFERENT: Array<Omit<FetchRowsOptions, "signal">> = [
    { range: "0-9999", exactCount: true, token: null },
    { range: "10000-19999", exactCount: true, token: null },
    { range: "0-9999", exactCount: false, token: null },
    { range: "0-9999", exactCount: true, token: "a.jwt" },
  ];

  it("asks the server once for each range, kind of count and token", async () => {
    const asked: string[] = [];
    globalThis.fetch = (_input, init) => {
      const headers = new Headers(init?.headers);
      const question = ["range", "prefer", "authorization"]
        .map((name) => headers.get(name) ?? "-")
        .join(" ");
      asked.push(question);
      return Promise.resolve(new Response(JSON.stringify([{ question }])));
    };

    const answers = await Promise.all(
      DIFFERENT.map((options) => queryRows(URL_ASKED, options))
    );

    expect(asked).toEqual([
      "0-9999 count=exact -",
      "10000-19999 count=exact -",
      "0-9999 count=estimated -",
      "0-9999 count=exact Bearer a.jwt",
    ]);
    expect(answers.map((answer) => answer.rows[0]?.["question"])).toEqual(
      asked
    );
  });

  it("still lets two identical requests share one", async () => {
    const signals = hangingFetch();
    const both = [
      queryRows(URL_ASKED, { range: "0-9999", exactCount: true }),
      queryRows(URL_ASKED, {
        range: "0-9999",
        exactCount: true,
        token: null,
      }),
    ];
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(signals).toHaveLength(1);

    await cancelRowQueries();
    await Promise.allSettled(both);
  });

  it("cancels and invalidates every one of them", async () => {
    const signals = hangingFetch();
    const pending = DIFFERENT.map((options) => queryRows(URL_ASKED, options));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(signals).toHaveLength(DIFFERENT.length);

    await cancelRowQueries();
    expect(signals.every((signal) => signal?.aborted === true)).toBe(true);
    const ended = await Promise.allSettled(pending);
    expect(
      ended.every(
        (end) => end.status === "rejected" && isCancellation(end.reason)
      )
    ).toBe(true);

    globalThis.fetch = () => Promise.resolve(new Response("[]"));
    await queryRows(URL_ASKED);
    await queryRows(URL_ASKED, { exactCount: true });
    await invalidateRowQueries();
    const settled = queryClient
      .getQueryCache()
      .getAll()
      .filter((query) => query.state.status === "success");
    expect(settled).toHaveLength(2);
    expect(settled.every((query) => query.state.isInvalidated)).toBe(true);
  });

  /**
   * Every batch has a key of its own now, and a batch can be 250,000 rows. Kept for the
   * usual half an hour, a table downloaded batch by batch would all be in memory at once.
   */
  it("does not keep a batch once it has been handed over", async () => {
    globalThis.fetch = () => Promise.resolve(new Response("[]"));
    await queryRows(URL_ASKED, { range: "0-9999", exactCount: true });
    await queryRows(URL_ASKED, { range: "10000-19999", exactCount: true });
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
  });
});

/*
 * Three tests moved to src/api/hooks.test.tsx in batch 4, because the functions they
 * exercised are gone: `cancelDatabaseQueries` (unmounting the last observer of a
 * fetching query aborts it, so DbSchema no longer cancels by hand), request
 * deduplication, and token-keyed caching are all asserted there now, through the hooks
 * that actually make those requests today.
 */
