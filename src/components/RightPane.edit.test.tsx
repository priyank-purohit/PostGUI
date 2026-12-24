/**
 * A write that the database accepts and does not apply.
 *
 * `DataTable` takes a row out of the grid as soon as its DELETE succeeds, and then asks
 * `RightPane` to read the rows again. A row-level security policy or a trigger can answer
 * 200 having deleted nothing, and then the second read is the only thing that says so.
 *
 * Its answer is identical to the first, and the grid has to act on it anyway. It can,
 * because `queryRows` resolves with the rows it has just parsed. TanStack Query does swap an
 * identical answer for the array it already holds, but only in its cache: a pane that read
 * the rows from there would hand the grid nothing new, and the row would stay hidden.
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

// The grid is a lazy chunk, and on a busy machine loading it for the first time takes longer
// than the second `findBy` waits.
beforeAll(async () => {
  await import("./DataTable");
});

beforeEach(() => {
  queryClient.clear();
  sent = [];
  globalThis.fetch = (input, init) => {
    const url = typeof input === "string" ? input : new Request(input).url;
    const method = init?.method ?? "GET";
    sent.push(`${method} ${new URL(url).pathname}`);
    return Promise.resolve(
      method === "DELETE" ? new Response("[]") : routeRequest(url)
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

it("shows a row again when the DELETE that removed it turns out to have done nothing", async () => {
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
