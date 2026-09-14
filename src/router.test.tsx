/**
 * The address bar, asserted end to end through the real application.
 *
 * These render `<App/>` -- router, theme, query client, three panes and the fake
 * PostgREST in `src/testUtils/postgrest.js` -- and then read `window.location`. That is
 * deliberate: every defect this file pins is an interaction between the router and a
 * component that does not know it exists, and none of them can be seen by testing the
 * router on its own.
 */
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import App from "./components/App";
import { queryClient } from "./api/queries";

/** A query naming only columns the fake `actor` table has. */
const QUERY = {
  combinator: "and",
  not: false,
  rules: [{ field: "first_name", operator: "contains", value: "PE" }],
};

const LEGACY_QUERY = {
  condition: "AND",
  not: false,
  valid: true,
  rules: [
    {
      id: "first_name",
      field: "first_name",
      type: "string",
      input: "text",
      operator: "contains",
      value: "PE",
    },
  ],
};

function go(path: string): void {
  window.history.replaceState({}, "", path);
}

/** Renders and waits for the schema tree to have opened a table. */
async function renderApp(): Promise<void> {
  render(<App />);
  await screen.findByText("Query Builder");
  await waitFor(() => {
    expect(window.location.pathname).toContain("/table/");
  });
}

beforeEach(() => {
  queryClient.clear();
  localStorage.clear();
});

afterEach(() => {
  go("/");
});

describe("the landing route", () => {
  it("opens the first table and says so in the address bar", async () => {
    go("/");
    await renderApp();

    expect(window.location.pathname).toBe("/db/0/table/actor");
  });

  /**
   * Opening the first table is `DbSchema` finishing its load, not a navigation the user
   * made, so it replaces rather than pushes -- otherwise Back from the landing view goes
   * to a screen with nothing selected.
   */
  it("replaces the landing entry rather than pushing over it", async () => {
    const before = window.history.length;
    go("/");
    await renderApp();

    expect(window.history.length).toBe(before);
  });
});

describe("a shared link", () => {
  it("runs the query it carries and puts it in the builder", async () => {
    go(`/db/0/table/actor?query=${encodeURIComponent(JSON.stringify(QUERY))}`);
    await renderApp();

    expect(await screen.findByDisplayValue("PE")).toBeDefined();
  });

  /**
   * The defect that cost this batch its first afternoon.
   *
   * `DbSchema` re-asserts its selection once the schema arrives --
   * `handleTableClick(this.state.table, true)` -- which was free when `changeTable` was
   * a `setState`. It is a *navigation* now, and every navigation writes `search: {}`, so
   * the first version of `selectTable` stripped the `?query=` off a shared link about a
   * second after it had loaded: the right rows on screen, the wrong link in the address
   * bar. `selectTable` returns early for the table that is already selected.
   */
  it("still has its query in the address bar once the schema has loaded", async () => {
    const search = `?query=${encodeURIComponent(JSON.stringify(QUERY))}`;
    go(`/db/0/table/actor${search}`);
    await renderApp();
    await screen.findByDisplayValue("PE");

    // Long enough for the schema load, the column update and the re-assertion.
    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(window.location.pathname).toBe("/db/0/table/actor");
    expect(decodeURIComponent(window.location.search)).toBe(
      decodeURIComponent(search),
    );
  });

  it("loads a link written by jQuery-QueryBuilder in 2019", async () => {
    go(
      `/queryBuilder/db/0/table/actor?query=${encodeURIComponent(
        JSON.stringify(LEGACY_QUERY),
      )}`,
    );
    await renderApp();

    // The `/queryBuilder` prefix is gone -- an old link upgrades itself -- and the
    // 2019 rule format has been converted.
    expect(window.location.pathname).toBe("/db/0/table/actor");
    expect(await screen.findByDisplayValue("PE")).toBeDefined();
  });
});

describe("an address this application does not have", () => {
  it("renders the database and says what happened", async () => {
    go("/totally/made/up");
    await renderApp();

    expect(
      await screen.findByText("PostGUI has no page at that address."),
    ).toBeDefined();
    expect(window.location.pathname).toBe("/db/0/table/actor");
  });

  it("says so when the database index is not one this deployment has", async () => {
    go("/db/9/table/actor");
    await renderApp();

    expect(
      await screen.findByText(
        "This link names database 9, and this deployment has 1.",
      ),
    ).toBeDefined();
  });

  it("says so when the table is not one this database has", async () => {
    go("/db/0/table/nosuchtable");
    render(<App />);
    await screen.findByText("Query Builder");

    expect(
      await screen.findByText(
        "This database has no table called `nosuchtable`.",
      ),
    ).toBeDefined();
  });

  it("opens the table with an empty builder when the query cannot be read", async () => {
    go('/db/0/table/actor?query={"combinator":"and","rules":[{"field"');
    await renderApp();

    expect(
      await screen.findByText(
        "This link's saved query could not be read, so the query builder is empty.",
      ),
    ).toBeDefined();
    // The link is left exactly as it arrived, so the reader can see what was wrong.
    expect(window.location.search).toContain("query=");
  });

  it("says which column a query names that the table has not got", async () => {
    const query = {
      combinator: "and",
      rules: [{ field: "nope", operator: "=", value: "x" }],
    };
    go(`/db/0/table/actor?query=${encodeURIComponent(JSON.stringify(query))}`);
    await renderApp();

    expect(
      await screen.findByText(
        "This link's query filters on `nope`, which `actor` does not have.",
      ),
    ).toBeDefined();
  });
});
