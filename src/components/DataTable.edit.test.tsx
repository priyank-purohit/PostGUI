/**
 * Editing in the grid: staging, discarding, submitting, and what survives a re-render.
 *
 * These drive the real `@mui/x-data-grid` in jsdom, down to the double-click and the Enter
 * key, and count what reaches the network. Batch 16 wrote them against `DataTable` while it
 * was still a class, and then converted it without editing this file.
 *
 * Two tests pin behaviour that is not ideal, and say so: they are here so that a change to
 * it is a decision.
 */
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TableRow } from "../api/schemas";
import type { QueryField } from "../utils/library";
import { PRIMARY_KEYS, writeRows } from "../testUtils/postgrest";
import DataTable, { type DataTableProps } from "./DataTable";

/** Fresh objects per test: the component edits rows in place. */
function actorRows(): TableRow[] {
  return [
    { actor_id: 1, first_name: "PENELOPE", last_name: "GUINESS" },
    { actor_id: 2, first_name: "NICK", last_name: "WAHLBERG" },
  ];
}

function baseProps(data: TableRow[]): DataTableProps {
  return {
    dbIndex: 0,
    table: "actor",
    columns: ["actor_id", "first_name", "last_name"],
    data,
    url: "http://localhost:3001/actor?limit=25",
    dbPkInfo: PRIMARY_KEYS,
    isLoggedIn: true,
    token: "test.jwt.token",
    userName: "admin@postgui.local",
  };
}

interface Sent {
  method: string;
  url: string;
  body: unknown;
  authorization: string | null;
}

let restoreFetch: typeof globalThis.fetch;
let sent: Sent[];
/** What the next write answers with. */
let respond: (request: Sent) => Response | Promise<Response>;
/** The rows the server holds. A PATCH or a DELETE answers with the ones it wrote. */
let database: Record<string, TableRow[]>;

/** The server's answer when nothing is in its way. An audit row is answered with `[]`. */
function written(request: Sent): Response {
  return request.method === "POST"
    ? new Response("[]", { status: 200 })
    : writeRows(database, { ...request, prefer: null });
}

beforeEach(() => {
  restoreFetch = globalThis.fetch;
  sent = [];
  database = { actor: actorRows() };
  respond = written;
  globalThis.fetch = (input, init) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    const headers = new Headers(init?.headers);
    const raw = typeof init?.body === "string" ? init.body : null;
    const parsed: unknown = raw === null ? null : JSON.parse(raw);
    const request: Sent = {
      method: init?.method ?? "GET",
      url,
      body: parsed,
      authorization: headers.get("Authorization"),
    };
    sent.push(request);
    return Promise.resolve(respond(request));
  };
});

afterEach(() => {
  globalThis.fetch = restoreFetch;
});

function rowIds(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll("[role='row'][data-id]")).map(
    (row) => row.getAttribute("data-id") ?? ""
  );
}

function cell(container: HTMLElement, rowId: string, field: string): Element {
  const found = Array.from(container.querySelectorAll("[role='row'][data-id]"))
    .find((row) => row.getAttribute("data-id") === rowId)
    ?.querySelector(`[data-field="${field}"]`);
  if (!found) {
    throw new Error(`no cell ${rowId}/${field}`);
  }
  return found;
}

function row(container: HTMLElement, rowId: string): HTMLElement {
  const found = Array.from(
    container.querySelectorAll("[role='row'][data-id]")
  ).find((candidate) => candidate.getAttribute("data-id") === rowId);
  if (!(found instanceof HTMLElement)) {
    throw new Error(`no row ${rowId}`);
  }
  return found;
}

/** Ticks a row's checkbox, which is how a row is marked for deletion. */
function tick(container: HTMLElement, rowId: string): void {
  fireEvent.click(within(row(container, rowId)).getByRole("checkbox"));
}

/** Presses Submit and confirms it. */
function submit(): void {
  fireEvent.click(screen.getByText("Submit"));
  fireEvent.click(screen.getByText("Are you sure?"));
}

