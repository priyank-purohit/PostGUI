/**
 * A write that the database accepts and does not apply.
 *
 * A row-level security policy or a trigger can answer a DELETE with 200 having deleted
 * nothing. PostgREST says so in the answer, which lists no row, and `DataTable` reads it:
 * the row stays, the user is told, and no audit row is written. Until that answer was read
 * the row was taken out of the grid and the deletion was written to the change log.
 *
 * The second test is the other half. `DataTable` takes a row out of the grid when the
 * answer says it was deleted, and then asks `RightPane` to read the rows again. If the row
 * is there after all, the second read is the only thing that says so, and its answer is
 * identical to the first. The grid has to act on it anyway. It can, because `queryRows`
 * resolves with the rows it has just parsed. TanStack Query does swap an identical answer
 * for the array it already holds, but only in its cache: a pane that read the rows from
 * there would hand the grid nothing new, and the row would stay hidden.
 */
import { QueryClientProvider } from "@tanstack/react-query";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it } from "vitest";

import { queryClient } from "../api/queries";
import { OPENAPI, PRIMARY_KEYS, routeRequest } from "../testUtils/postgrest";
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
  preview: true,
  exactCount: false,
  isLoggedIn: true,
  token: "test.jwt.token",
  userName: "admin@postgui.local",
  publicDBStatus: "read",
  onSubmit: () => undefined,
};

const originalFetch = globalThis.fetch;
let sent: string[];
/** What a DELETE answers with: the rows the database says it deleted. */
let deleted: unknown[];

// The grid is a lazy chunk, and on a busy machine loading it for the first time takes longer
// than the second `findBy` waits.
beforeAll(async () => {
  await import("./DataTable");
});

beforeEach(() => {
  queryClient.clear();
  sent = [];
  deleted = [];
  globalThis.fetch = (input, init) => {
    const url = typeof input === "string" ? input : new Request(input).url;
    const method = init?.method ?? "GET";
    sent.push(`${method} ${new URL(url).pathname}`);
    return Promise.resolve(
      method === "DELETE"
        ? new Response(JSON.stringify(deleted))
        : routeRequest(url)
    );
  };
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function rowIds(): string[] {
  return screen
    .getAllByRole("row")
    .map((row) => row.getAttribute("data-id") ?? "")
    .filter((id) => id !== "");
}

/** Opens `actor`, marks NICK for deletion and submits. */
async function deleteNick(): Promise<void> {
  render(
    <QueryClientProvider client={queryClient}>
      <RightPane {...props} />
    </QueryClientProvider>
  );
  await screen.findByText("NICK");
  expect(rowIds()).toEqual(['["1"]', '["2"]']);

  fireEvent.click(screen.getByLabelText("Enable table edit feature"));
  const nick = screen.getByText("NICK").closest<HTMLElement>("[role='row']");
  if (nick === null) {
    throw new Error("no row for NICK");
  }
  fireEvent.click(within(nick).getByRole("checkbox"));
  fireEvent.click(screen.getByText("Submit"));
  fireEvent.click(screen.getByText("Are you sure?"));
}

it("says so when the DELETE answers that it deleted nothing, and writes no audit row", async () => {
  await deleteNick();

  // The first read, the delete, and the read that follows every Submit. No audit row.
  await waitFor(() => {
    expect(sent).toEqual(["GET /actor", "DELETE /actor", "GET /actor"]);
  });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(sent).toHaveLength(3);

  expect(rowIds()).toEqual(['["1"]', '["2"]']);
  expect(document.getElementById("message-id")?.textContent).toMatch(
    /^Nothing was deleted: the database reported no row deleted where actor_id = 2\./
  );
  // The change is still listed, with the reason beside it.
  expect(screen.getByText("Delete row")).toBeDefined();
  expect(screen.getByText("Not done as asked")).toBeDefined();
});

it("shows a row again when the DELETE answered with it and it is still there", async () => {
  deleted = [{ actor_id: 2, first_name: "NICK", last_name: "WAHLBERG" }];
  await deleteNick();

  // The first read, the delete, its audit row, and the read that finds the row still there.
  await waitFor(() => {
    expect(sent).toEqual([
      "GET /actor",
      "DELETE /actor",
      "POST /change_log",
      "GET /actor",
    ]);
  });
  await new Promise((resolve) => setTimeout(resolve, 50));

  expect(rowIds()).toEqual(['["1"]', '["2"]']);
  expect(screen.queryByText("Delete row")).toBeNull();
});
