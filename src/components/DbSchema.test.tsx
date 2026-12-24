/**
 * `DbSchema`, rendered on its own.
 *
 * Two things are being pinned here.
 *
 * **That it renders at all.** Before batch 3, `DbSchema.componentWillUnmount` called
 * `axios.cancelAll()`, a method that only exists once `axios-cancel` has been installed
 * onto the global axios instance -- which happened in exactly one place,
 * `RightPane.js`'s module scope. Rendering `DbSchema` without importing `RightPane`
 * first threw, and `src/setupTests.ts` carried an `axiosCancel(axios)` call specifically
 * to paper over it. This file imports no other component, and that line is gone.
 *
 * **That the four states are four messages.** This is the same distinction the live
 * backend screenshots in report/batches/03-boundary.md show, asserted here so it cannot
 * silently regress.
 *
 * Batch 4 added the `QueryClientProvider` wrapper. `DbSchema` reads the database with
 * `useQuery` now rather than through the imperative `queryClient.query`, so it needs the
 * context -- which is also the proof that the hooks really are being used: rendering it
 * bare fails with "No QueryClient set".
 */
import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import React, { StrictMode, useState } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { queryClient } from "../api/queries";
import { OPENAPI, routeRequest } from "../testUtils/postgrest";
import DbSchema from "./DbSchema";

const noop = (): void => undefined;

const props = {
  dbIndex: 0,
  table: "",
  searchTerm: "",
  // A token is required before DbSchema asks for primary keys at all.
  token: "test.jwt.token",
  changeTable: noop,
  changeColumns: noop,
  changeVisibleColumns: noop,
  changeSearchTerm: noop,
  changeDbSchemaDefinitions: noop,
  changeDbPkInfo: noop,
};

/** `DbSchema` calls `useQuery`, so it has to be under the provider `App.tsx` mounts. */
function renderDbSchema(): void {
  render(
    <QueryClientProvider client={queryClient}>
      <DbSchema {...props} />
    </QueryClientProvider>
  );
}

type FetchFn = typeof globalThis.fetch;
const original: FetchFn = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = original;
  queryClient.clear();
});

/** Serve the normal fake PostgREST, except for `/rpc/primary_keys`. */
function primaryKeysRespondsWith(body: string, status = 200): void {
  globalThis.fetch = (input) => {
    const url = typeof input === "string" ? input : new Request(input).url;
    if (url.includes("/rpc/primary_keys")) {
      return Promise.resolve(new Response(body, { status }));
    }
    return Promise.resolve(routeRequest(url));
  };
}

describe("DbSchema on its own", () => {
  it("mounts and lists the database's tables", async () => {
    renderDbSchema();
    await waitFor(() => {
      expect(screen.getByText("Tables and Columns")).toBeDefined();
    });
    for (const table of Object.keys(OPENAPI.definitions)) {
      expect(screen.getAllByText(table).length).toBeGreaterThan(0);
    }
  });
});

/**
 * The results are derived from the term *and* the schema. While this was a class they were
 * recomputed only when the term changed, so a table that became visible by logging in
 * during a search stayed hidden until the user typed something.
 */
describe("a search that is open when the schema changes", () => {
  it("finds a table that only the new token can see", async () => {
    const seen = (token: Nullable<string>): React.ReactElement => (
      <QueryClientProvider client={queryClient}>
        <DbSchema {...props} token={token} searchTerm="log" />
      </QueryClientProvider>
    );
    globalThis.fetch = (input, init) => {
      const url = typeof input === "string" ? input : new Request(input).url;
      const { actor } = OPENAPI.definitions;
      const loggedIn = new Headers(init?.headers).has("Authorization");
      return Promise.resolve(
        new URL(url).pathname === "/"
          ? new Response(
              JSON.stringify({
                ...OPENAPI,
                definitions: loggedIn ? { actor, audit_log: actor } : { actor },
              })
            )
          : routeRequest(url)
      );
    };

    const { rerender } = render(seen(null));
    await screen.findByText("Tables and Columns");
    rerender(seen("test.jwt.token"));

    await waitFor(() => {
      const found = document.getElementById("schema-table-audit_log");
      expect(found?.style.display).toBe("");
    });
    expect(document.getElementById("schema-table-actor")?.style.display).toBe(
      "none"
    );
  });
});