function enableEditing(): void {
  fireEvent.click(screen.getByLabelText("Enable table edit feature"));
}

/** Double-click, type, Enter -- and wait for the grid to hand the row back. */
async function editCell(
  container: HTMLElement,
  rowId: string,
  field: string,
  value: string
): Promise<void> {
  const target = cell(container, rowId, field);
  fireEvent.doubleClick(target);
  const input = await waitFor(() => {
    const found = container.querySelector(".MuiDataGrid-cell--editing input");
    if (!(found instanceof HTMLInputElement)) {
      throw new Error("no editor");
    }
    return found;
  });
  fireEvent.change(input, { target: { value } });
  fireEvent.keyDown(input, { key: "Enter" });
  await waitFor(() => {
    expect(container.querySelector(".MuiDataGrid-cell--editing")).toBeNull();
  });
}

describe("staging an edit", () => {
  it("lists the change, shows the new value, and keeps the row's id", async () => {
    const { container } = render(<DataTable {...baseProps(actorRows())} />);
    enableEditing();
    await editCell(container, '["1"]', "first_name", "PENNY");

    expect(screen.getByText("first_name column changed")).toBeDefined();
    expect(
      screen.getByText("From 'PENELOPE' to 'PENNY' where actor_id = 1")
    ).toBeDefined();
    expect(cell(container, '["1"]', "first_name").textContent).toBe("PENNY");
    expect(rowIds(container)).toEqual(['["1"]', '["2"]']);
  });

  it("keeps the first original value across successive edits of one cell, and forgets the change when it is edited back", async () => {
    const { container } = render(<DataTable {...baseProps(actorRows())} />);
    enableEditing();
    await editCell(container, '["1"]', "first_name", "B");
    await editCell(container, '["1"]', "first_name", "C");

    expect(
      screen.getByText("From 'PENELOPE' to 'C' where actor_id = 1")
    ).toBeDefined();
    expect(screen.getAllByText("first_name column changed")).toHaveLength(1);

    await editCell(container, '["1"]', "first_name", "PENELOPE");
    expect(screen.queryByText("first_name column changed")).toBeNull();
    expect(screen.getByText("No unsubmitted changes found...")).toBeDefined();
  });

  it("keeps every change when different cells are edited one after another", async () => {
    const { container } = render(<DataTable {...baseProps(actorRows())} />);
    enableEditing();
    await editCell(container, '["1"]', "first_name", "A1");
    await editCell(container, '["2"]', "first_name", "A2");
    await editCell(container, '["1"]', "last_name", "L1");

    expect(screen.getAllByText("first_name column changed")).toHaveLength(2);
    expect(screen.getAllByText("last_name column changed")).toHaveLength(1);
    expect(cell(container, '["1"]', "first_name").textContent).toBe("A1");
    expect(cell(container, '["2"]', "first_name").textContent).toBe("A2");
    expect(cell(container, '["1"]', "last_name").textContent).toBe("L1");
  });

  it("does not move a row's id when the edited column is its primary key", async () => {
    const { container } = render(<DataTable {...baseProps(actorRows())} />);
    enableEditing();
    await editCell(container, '["1"]', "actor_id", "77");

    expect(rowIds(container)).toEqual(['["1"]', '["2"]']);
    expect(cell(container, '["1"]', "actor_id").textContent).toBe("77");
    // The change is addressed by the key the row has in the database.
    expect(
      screen.getByText("From '1' to '77' where actor_id = 1")
    ).toBeDefined();
  });
});

