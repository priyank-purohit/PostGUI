/**
 * A write reaches the row that was picked, and nothing else.
 *
 * Until now `DataTable` wrote a row's address as `column.eq.value` with nothing quoted and
 * nothing encoded, so an edit or a delete of the row `A+B` went to the row `A B`, and one
 * of `("A)", 1)` went to every row of group `A`. PostgREST answered 200 each time, and the
 * change log recorded the row that had been picked.
 *
 * These tests are judged by what the database holds afterwards. `writeRows` stands for it:
 * rows in memory, and a URL read the way PostgREST 16.3 reads one.
 */
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { PrimaryKeyEntry, TableRow } from "../api/schemas";
import { writeRows } from "../testUtils/postgrest";
import DataTable, { type DataTableProps } from "./DataTable";

const KEYS: PrimaryKeyEntry[] = [
  { table: "part", primary_keys: ["code"] },
  { table: "part#old", primary_keys: ["code"] },
  { table: "pair", primary_keys: ["grp", "line"] },
];

interface Sent {
  method: string;
  url: string;
  body: unknown;
  prefer: string | null;
}

const originalFetch = globalThis.fetch;
/** The database: table -> rows. A write changes it. */
let database: Record<string, TableRow[]>;
let sent: Sent[];
let refreshed: number;