describe("the four states that used to share one message", () => {
  it("says the server is unreachable when nothing answers", async () => {
    globalThis.fetch = () => Promise.reject(new TypeError("fetch failed"));
    renderDbSchema();
    await waitFor(() => {
      expect(screen.getByText(/Cannot reach the database at/)).toBeDefined();
    });
  });

  it("says the function is missing only on a 404", async () => {
    primaryKeysRespondsWith(
      JSON.stringify({ code: "42883", message: "no such function" }),
      404
    );
    renderDbSchema();
    await waitFor(() => {
      expect(
        screen.getByText(/has no primary_keys\(\) function/)
      ).toBeDefined();
    });
  });

  it("says the answer was empty when the function returns []", async () => {
    primaryKeysRespondsWith("[]");
    renderDbSchema();
    await waitFor(() => {
      expect(
        screen.getByText(
          /reports no primary keys, so row editing stays disabled/
        )
      ).toBeDefined();
    });
  });

  it("says the shape was wrong when the shape is wrong", async () => {
    primaryKeysRespondsWith(JSON.stringify([{ table: "actor" }]));
    renderDbSchema();
    await waitFor(() => {
      expect(
        screen.getByText(/in a shape PostGUI does not understand/)
      ).toBeDefined();
    });
  });

  it("says nothing at all when the function answers correctly", async () => {
    renderDbSchema();
    await waitFor(() => {
      expect(screen.getByText("Tables and Columns")).toBeDefined();
    });
    expect(screen.queryByText(/primary keys/i)).toBeNull();
  });
});

/**
 * The bug this batch's `DbSchema` conversion introduced and then fixed, pinned.
 *
 * `componentWillReceiveProps` fired only when the parent re-rendered.
 * `componentDidUpdate` also fires after the component's own `setState`, and
 * `handleTableClick` sets `state.table` before telling the parent through
 * `changeTable` -- so there is one render where the new state sits next to the old
 * prop. Reacting to that pair made the two values chase each other forever:
 * `changeTable("actor")`, `changeTable("")`, `changeTable("actor")`, and so on.
 *
 * Every turn of that loop went through a `setState` callback rather than a render, so
 * React's "Maximum update depth exceeded" guard never tripped. Nothing failed; the
 * process simply pinned a CPU and `src/App.test.tsx` stopped finishing.
 *
 * The parent below is the smallest thing that reproduces it: it mirrors `changeTable`
 * back into the `table` prop, exactly as `App` does, and counts the calls. `StrictMode`
 * is on because the application mounts under it since batch 4.
 */
describe("selecting the first table settles", () => {
  it("does not bounce table between the component and its parent", async () => {
    const calls: Array<string> = [];

    function Parent(): React.ReactElement {
      const [table, setTable] = useState("");
      return (
        <DbSchema
          {...props}
          table={table}
          changeTable={(next: string) => {
            calls.push(next);
            setTable(next);
          }}
        />
      );
    }

    render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <Parent />
        </QueryClientProvider>
      </StrictMode>
    );

    await waitFor(() => {
      expect(calls.length).toBeGreaterThan(0);
    });
    // Let anything still in flight run to completion before counting.
    await new Promise((resolve) => setTimeout(resolve, 50));

    // The loop produced hundreds within milliseconds. A correct run selects the first
    // table; StrictMode's mount/unmount/mount can legitimately do it twice.
    expect(calls.length).toBeLessThanOrEqual(4);
    expect(calls[calls.length - 1]).not.toBe("");
  });
});