describe("what a parent re-render does to staged edits", () => {
  it("keeps them when the parent re-renders with the very same rows", async () => {
    const data = actorRows();
    const props = baseProps(data);
    const { container, rerender } = render(<DataTable {...props} />);
    enableEditing();
    await editCell(container, '["1"]', "first_name", "PENNY");

    rerender(<DataTable {...props} noDataText="Success!" />);

    expect(cell(container, '["1"]', "first_name").textContent).toBe("PENNY");
    expect(screen.getByText("first_name column changed")).toBeDefined();
    // Still editable: the feature only resets when the table changes.
    expect(
      container.querySelectorAll(".postgui-cell--editable").length
    ).toBeGreaterThan(0);
  });

  it("keeps them, and shows the new row, when a row is inserted ahead of the same row objects", async () => {
    const data = actorRows();
    const props = baseProps(data);
    const { container, rerender } = render(<DataTable {...props} />);
    enableEditing();
    await editCell(container, '["1"]', "first_name", "PENNY");

    // What `RightPane.insertNewRow` does: a new array, the same row objects.
    const inserted: TableRow = {
      actor_id: 9011,
      first_name: "NEW",
      last_name: "ROW",
    };
    rerender(<DataTable {...props} data={[inserted, ...data]} />);

    expect(rowIds(container)).toEqual(['["9011"]', '["1"]', '["2"]']);
    expect(cell(container, '["1"]', "first_name").textContent).toBe("PENNY");
    expect(screen.getByText("first_name column changed")).toBeDefined();
  });

  it("switching table switches the edit feature off but keeps the other table's changes", async () => {
    const props = baseProps(actorRows());
    const { container, rerender } = render(<DataTable {...props} />);
    enableEditing();
    await editCell(container, '["1"]', "first_name", "PENNY");

    rerender(
      <DataTable
        {...props}
        table="film_actor"
        columns={["actor_id", "film_id"]}
        data={[{ actor_id: 1, film_id: 23 }]}
      />
    );

    expect(rowIds(container)).toEqual(['["1","23"]']);
    expect(container.querySelectorAll(".postgui-cell--editable").length).toBe(
      0
    );
    expect(
      screen.getByText(
        "Unsubmitted changes are detected, these changes will be lost if not submitted."
      )
    ).toBeDefined();

    // And coming back does not switch it on again by itself.
    rerender(<DataTable {...props} />);
    expect(container.querySelectorAll(".postgui-cell--editable").length).toBe(
      0
    );
  });
});

/** One row with a value of each kind, and how the database describes the columns. */
function typedProps(row: TableRow): DataTableProps {
  const field = (
    name: string,
    datatype: QueryField["datatype"],
    holdsJson = false
  ): QueryField => ({ name, label: name, datatype, holdsJson });
  return {
    ...baseProps([row]),
    columns: ["actor_id", "active", "amount", "tags", "doc"],
    columnFields: [
      field("actor_id", "integer"),
      field("active", "boolean"),
      field("amount", "double"),
      field("tags", "array"),
      field("doc", "string", true),
    ],
  };
}

const TYPED_ROW = {
  actor_id: 1,
  active: true,
  amount: 12.5,
  tags: ["a", "b,c"],
  doc: { colour: "red", sizes: [1, 2] },
};

