/**
 * What the downloads pane is told about the total: whether it was counted, and that a query
 * which matches nothing has a total of 0. `Downloads.test.tsx` has the rest of the batch
 * panel, with the total handed to it.
 */
import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it } from "vitest";

import { queryClient } from "../api/queries";
import { OPENAPI, PRIMARY_KEYS } from "../testUtils/postgrest";
import { RightPane, type RightPaneProps } from "./RightPane";

const columns = ["actor_id", "first_name", "last_name"];
const props: RightPaneProps = {
  dbIndex: 0,
  table: "actor",
  columns,
  visibleColumns: columns,
  leftPaneVisibility: true,
  dbSchemaDefinitions: OPENAPI.definitions,
  dbPkInfo: PRIMARY_KEYS,
  urlQuery: null,
  rowLimit: 25,
  preview: false,
  exactCount: false,
  isLoggedIn: false,
  token: null,
  userName: "",
  publicDBStatus: "read",
  onSubmit: () => undefined,
};

const originalFetch = globalThis.fetch;

// The grid is a lazy chunk, and on a busy machine loading it for the first time takes longer
// than the first `findBy` waits.
beforeAll(async () => {
  await import("./DataTable");
});

beforeEach(() => {
  queryClient.clear();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

it.each<[string, boolean, unknown[], string, string]>([
  [
    "an estimate as one",
    false,
    [{ actor_id: 1 }],
    "0-0/1043",
    "0 to 100,000 of ~1,043 rows",
  ],
  [
    "a count as one",
    true,
    [{ actor_id: 1 }],
    "0-0/1043",
    "0 to 1,043 of 1,043 rows",
  ],
  // An estimate is never below 1, so an empty answer is the only sign of 0 rows.
  ["no matches, counted", true, [], "*/0", "0 to 0 of 0 rows"],
  ["no matches, estimated", false, [], "*/1", "0 to 0 of 0 rows"],
])(
  "gives the batch panel %s",
  async (_, exactCount, rows, contentRange, expected) => {
    globalThis.fetch = () =>
      Promise.resolve(
        new Response(JSON.stringify(rows), {
          headers: { "content-range": contentRange },
        })
      );
    render(
      <QueryClientProvider client={queryClient}>
        <RightPane {...props} exactCount={exactCount} />
      </QueryClientProvider>
    );
    fireEvent.click(await screen.findByLabelText("Batch download"));

    await waitFor(() => {
      expect(screen.getByText(/ to .* of .* rows$/).textContent).toBe(expected);
    });
    // The way to get a total is only worth explaining when there is none.
    expect(
      screen.getByText(/^Re-run query with/).parentElement?.style.display
    ).toBe("none");
  }
);
