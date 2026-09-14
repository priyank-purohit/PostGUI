/**
 * `DbSchema`, rendered on its own.
 *
 * Two things are being pinned here.
 *
 * **That it renders at all.** Before batch 3, `DbSchema.componentWillUnmount` called
 * `axios.cancelAll()`, a method that only exists once `axios-cancel` has been installed
 * onto the global axios instance -- which happened in exactly one place,
 * `RightPane.js`'s module scope. Rendering `DbSchema` without importing `RightPane`
 * first threw, and `src/setupTests.js` carried an `axiosCancel(axios)` call specifically
 * to paper over it. This file imports no other component, and that line is gone.
 *
 * **That the four states are four messages.** This is the same distinction the live
 * backend screenshots in report/batches/03-boundary.md show, asserted here so it cannot
 * silently regress.
 */
import { render, screen, waitFor } from "@testing-library/react";
import React from "react";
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
    render(<DbSchema {...props} />);
    await waitFor(() => {
      expect(screen.getByText("Tables and Columns")).toBeDefined();
    });
    for (const table of Object.keys(OPENAPI.definitions)) {
      expect(screen.getAllByText(table).length).toBeGreaterThan(0);
    }
  });
});

describe("the four states that used to share one message", () => {
  it("says the server is unreachable when nothing answers", async () => {
    globalThis.fetch = () => Promise.reject(new TypeError("fetch failed"));
    render(<DbSchema {...props} />);
    await waitFor(() => {
      expect(
        screen.getByText(/Cannot reach the database at/),
      ).toBeDefined();
    });
  });

  it("says the function is missing only on a 404", async () => {
    primaryKeysRespondsWith(
      JSON.stringify({ code: "42883", message: "no such function" }),
      404,
    );
    render(<DbSchema {...props} />);
    await waitFor(() => {
      expect(
        screen.getByText(/has no primary_keys\(\) function/),
      ).toBeDefined();
    });
  });

  it("says the answer was empty when the function returns []", async () => {
    primaryKeysRespondsWith("[]");
    render(<DbSchema {...props} />);
    await waitFor(() => {
      expect(
        screen.getByText(/reports no primary keys, so row editing stays disabled/),
      ).toBeDefined();
    });
  });

  it("says the shape was wrong when the shape is wrong", async () => {
    primaryKeysRespondsWith(JSON.stringify([{ table: "actor" }]));
    render(<DbSchema {...props} />);
    await waitFor(() => {
      expect(
        screen.getByText(/in a shape PostGUI does not understand/),
      ).toBeDefined();
    });
  });

  it("says nothing at all when the function answers correctly", async () => {
    render(<DbSchema {...props} />);
    await waitFor(() => {
      expect(screen.getByText("Tables and Columns")).toBeDefined();
    });
    expect(screen.queryByText(/primary keys/i)).toBeNull();
  });
});