describe("what a typed value is saved as", () => {
  it.each<[string, TableRow, string, string, unknown]>([
    ["false in a true cell", {}, "active", "false", false],
    ["true in a false cell", { active: false }, "active", "true", true],
    ["a number", {}, "amount", "13", 13],
    ["a list", {}, "tags", '["a"]', ["a"]],
    ["a document", {}, "doc", '{"colour": "blue"}', { colour: "blue" }],
    ["a document in an empty cell", { doc: null }, "doc", "[1]", [1]],
  ])("%s", async (_, was, column, typed, saved) => {
    const row = { ...TYPED_ROW, ...was };
    database = { actor: [{ ...row }] };
    const { container } = render(<DataTable {...typedProps(row)} />);
    enableEditing();
    await editCell(container, '["1"]', column, typed);
    submit();

    await waitFor(() => {
      expect(sent[0]?.method).toBe("PATCH");
    });
    expect(sent[0]?.body).toEqual({ [column]: saved });
  });

  it.each<[string, string, string, string]>([
    ["amount", "1O", "12.5", 'Not changed. "1O" is not a number.'],
    ["active", "flase", "true", '"flase" is neither true nor false.'],
    ["tags", "a,b", "a,b,c", '"a,b" is not a list.'],
    ["doc", "{red}", '{"colour":"red"', '"{red}" is not valid JSON.'],
  ])(
    "%s refuses %s, says why, and keeps its value",
    async (column, typed, kept, message) => {
      const { container } = render(
        <DataTable {...typedProps({ ...TYPED_ROW })} />
      );
      enableEditing();
      await editCell(container, '["1"]', column, typed);

      expect(cell(container, '["1"]', column).textContent).toContain(kept);
      expect(screen.getByText("No unsubmitted changes found...")).toBeDefined();
      expect(document.getElementById("message-id")?.textContent).toContain(
        message
      );
    }
  );

  it("has nothing to say about a value that was looked at and left alone", async () => {
    // Seventeen digits: more than may be typed, and it was not typed.
    const { container } = render(
      <DataTable
        {...typedProps({ ...TYPED_ROW, amount: 0.30000000000000004 })}
      />
    );
    enableEditing();
    fireEvent.doubleClick(cell(container, '["1"]', "amount"));
    const input = await screen.findByDisplayValue("0.30000000000000004");
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => {
      expect(container.querySelector(".MuiDataGrid-cell--editing")).toBeNull();
    });

    expect(
      document.getElementById("message-id")?.textContent ?? ""
    ).not.toMatch(/Not changed/);
    expect(screen.getByText("No unsubmitted changes found...")).toBeDefined();
  });

  it("opens a list and a document as text that can be read back", async () => {
    const { container } = render(
      <DataTable {...typedProps({ ...TYPED_ROW })} />
    );
    enableEditing();
    for (const [column, text] of [
      ["tags", '["a","b,c"]'],
      ["doc", '{"colour":"red","sizes":[1,2]}'],
    ] as const) {
      fireEvent.doubleClick(cell(container, '["1"]', column));
      const input = await screen.findByDisplayValue(text);
      // Nothing was typed, so nothing changes.
      fireEvent.keyDown(input, { key: "Enter" });
      await waitFor(() => {
        expect(
          container.querySelector(".MuiDataGrid-cell--editing")
        ).toBeNull();
      });
    }
    expect(screen.getByText("No unsubmitted changes found...")).toBeDefined();
  });
});

describe("two databases with a table of the same name", () => {
  it("keeps each database's changes to itself", async () => {
    const first = baseProps(actorRows());
    const second = { ...baseProps(actorRows()), dbIndex: 1 };
    const { container, rerender } = render(<DataTable {...first} />);
    enableEditing();
    await editCell(container, '["1"]', "first_name", "PENNY");
    tick(container, '["2"]');

    rerender(<DataTable {...second} />);
    // Editing has to be switched on again, as it does after a change of table.
    expect(container.querySelector(".postgui-cell--editable")).toBeNull();
    expect(screen.queryByText(/Unsubmitted changes are detected/)).toBeNull();
    enableEditing();
    expect(screen.getByText("No unsubmitted changes found...")).toBeDefined();
    expect(container.querySelector(".postgui-row--deleting")).toBeNull();
    submit();
    expect(sent).toEqual([]);

    // They were not thrown away either.
    rerender(<DataTable {...first} />);
    enableEditing();
    expect(screen.getByText("first_name column changed")).toBeDefined();
    expect(screen.getByText("Delete row")).toBeDefined();
  });

  it("a deletion that ends in one takes no row out of the other", async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    respond = (request) =>
      request.method === "DELETE"
        ? held.then(() => written(request))
        : written(request);
    const first = baseProps(actorRows());
    const { container, rerender } = render(<DataTable {...first} />);
    enableEditing();
    tick(container, '["2"]');
    submit();

    rerender(
      <DataTable
        {...baseProps(actorRows())}
        dbIndex={1}
        token="the.other.token"
        userName="somebody else"
      />
    );
    release();
    await waitFor(() => {
      expect(sent.map((request) => request.method)).toEqual(["DELETE", "POST"]);
    });
    // The other database's session is no use in this one, and none of its business.
    expect(sent[1]?.authorization).toBe("Bearer test.jwt.token");
    expect(sent[1]?.body).toMatchObject({ user_name: "admin@postgui.local" });
    await act(() => Promise.resolve());

    expect(rowIds(container)).toEqual(['["1"]', '["2"]']);
  });
});

