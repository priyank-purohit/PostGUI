/**
 * The client's failure taxonomy, which is the actual deliverable of this batch: four
 * distinguishable outcomes where there used to be one sentence.
 *
 * `fetch` is stubbed directly rather than through `vi.mock` or msw, for the same reason
 * `src/testUtils/postgrest.js` swaps an adapter rather than mocking a module -- see
 * CLAUDE.md. A stub that is just a function keeps these tests portable across runners.
 */
import { afterEach, describe, expect, it } from "vitest";

import {
  deleteRows,
  fetchForeignKeys,
  fetchOpenApiDocument,
  fetchPrimaryKeys,
  fetchRows,
  insertRows,
  login,
  patchRows,
} from "./client";
import { failureOf, type ApiFailure } from "./errors";

const BASE = "http://localhost:3001";

type FetchFn = typeof globalThis.fetch;

let restore: (() => void) | null = null;

function stubFetch(impl: FetchFn): void {
  const original = globalThis.fetch;
  globalThis.fetch = impl;
  restore = () => {
    globalThis.fetch = original;
  };
}

/** Answer every request with one canned response. */
function respondWith(
  body: string,
  init: { status?: number; headers?: Record<string, string> } = {}
): Array<Request | string> {
  const seen: Array<Request | string> = [];
  stubFetch((input, requestInit) => {
    seen.push(
      typeof input === "string"
        ? input
        : new Request(
            input instanceof Request ? input : String(input),
            requestInit
          )
    );
    return Promise.resolve(
      new Response(body, {
        status: init.status ?? 200,
        headers: init.headers,
      })
    );
  });
  return seen;
}

/** Run a request that is expected to fail, and hand back its classified failure. */
async function failureFrom(run: () => Promise<unknown>): Promise<ApiFailure> {
  try {
    await run();
  } catch (error) {
    const failure = failureOf(error);
    if (failure === null) {
      throw error;
    }
    return failure;
  }
  throw new Error("expected the request to fail, but it resolved");
}

afterEach(() => {
  restore?.();
  restore = null;
});

describe("transport failures", () => {
  it("classifies a thrown fetch as `unreachable`, not as a missing endpoint", () => {
    stubFetch(() => Promise.reject(new TypeError("fetch failed")));
    return failureFrom(() => fetchPrimaryKeys(BASE)).then((failure) => {
      expect(failure.kind).toBe("unreachable");
      expect(failure.url).toBe("http://localhost:3001/rpc/primary_keys");
    });
  });

  it("classifies 404 as `missing` -- the one case where the old message was true", async () => {
    respondWith(
      JSON.stringify({
        code: "42883",
        message: "Could not find the function public.primary_keys",
      }),
      { status: 404 }
    );
    const failure = await failureFrom(() => fetchPrimaryKeys(BASE));
    expect(failure.kind).toBe("missing");
    if (failure.kind === "missing") {
      expect(failure.body?.code).toBe("42883");
    }
  });

  it("classifies 401/403 as `unauthorized`, keeping the server's own message", async () => {
    respondWith(
      JSON.stringify({
        code: "42501",
        message: "permission denied for function",
      }),
      { status: 403 }
    );
    const failure = await failureFrom(() => fetchPrimaryKeys(BASE));
    expect(failure.kind).toBe("unauthorized");
    if (failure.kind === "unauthorized") {
      expect(failure.status).toBe(403);
      expect(failure.body?.message).toBe("permission denied for function");
    }
  });

  it("classifies any other non-2xx as `http`", async () => {
    respondWith("upstream exploded", { status: 502 });
    const failure = await failureFrom(() => fetchForeignKeys(BASE));
    expect(failure.kind).toBe("http");
    if (failure.kind === "http") {
      expect(failure.status).toBe(502);
      expect(failure.body).toBeNull();
    }
  });

  it("classifies an aborted request as `aborted`, not as an error", async () => {
    const controller = new AbortController();
    stubFetch(() => {
      controller.abort();
      return Promise.reject(
        new DOMException("The operation was aborted.", "AbortError")
      );
    });
    const failure = await failureFrom(() =>
      fetchOpenApiDocument(BASE, { signal: controller.signal })
    );
    expect(failure.kind).toBe("aborted");
  });
});

