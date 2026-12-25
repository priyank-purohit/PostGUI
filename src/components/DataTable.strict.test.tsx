/**
 * One confirmed press is one write, under `StrictMode`, which is how the application runs.
 *
 * `EditCard`'s two confirming buttons used to call their action from inside a `setState`
 * updater. React may call an updater more than once, and in development `StrictMode` always
 * does, to catch exactly that: every confirmed Submit sent each PATCH and each DELETE twice
 * and wrote each audit row twice. A production build called it once.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, it } from "vitest";

import { PRIMARY_KEYS, writeRows } from "../testUtils/postgrest";
import DataTable from "./DataTable";

const originalFetch = globalThis.fetch;
let sent: string[];
let refreshed: number;

beforeEach(() => {
  sent = [];
  refreshed = 0;
  // The row the server holds. A write answers with it, as PostgREST does.
  const database = {
    actor: [{ actor_id: 1, first_name: "PENELOPE", last_name: "GUINESS" }],
  };
  globalThis.fetch = (input, init) => {
    const url = typeof input === "string" ? input : new Request(input).url;
    const method = init?.method ?? "GET";
    sent.push(`${method} ${new URL(url).pathname}`);
    return Promise.resolve(
      method === "POST"
        ? new Response("[]")
        : writeRows(database, { method, url, body: null, prefer: null })
    );
  };
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function renderGrid(): HTMLElement {
  const { container } = render(
    <StrictMode>
      <DataTable
        dbIndex={0}
        table="actor"
        columns={["actor_id", "first_name", "last_name"]}
        data={[{ actor_id: 1, first_name: "PENELOPE", last_name: "GUINESS" }]}
        url="http://localhost:3001/actor?limit=25"
        dbPkInfo={PRIMARY_KEYS}
        isLoggedIn={true}
        token="test.jwt.token"
        refreshRows={() => {
          refreshed += 1;
        }}
      />
    </StrictMode>
  );
  fireEvent.click(screen.getByLabelText("Enable table edit feature"));
  return container;
}

/** Long enough for a second write or a second refresh to show itself. */
async function settled(): Promise<void> {
  await waitFor(() => {
    expect(refreshed).toBeGreaterThan(0);
  });
  await new Promise((resolve) => setTimeout(resolve, 50));
}

it("one confirmed Submit sends one PATCH, one audit row and one refresh", async () => {
  const container = renderGrid();
  const target = container.querySelector(
    '[role="gridcell"][data-field="first_name"]'
  );
  if (target === null) {
    throw new Error("no cell");
  }
  fireEvent.doubleClick(target);
  const input = await screen.findByDisplayValue("PENELOPE");
  fireEvent.change(input, { target: { value: "PENNY" } });
  fireEvent.keyDown(input, { key: "Enter" });
  await screen.findByText("first_name column changed");

  fireEvent.click(screen.getByText("Submit"));
  fireEvent.click(screen.getByText("Are you sure?"));
  await settled();

  expect(sent).toEqual(["PATCH /actor", "POST /change_log"]);
  expect(refreshed).toBe(1);
});

it("one confirmed Submit sends one DELETE, one audit row and one refresh", async () => {
  renderGrid();
  fireEvent.click(screen.getByRole("checkbox", { name: "Select row" }));
  await screen.findByText("Delete row");

  fireEvent.click(screen.getByText("Submit"));
  fireEvent.click(screen.getByText("Are you sure?"));
  await settled();

  expect(sent).toEqual(["DELETE /actor", "POST /change_log"]);
  expect(refreshed).toBe(1);
});

it("one press alone writes nothing", async () => {
  renderGrid();
  fireEvent.click(screen.getByRole("checkbox", { name: "Select row" }));
  await screen.findByText("Delete row");

  fireEvent.click(screen.getByText("Submit"));
  await new Promise((resolve) => setTimeout(resolve, 50));

  expect(screen.getByText("Are you sure?")).toBeDefined();
  expect(sent).toEqual([]);
});