describe("discarding", () => {
  it("puts the original value back when one change is removed", async () => {
    const { container } = render(<DataTable {...baseProps(actorRows())} />);
    enableEditing();
    await editCell(container, '["1"]', "first_name", "PENNY");

    fireEvent.click(screen.getByLabelText("Delete"));

    expect(cell(container, '["1"]', "first_name").textContent).toBe("PENELOPE");
    expect(screen.getByText("No unsubmitted changes found...")).toBeDefined();
  });

  it("puts an empty original value back too", async () => {
    const data: TableRow[] = [
      { actor_id: 1, first_name: null, last_name: "GUINESS" },
    ];
    const { container } = render(<DataTable {...baseProps(data)} />);
    enableEditing();
    await editCell(container, '["1"]', "first_name", "PENNY");
    fireEvent.click(screen.getByLabelText("Delete"));

    expect(cell(container, '["1"]', "first_name").textContent).toBe("");
  });

  it("puts every original value back on Remove All", async () => {
    const { container } = render(<DataTable {...baseProps(actorRows())} />);
    enableEditing();
    await editCell(container, '["1"]', "first_name", "A1");
    await editCell(container, '["2"]', "last_name", "L2");

    fireEvent.click(screen.getByText("Remove All"));
    fireEvent.click(screen.getByText("Are You Sure?"));

    expect(cell(container, '["1"]', "first_name").textContent).toBe("PENELOPE");
    expect(cell(container, '["2"]', "last_name").textContent).toBe("WAHLBERG");
    expect(screen.getByText("No unsubmitted changes found...")).toBeDefined();
  });
});

describe("marking rows for deletion", () => {
  it("strikes the row through and lists it, and unticking takes it back", () => {
    const { container } = render(<DataTable {...baseProps(actorRows())} />);
    enableEditing();

    tick(container, '["1"]');

    expect(row(container, '["1"]').className).toContain(
      "postgui-row--deleting"
    );
    expect(screen.getByText("Delete row")).toBeDefined();
    expect(screen.getByText("Where actor_id = 1")).toBeDefined();

    tick(container, '["1"]');
    expect(row(container, '["1"]').className).not.toContain(
      "postgui-row--deleting"
    );
    expect(screen.queryByText("Delete row")).toBeNull();
  });

  it("the header checkbox clears the marks and never adds any", () => {
    const { container } = render(<DataTable {...baseProps(actorRows())} />);
    enableEditing();
    const header = (): HTMLElement =>
      screen.getByRole("checkbox", { name: /select all rows/i });

    fireEvent.click(header());
    expect(screen.queryByText("Delete row")).toBeNull();
    expect(container.querySelector(".postgui-row--deleting")).toBeNull();
    // Nor does the grid keep a selection of its own that the marks do not show.
    expect(container.querySelector('[data-id][aria-selected="true"]')).toBe(
      null
    );

    tick(container, '["2"]');
    expect(screen.getAllByText("Delete row")).toHaveLength(1);
    fireEvent.click(header());
    expect(screen.queryByText("Delete row")).toBeNull();
    expect(container.querySelector('[data-id][aria-selected="true"]')).toBe(
      null
    );
  });
});

describe("marking several rows at once", () => {
  it("a shift-click across a range is a bulk add too, and clears", () => {
    const { container } = render(
      <DataTable
        {...baseProps([
          ...actorRows(),
          { actor_id: 3, first_name: "ED", last_name: "CHASE" },
        ])}
      />
    );
    enableEditing();
    tick(container, '["1"]');
    expect(screen.getAllByText("Delete row")).toHaveLength(1);

    fireEvent.click(within(row(container, '["3"]')).getByRole("checkbox"), {
      shiftKey: true,
    });
    expect(screen.queryByText("Delete row")).toBeNull();
  });
});