describe("shape failures", () => {
  it("classifies a 200 with the wrong shape as `malformed`", async () => {
    respondWith(JSON.stringify([{ table: "actor" }]));
    const failure = await failureFrom(() => fetchPrimaryKeys(BASE));
    expect(failure.kind).toBe("malformed");
    if (failure.kind === "malformed") {
      expect(failure.detail).toContain("primary_keys");
    }
  });

  it("classifies a 200 that is not JSON as `malformed`", async () => {
    respondWith("<!doctype html><title>nginx</title>");
    const failure = await failureFrom(() => fetchOpenApiDocument(BASE));
    expect(failure.kind).toBe("malformed");
    if (failure.kind === "malformed") {
      expect(failure.detail).toContain("not JSON");
    }
  });

  it("does NOT treat an empty array as a failure", async () => {
    respondWith("[]");
    await expect(fetchPrimaryKeys(BASE)).resolves.toEqual([]);
  });
});

describe("successful requests", () => {
  it("parses and returns primary keys", async () => {
    respondWith(
      JSON.stringify([{ table: "actor", primary_keys: ["actor_id"] }])
    );
    await expect(fetchPrimaryKeys(BASE)).resolves.toEqual([
      { table: "actor", primary_keys: ["actor_id"] },
    ]);
  });

  it("returns rows together with the verbatim Content-Range header", async () => {
    respondWith(JSON.stringify([{ actor_id: 1 }]), {
      headers: { "content-range": "0-0/200" },
    });
    const result = await fetchRows(`${BASE}/actor?limit=1`);
    expect(result.rows).toEqual([{ actor_id: 1 }]);
    expect(result.contentRange).toBe("0-0/200");
  });

  it("accepts both PostgREST login shapes", async () => {
    respondWith(JSON.stringify({ token: "a.b.c", tokenExpiry: 111 }));
    await expect(
      login(BASE, { email: "a@b.c", password: "x" })
    ).resolves.toEqual({ token: "a.b.c", tokenExpiry: 111 });

    restore?.();
    respondWith(JSON.stringify([{ token: "d.e.f", tokenExpiry: 222 }]));
    await expect(
      login(BASE, { email: "a@b.c", password: "x" })
    ).resolves.toEqual({ token: "d.e.f", tokenExpiry: 222 });
  });

  it("validates the rows returned by insert, patch and delete too", async () => {
    respondWith(JSON.stringify([{ actor_id: 9, first_name: "NEW" }]));
    await expect(
      insertRows(`${BASE}/actor`, { first_name: "NEW" })
    ).resolves.toHaveLength(1);
    await expect(
      patchRows(`${BASE}/actor?actor_id=eq.9`, { first_name: "NEW" })
    ).resolves.toHaveLength(1);
    await expect(
      deleteRows(`${BASE}/actor?actor_id=eq.9`)
    ).resolves.toHaveLength(1);
  });
});

describe("headers", () => {
  it("sends Authorization only when a token is supplied", async () => {
    const headersSeen: Array<Headers> = [];
    stubFetch((_input, init) => {
      headersSeen.push(new Headers(init?.headers));
      return Promise.resolve(new Response("[]"));
    });

    await fetchForeignKeys(BASE);
    await fetchForeignKeys(BASE, { token: "jwt-value" });

    expect(headersSeen[0]?.get("authorization")).toBeNull();
    expect(headersSeen[1]?.get("authorization")).toBe("Bearer jwt-value");
  });

  it("asks for an exact count only when told to", async () => {
    const headersSeen: Array<Headers> = [];
    stubFetch((_input, init) => {
      headersSeen.push(new Headers(init?.headers));
      return Promise.resolve(new Response("[]"));
    });

    await fetchRows(`${BASE}/actor`);
    await fetchRows(`${BASE}/actor`, { exactCount: true, range: "0-99" });

    expect(headersSeen[0]?.get("prefer")).toBe("count=estimated");
    expect(headersSeen[1]?.get("prefer")).toBe("count=exact");
    expect(headersSeen[1]?.get("range")).toBe("0-99");
  });
});
