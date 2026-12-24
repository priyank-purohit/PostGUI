/**
 * Switching between two databases, through the whole application.
 *
 * `src/data/config.json` has one database, so until batch 16 nothing in this repository had
 * ever run this path. It is worth a file because two components react to the same change:
 * `Screen` clears everything it knows about the schema, and `DbSchema` clears its tree and
 * announces the new one. Going *back* to a database is the delicate half. Its schema is
 * still in the query cache, so `DbSchema` has an answer at once, and if it announces that
 * answer before `Screen` clears, the application ends up with a table and no columns.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

import App from "./components/App";
import { queryClient } from "./api/queries";
import { routeRequest } from "./testUtils/postgrest";

// `configModel.ts` reads this global once, when it is imported, so it has to be set first.
vi.hoisted(() => {
  const database = { publicDbAcessType: "read", foreignKeySearch: true };
  Reflect.set(globalThis, "__POSTGUI_CONFIG__", {
    databases: [
      { ...database, title: "First", url: "http://localhost:3001" },
      { ...database, title: "Second", url: "http://localhost:3002" },
    ],
  });
});

const originalFetch = globalThis.fetch;

// The grid is a lazy chunk, and on a busy machine loading it for the first time takes longer
// than the second `findBy` waits.
beforeAll(async () => {
  await import("./components/DataTable");
});

beforeEach(() => {
  queryClient.clear();
  localStorage.clear();
  window.history.replaceState({}, "", "/");
  // The second database has the same tables as the first and somebody else in them.
  globalThis.fetch = (input) => {
    const url = typeof input === "string" ? input : new Request(input).url;
    return Promise.resolve(
      url.startsWith("http://localhost:3002/actor")
        ? new Response(
            JSON.stringify([
              { actor_id: 1, first_name: "SECONDINE", last_name: "BASE" },
            ])
          )
        : routeRequest(url)
    );
  };
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  window.history.replaceState({}, "", "/");
});

function pick(title: string): void {
  fireEvent.click(screen.getByText("Database"));
  fireEvent.click(screen.getByRole("menuitem", { name: title }));
}

/** The grid shows this actor, under all of the table's columns. */
async function showsActor(name: string): Promise<void> {
  expect(await screen.findByRole("gridcell", { name })).toBeDefined();
  await waitFor(() => {
    expect(
      screen
        .getAllByRole("columnheader")
        .map((header) => header.getAttribute("data-field"))
    ).toEqual(["actor_id", "first_name", "last_name", "last_update"]);
  });
}

it("opens each database's first table, and does it again for one already read", async () => {
  render(<App />);
  await showsActor("PENELOPE");
  expect(window.location.pathname).toBe("/db/0/table/actor");

  pick("Second");
  await showsActor("SECONDINE");
  expect(window.location.pathname).toBe("/db/1/table/actor");

  // The first database's schema is in the cache now, so everything arrives at once.
  pick("First");
  await showsActor("PENELOPE");
  expect(window.location.pathname).toBe("/db/0/table/actor");
  expect(screen.getByText("Tables and Columns")).toBeDefined();
});