describe("submitting", () => {
  it("PATCHes each change once, clears it, audits it, and refreshes once", async () => {
    let refreshed = 0;
    const { container } = render(
      <DataTable
        {...baseProps(actorRows())}
        refreshRows={() => {
          refreshed += 1;
        }}
      />
    );
    enableEditing();
    await editCell(container, '["1"]', "first_name", "A1");
    await editCell(container, '["2"]', "first_name", "A2");

    submit();

    await waitFor(() => {
      expect(refreshed).toBe(1);
    });

    const patches = sent.filter((request) => request.method === "PATCH");
    expect(patches.map((request) => request.url).sort()).toEqual([
      "http://localhost:3001/actor?and=(actor_id.eq.1)",
      "http://localhost:3001/actor?and=(actor_id.eq.2)",
    ]);
    expect(patches[0]?.authorization).toBe("Bearer test.jwt.token");
    expect(patches.map((request) => request.body)).toEqual(
      expect.arrayContaining([{ first_name: "A1" }, { first_name: "A2" }])
    );

    const audits = sent.filter((request) =>
      request.url.endsWith("/change_log")
    );
    expect(audits).toHaveLength(2);
    expect(audits[0]?.body).toMatchObject({
      table_changed: "actor",
      column_changed: "first_name",
      old_value: "PENELOPE",
      new_value: "A1",
      user_name: "admin@postgui.local",
    });

    expect(screen.queryByText("first_name column changed")).toBeNull();
    // The new values stay on screen until the refreshed rows arrive.
    expect(cell(container, '["1"]', "first_name").textContent).toBe("A1");
  });

  it("marks a rejected change, says why, and still refreshes", async () => {
    respond = (request) =>
      request.method === "PATCH"
        ? new Response(
            JSON.stringify({ code: "23514", message: "check violated" }),
            { status: 400, headers: { "Content-Type": "application/json" } }
          )
        : written(request);
    let refreshed = 0;
    const { container } = render(
      <DataTable
        {...baseProps(actorRows())}
        refreshRows={() => {
          refreshed += 1;
        }}
      />
    );
    enableEditing();
    await editCell(container, '["1"]', "first_name", "A1");

    submit();

    await waitFor(() => {
      expect(refreshed).toBe(1);
    });
    expect(screen.getByText("first_name column changed")).toBeDefined();
    expect(screen.getByText("PostgreSQL Error Code: 23514")).toBeDefined();
    expect(sent.some((request) => request.url.endsWith("/change_log"))).toBe(
      false
    );
  });

  it("DELETEs a marked row, audits it, and takes it out of the grid", async () => {
    let refreshed = 0;
    const { container } = render(
      <DataTable
        {...baseProps(actorRows())}
        refreshRows={() => {
          refreshed += 1;
        }}
      />
    );
    enableEditing();
    tick(container, '["2"]');

    submit();

    await waitFor(() => {
      expect(refreshed).toBe(1);
    });
    const deletes = sent.filter((request) => request.method === "DELETE");
    expect(deletes.map((request) => request.url)).toEqual([
      "http://localhost:3001/actor?and=(actor_id.eq.2)",
    ]);
    const audit = sent.find((request) => request.url.endsWith("/change_log"));
    expect(audit?.body).toMatchObject({
      column_changed: "ROW_DELETE",
      notes: "ROW DELETED.",
    });
    await waitFor(() => {
      expect(rowIds(container)).toEqual(['["1"]']);
    });
  });
});

describe("the session", () => {
  it("re-keys the rows already on screen when the primary keys arrive, which is what logging in does", () => {
    const props = baseProps(actorRows());
    const { container, rerender } = render(
      <DataTable {...props} dbPkInfo={null} isLoggedIn={false} token={null} />
    );
    expect(rowIds(container)).toEqual(["#0", "#1"]);
    expect(screen.queryByText("Edit Table Contents")).toBeNull();

    rerender(<DataTable {...props} />);
    expect(rowIds(container)).toEqual(['["1"]', '["2"]']);
    expect(screen.getByText("Edit Table Contents")).toBeDefined();
  });

  it("takes the edit card and the checkbox column away on logout", () => {
    const props = baseProps(actorRows());
    const { container, rerender } = render(<DataTable {...props} />);
    enableEditing();
    expect(
      container.querySelectorAll('[role="row"] input[type="checkbox"]').length
    ).toBeGreaterThan(0);

    act(() => {
      rerender(<DataTable {...props} isLoggedIn={false} token={null} />);
    });

    expect(screen.queryByText("Edit Table Contents")).toBeNull();
    expect(
      container.querySelectorAll('[role="row"] input[type="checkbox"]').length
    ).toBe(0);
  });
});