beforeEach(() => {
  database = {};
  sent = [];
  refreshed = 0;
  globalThis.fetch = (input, init) => {
    const request: Sent = {
      method: init?.method ?? "GET",
      url: typeof input === "string" ? input : new Request(input).url,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
      prefer: new Headers(init?.headers).get("prefer"),
    };
    sent.push(request);
    return Promise.resolve(
      request.method === "POST"
        ? new Response("[]", { status: 201 })
        : writeRows(database, request)
    );
  };
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

/** Opens `table` with every row the database holds for it, read as a GET would read them. */
function open(table: string): HTMLElement {
  const stored = database[table] ?? [];
  const props: DataTableProps = {
    dbIndex: 0,
    table,
    columns: Object.keys(stored[0] ?? {}),
    data: stored.map((row) => ({ ...row })),
    url: `http://localhost:3001/${table}?limit=25`,
    dbPkInfo: KEYS,
    isLoggedIn: true,
    token: "test.jwt.token",
    userName: "admin@postgui.local",
    refreshRows: () => {
      refreshed += 1;
    },
  };
  const { container } = render(<DataTable {...props} />);
  fireEvent.click(screen.getByLabelText("Enable table edit feature"));
  return container;
}

function gridRow(container: HTMLElement, rowId: string): HTMLElement {
  const found = Array.from(
    container.querySelectorAll<HTMLElement>("[role='row'][data-id]")
  ).find((row) => row.getAttribute("data-id") === rowId);
  if (found === undefined) {
    throw new Error(`no row ${rowId}`);
  }
  return found;
}

/** Double-click, type, Enter. */
async function edit(
  container: HTMLElement,
  rowId: string,
  field: string,
  value: string
): Promise<void> {
  const cell = gridRow(container, rowId).querySelector(
    `[data-field="${field}"]`
  );
  if (cell === null) {
    throw new Error(`no cell ${rowId}/${field}`);
  }
  fireEvent.doubleClick(cell);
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

function markForDeletion(container: HTMLElement, rowId: string): void {
  fireEvent.click(within(gridRow(container, rowId)).getByRole("checkbox"));
}

/** Presses Submit, confirms, and waits for every write to have been answered. */
async function submit(): Promise<void> {
  fireEvent.click(screen.getByText("Submit"));
  fireEvent.click(screen.getByText("Are you sure?"));
  await waitFor(() => {
    expect(refreshed).toBe(1);
  });
}

/**
 * A key, and the row a write to it used to reach instead. `null` where it used to reach no
 * row at all, which was reported as a success too.
 */
const AWKWARD: Array<[key: string, reachedInstead: string | null]> = [
  ["A+B", "A B"],
  ["jane+work@example.com", "jane work@example.com"],
  ["A)", "A"],
  ["Bolt (M6)", "Bolt (M6"],
  ["A,B", "A"],
  ["A&B", "A"],
  ["A;B", "A"],
  ["A#B", "A"],
  ["%41", "A"],
  ["50%25", "50%"],
  ['"A"', "A"],
  ["2026-01-02T03:04:05+00:00", "2026-01-02T03:04:05 00:00"],
  ["A\tB", "AB"],
  ["100%", null],
  ["", null],
  [" ", null],
  ["null", null],
  ["plain", null],
];

function parts(key: string, reachedInstead: string | null): TableRow[] {
  return [
    ...(reachedInstead === null
      ? []
      : [{ code: reachedInstead, name: "neighbour", qty: 5 }]),
    { code: key, name: "picked", qty: 10 },
    { code: "bystander", name: "bystander", qty: 20 },
  ];
}

describe("a text key", () => {
  it.each(AWKWARD)(
    "an edit of %j changes that row and no other",
    async (key, other) => {
      database.part = parts(key, other);
      const container = open("part");
      await edit(container, JSON.stringify([key]), "qty", "999");
      await submit();

      expect(database.part).toEqual(
        parts(key, other).map((row) =>
          row.name === "picked" ? { ...row, qty: 999 } : row
        )
      );
    }
  );

  it.each(AWKWARD)(
    "a delete of %j removes that row and no other",
    async (key, other) => {
      database.part = parts(key, other);
      const container = open("part");
      markForDeletion(container, JSON.stringify([key]));
      await submit();

      expect(database.part).toEqual(
        parts(key, other).filter((row) => row.name !== "picked")
      );
    }
  );

  it("is still written the way it always was when nothing in it needs quoting", async () => {
    database.part = parts("WIDGET_7", null);
    const container = open("part");
    await edit(container, '["WIDGET_7"]', "qty", "999");
    await submit();

    expect(sent[0]).toMatchObject({
      method: "PATCH",
      url: "http://localhost:3001/part?and=(code.eq.WIDGET_7)",
      body: { qty: 999 },
    });
  });
});

describe("a key of two columns", () => {
  const pairs = (): TableRow[] => [
    { grp: "A", line: 1, name: "neighbour" },
    { grp: "A", line: 2, name: "neighbour" },
    { grp: "A)", line: 1, name: "picked" },
    { grp: "A,line.eq.2", line: 1, name: "bystander" },
  ];

  it("a delete removes the one row, where a bracket in the first column used to remove a whole group", async () => {
    database.pair = pairs();
    const container = open("pair");
    markForDeletion(container, '["A)","1"]');
    await submit();

    expect(database.pair).toEqual(
      pairs().filter((row) => row.name !== "picked")
    );
  });

  it("an edit changes the one row", async () => {
    database.pair = pairs();
    const container = open("pair");
    await edit(container, '["A)","1"]', "name", "renamed");
    await submit();

    expect(database.pair).toEqual(
      pairs().map((row) =>
        row.name === "picked" ? { ...row, name: "renamed" } : row
      )
    );
  });

  it("a comma in the first column does not become a condition on the second", async () => {
    database.pair = pairs();
    const container = open("pair");
    await edit(container, '["A,line.eq.2","1"]', "name", "renamed");
    await submit();

    expect(database.pair).toEqual(
      pairs().map((row) =>
        row.name === "bystander" ? { ...row, name: "renamed" } : row
      )
    );
  });
});

describe("a table whose name ends the URL", () => {
  it("is written to under its own name, and not as an unfiltered write to another table", async () => {
    database.part = parts("K1", null);
    database["part#old"] = parts("K1", null);
    const container = open("part#old");
    await edit(container, '["K1"]', "qty", "999");
    await submit();

    expect(database.part).toEqual(parts("K1", null));
    expect(database["part#old"]).toEqual(
      parts("K1", null).map((row) =>
        row.name === "picked" ? { ...row, qty: 999 } : row
      )
    );
  });
});