describe("props that change while a write is in flight", () => {
  /** Holds the PATCH until the returned function is called. */
  function holdPatch(): () => void {
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    respond = (request) =>
      request.method === "PATCH"
        ? held.then(() => written(request))
        : written(request);
    return () => {
      release();
    };
  }

  it("the audit row is sent as whoever is logged in when it is sent", async () => {
    const release = holdPatch();
    const props = baseProps(actorRows());
    const { container, rerender } = render(<DataTable {...props} />);
    enableEditing();
    await editCell(container, '["1"]', "first_name", "A1");
    submit();
    rerender(
      <DataTable
        {...props}
        token="renewed.jwt.token"
        userName="somebody else"
      />
    );
    release();

    await waitFor(() => {
      expect(sent.map((request) => request.method)).toEqual(["PATCH", "POST"]);
    });
    expect(sent.map((request) => request.authorization)).toEqual([
      "Bearer test.jwt.token",
      "Bearer renewed.jwt.token",
    ]);
    expect(sent[1]?.body).toMatchObject({ user_name: "somebody else" });
  });

  it("the refresh is the newest one, which reads the address on screen", async () => {
    const release = holdPatch();
    const refreshed: string[] = [];
    const propsFrom = (name: string): DataTableProps => ({
      ...props,
      refreshRows: () => {
        refreshed.push(name);
      },
    });
    const props = baseProps(actorRows());
    const { container, rerender } = render(<DataTable {...propsFrom("old")} />);
    enableEditing();
    await editCell(container, '["1"]', "first_name", "A1");
    submit();
    rerender(<DataTable {...propsFrom("new")} />);
    release();

    await waitFor(() => {
      expect(refreshed).toEqual(["new"]);
    });
  });
});

describe("the message about a rejected write", () => {
  const message = /returned HTTP 400 for table rows/;

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    respond = (request) =>
      request.method === "PATCH"
        ? new Response(JSON.stringify({ message: "check violated" }), {
            status: 400,
          })
        : written(request);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const shown = (): Nullable<HTMLElement> =>
    document.getElementById("message-id");

  it("goes away after five seconds", async () => {
    const { container } = render(<DataTable {...baseProps(actorRows())} />);
    enableEditing();
    await editCell(container, '["1"]', "first_name", "A1");
    submit();
    await waitFor(() => {
      expect(shown()?.textContent).toMatch(message);
    });

    await vi.advanceTimersByTimeAsync(4000);
    expect(shown()?.textContent).toMatch(message);
    await vi.advanceTimersByTimeAsync(2000);
    await waitFor(() => {
      expect(shown()).toBeNull();
    });
  });

  it("stays its whole five seconds when an earlier message was still showing", async () => {
    const { container } = render(<DataTable {...baseProps(actorRows())} />);
    enableEditing();
    await editCell(container, '["1"]', "first_name", "A1");
    submit();
    await waitFor(() => {
      expect(shown()?.textContent).toMatch(message);
    });

    await vi.advanceTimersByTimeAsync(3000);
    submit();
    // Past the end of the first message's time, and then past the fade that would follow.
    // That timer used to be left running, and took the second message away with it.
    await vi.advanceTimersByTimeAsync(2500);
    await vi.advanceTimersByTimeAsync(1000);
    expect(shown()?.textContent).toMatch(message);
    await vi.advanceTimersByTimeAsync(2500);
    await waitFor(() => {
      expect(shown()).toBeNull();
    });
  });
});
