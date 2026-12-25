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
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import type { PrimaryKeyEntry, TableRow } from "../api/schemas";
import { writeRows } from "../testUtils/postgrest";
import DataTable, { type DataTableProps } from "./DataTable";

const auditRowSchema = z.object({
  column_changed: z.string(),
  old_value: z.string(),
  new_value: z.string(),
  primary_key_of_changed_row: z.string(),
  notes: z.string(),
});

const KEYS: PrimaryKeyEntry[] = [
  { table: "part", primary_keys: ["code"] },
  { table: "part#old", primary_keys: ["code"] },
  { table: "pair", primary_keys: ["grp", "line"] },
  { table: "big", primary_keys: ["id"] },
  { table: "version", primary_keys: ["doc", "rev"] },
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
/** Whether the server refuses a write that matches two rows, as PostgREST 12.2 and later do. */
let maxAffected: boolean;
/** Answers a PATCH or a DELETE in the database's place, when a test sets it. */
let instead: ((request: Sent) => Response) | null;
/** Chooses requests to keep from the server until a test lets them through. */
let hold: ((request: Sent) => boolean) | null;
/** The requests being held, oldest first. */
let parked: Array<{ request: Sent; release: () => void }>;

beforeEach(() => {
  database = {};
  sent = [];
  refreshed = 0;
  maxAffected = true;
  instead = null;
  hold = null;
  parked = [];
  globalThis.fetch = (input, init) => {
    const request: Sent = {
      method: init?.method ?? "GET",
      url: typeof input === "string" ? input : new Request(input).url,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
      prefer: new Headers(init?.headers).get("prefer"),
    };
    sent.push(request);
    // The database is written when the request reaches it, which for a held one is later.
    const answer = (): Response =>
      request.method === "POST"
        ? new Response("[]", { status: 201 })
        : instead !== null
          ? instead(request)
          : writeRows(database, request, { maxAffected });
    if (hold?.(request) === true) {
      return new Promise((resolve) => {
        parked.push({
          request,
          release: () => {
            resolve(answer());
          },
        });
      });
    }
    return Promise.resolve(answer());
  };
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

/**
 * Opens `table` with the rows the database holds for it, read as a GET would read them.
 * `shown` is for a grid that was read before the database changed, or that shows only some.
 */
function open(
  table: string,
  shown: TableRow[] = database[table] ?? []
): HTMLElement {
  const props: DataTableProps = {
    dbIndex: 0,
    table,
    columns: Object.keys(shown[0] ?? {}),
    data: shown.map((row) => ({ ...row })),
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

/** Double-clicks a cell and says whether an editor opened. */
async function editorOpens(
  container: HTMLElement,
  rowId: string,
  field: string
): Promise<boolean> {
  const cell = gridRow(container, rowId).querySelector(
    `[data-field="${field}"]`
  );
  if (cell === null) {
    throw new Error(`no cell ${rowId}/${field}`);
  }
  fireEvent.doubleClick(cell);
  await new Promise((resolve) => setTimeout(resolve, 30));
  return container.querySelector(".MuiDataGrid-cell--editing") !== null;
}

/** Each row on screen, as `id | cell | cell`. */
function shown(container: HTMLElement): string[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>("[role='row'][data-id]")
  ).map((row) =>
    [
      row.getAttribute("data-id"),
      ...Array.from(row.querySelectorAll("[data-field]"))
        .filter((cell) => cell.getAttribute("data-field") !== "__check__")
        .map((cell) => cell.textContent),
    ].join(" | ")
  );
}

function checkbox(container: HTMLElement, rowId: string): HTMLInputElement {
  const found = within(gridRow(container, rowId)).getByRole("checkbox");
  if (!(found instanceof HTMLInputElement)) {
    throw new Error(`no checkbox ${rowId}`);
  }
  return found;
}

function markForDeletion(container: HTMLElement, rowId: string): void {
  fireEvent.click(within(gridRow(container, rowId)).getByRole("checkbox"));
}

function pressSubmit(): void {
  fireEvent.click(screen.getByText("Submit"));
  fireEvent.click(screen.getByText("Are you sure?"));
}

/** Waits for every write of one Submit to have been answered. */
async function answered(): Promise<void> {
  await waitFor(() => {
    expect(refreshed).toBe(1);
  });
}

/** Presses Submit, confirms, and waits for every write to have been answered. */
async function submit(): Promise<void> {
  pressSubmit();
  await answered();
}

/** `PATCH code=eq... {"qty":999}`, for each write that has been sent. */
function writes(): string[] {
  return sent
    .filter((request) => request.method !== "POST")
    .map(
      ({ method, url, body }) =>
        `${method} ${decodeURIComponent(new URL(url).search)}${body === null ? "" : ` ${JSON.stringify(body)}`}`
    );
}

/**
 * Waits until one request is being held, gives anything that was sent beside it time to
 * show, and answers with the writes that have gone out so far.
 */
async function whileOneIsHeld(): Promise<string[]> {
  await waitFor(() => {
    expect(parked).toHaveLength(1);
  });
  await new Promise((resolve) => setTimeout(resolve, 30));
  return writes();
}

/** The audit rows that were written, as `column: old -> new @ key (notes)`. */
function audited(): string[] {
  return sent
    .filter((request) => request.url.endsWith("/change_log"))
    .map(({ body }) => {
      const row = auditRowSchema.parse(body);
      return `${row.column_changed}: ${row.old_value} -> ${row.new_value} @ ${row.primary_key_of_changed_row}${row.notes === "" ? "" : ` (${row.notes})`}`;
    });
}

/** The snackbar's text, or null when it is not showing. */
function message(): string | null {
  return document.getElementById("message-id")?.textContent ?? null;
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

describe("a new row", () => {
  it("is inserted into the table that is open, when a # in its name would end the URL", async () => {
    database["part#old"] = parts("K1", null);
    open("part#old");
    fireEvent.click(screen.getByText("New Row"));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByText("Submit"));
    fireEvent.click(within(dialog).getByText("Are you sure?"));

    await waitFor(() => {
      expect(sent.length).toBeGreaterThan(0);
    });
    expect(sent[0]).toMatchObject({
      method: "POST",
      url: "http://localhost:3001/part%23old",
    });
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

/**
 * PostgREST answers a PATCH or a DELETE with the rows it wrote, and answers 200 whether
 * that is the row that was meant, another, several or none. Nothing read the answer.
 */
describe("a write that changed no row", () => {
  const before = (): TableRow[] => [
    { code: "K1", name: "picked", qty: 10 },
    { code: "K2", name: "bystander", qty: 20 },
  ];

  /** The grid was read while K1 was there. Somebody has deleted it since. */
  function openAfterK1WasDeleted(): HTMLElement {
    database.part = before().slice(1);
    return open("part", before());
  }

  it("says that an edit changed nothing, keeps it listed, and writes no audit row", async () => {
    const container = openAfterK1WasDeleted();
    await edit(container, '["K1"]', "qty", "999");
    await submit();

    expect(message()).toBe(
      "Nothing was changed: the database reported no row changed where code = K1. The row may have been changed or removed since it was read, or the database may not allow this."
    );
    expect(screen.getByText("qty column changed")).toBeDefined();
    expect(screen.getByText("Not done as asked")).toBeDefined();
    expect(audited()).toEqual([]);
    expect(database.part).toEqual(before().slice(1));
  });

  it("says that a delete removed nothing, keeps the row, and writes no audit row", async () => {
    const container = openAfterK1WasDeleted();
    markForDeletion(container, '["K1"]');
    await submit();

    expect(message()).toMatch(
      /^Nothing was deleted: the database reported no row deleted where code = K1\./
    );
    expect(gridRow(container, '["K1"]')).toBeDefined();
    expect(screen.getByText("Delete row")).toBeDefined();
    expect(screen.getByText("Not done as asked")).toBeDefined();
    expect(audited()).toEqual([]);
  });

  it("can be sent again, and is cleared when it lands", async () => {
    const container = openAfterK1WasDeleted();
    await edit(container, '["K1"]', "qty", "999");
    await submit();
    expect(screen.getByText("Not done as asked")).toBeDefined();

    // The row is back.
    database.part = before();
    refreshed = 0;
    await submit();

    expect(screen.queryByText("qty column changed")).toBeNull();
    expect(screen.queryByText("Not done as asked")).toBeNull();
    expect(database.part[0]).toEqual({
      code: "K1",
      name: "picked",
      qty: 999,
    });
    expect(audited()).toEqual(['qty: 10 -> 999 @ {"code":"K1"}']);
  });
});

describe("a write that the database did as asked", () => {
  it("is not doubted when the column edited is the key itself", async () => {
    database.part = [{ code: "K1", name: "picked", qty: 10 }];
    const container = open("part");
    await edit(container, '["K1"]', "code", "K9");
    await submit();

    expect(message()).toBeNull();
    expect(screen.queryByText("code column changed")).toBeNull();
    expect(database.part).toEqual([{ code: "K9", name: "picked", qty: 10 }]);
    expect(audited()).toEqual(['code: K1 -> K9 @ {"code":"K1"}']);
  });

  it("nor when the database spells the new key its own way", async () => {
    database.part = [{ code: "K1", name: "picked", qty: 10 }];
    instead = () =>
      new Response(JSON.stringify([{ code: "k9  ", name: "picked", qty: 10 }]));
    const container = open("part");
    await edit(container, '["K1"]', "code", "K9");
    await submit();

    expect(message()).toBeNull();
    expect(screen.queryByText("Not done as asked")).toBeNull();
    expect(audited()).toHaveLength(1);
  });

  it("nor when one column of a two-column key is edited", async () => {
    database.pair = [
      { grp: "A", line: 1, name: "picked" },
      { grp: "A", line: 2, name: "bystander" },
    ];
    const container = open("pair");
    await edit(container, '["A","1"]', "grp", "B");
    await submit();

    expect(message()).toBeNull();
    expect(database.pair).toEqual([
      { grp: "B", line: 1, name: "picked" },
      { grp: "A", line: 2, name: "bystander" },
    ]);
  });

  it("nor when the answer does not carry the key", async () => {
    database.part = [{ code: "K1", name: "picked", qty: 10 }];
    instead = () => new Response(JSON.stringify([{ qty: 999 }]));
    const container = open("part");
    await edit(container, '["K1"]', "qty", "999");
    await submit();

    expect(message()).toBeNull();
    expect(audited()).toEqual(['qty: 10 -> 999 @ {"code":"K1"}']);
  });
});

describe("a write that would have reached more than one row", () => {
  /** A table whose reported key is not unique. Only the first of the two rows is on screen. */
  const twins = (): TableRow[] => [
    { code: "DUP", name: "picked", qty: 10 },
    { code: "DUP", name: "twin", qty: 20 },
  ];

  it("asks the server to refuse it", async () => {
    database.part = twins();
    const container = open("part", twins().slice(0, 1));
    await edit(container, '["DUP"]', "qty", "999");
    await submit();

    expect(sent[0]?.prefer).toBe(
      "return=representation, handling=strict, max-affected=1"
    );
  });

  it("says so when the server refused, and nothing has changed", async () => {
    database.part = twins();
    const container = open("part", twins().slice(0, 1));
    await edit(container, '["DUP"]', "qty", "999");
    await submit();

    expect(message()).toBe(
      "Nothing was changed: the database refused, because this would have reached more than one row and it was meant for the one where code = DUP."
    );
    expect(screen.getByText("Not done as asked")).toBeDefined();
    expect(database.part).toEqual(twins());
    expect(audited()).toEqual([]);
  });

  it("says which rows were changed when the server is too old to refuse, and records each", async () => {
    maxAffected = false;
    database.pair = [
      { grp: "A", line: 1, name: "picked" },
      { grp: "A", line: 2, name: "other" },
    ];
    // What reached the server is not what was sent: something on the way cut the address
    // short, as this application used to do by itself.
    instead = (request) =>
      writeRows(
        database,
        { ...request, url: "http://localhost:3001/pair?and=(grp.eq.A)" },
        { maxAffected }
      );
    const container = open("pair");
    await edit(container, '["A","1"]', "name", "renamed");
    await submit();

    expect(message()).toBe(
      "The database changed 2 rows, and this was meant for one, the row where grp = A and line = 1. It changed: grp = A and line = 1; grp = A and line = 2."
    );
    expect(screen.getByText("name column changed")).toBeDefined();
    expect(audited()).toEqual([
      'name: picked -> renamed @ {"grp":"A","line":1}',
      'name: unknown -> renamed @ {"grp":"A","line":2} (Not the row picked, which was the one where grp = A and line = 1.)',
    ]);
  });

  it("does not claim to know which of two rows that carry the key was the one picked", async () => {
    maxAffected = false;
    database.part = twins();
    const container = open("part", twins().slice(0, 1));
    await edit(container, '["DUP"]', "qty", "999");
    await submit();

    expect(message()).toBe(
      "The database changed 2 rows, and this was meant for one, the row where code = DUP. It changed: code = DUP; code = DUP."
    );
    expect(database.part.map((row) => row["qty"])).toEqual([999, 999]);
    // The twin held 20, not the 10 the picked row did, and nothing here can say which of the
    // two answered rows is which. Both used to be logged as "10 -> 999".
    const note =
      "One of 2 rows found where code = DUP: which of them was the one picked cannot be told.";
    expect(audited()).toEqual([
      `qty: unknown -> 999 @ {"code":"DUP"} (${note})`,
      `qty: unknown -> 999 @ {"code":"DUP"} (${note})`,
    ]);
  });

  it("says which rows were deleted when the server is too old to refuse, and records each", async () => {
    maxAffected = false;
    database.pair = [
      { grp: "A", line: 1, name: "picked" },
      { grp: "A", line: 2, name: "other" },
    ];
    instead = (request) =>
      writeRows(
        database,
        { ...request, url: "http://localhost:3001/pair?and=(grp.eq.A)" },
        { maxAffected }
      );
    const container = open("pair");
    markForDeletion(container, '["A","1"]');
    await submit();

    expect(message()).toMatch(/^The database deleted 2 rows/);
    expect(audited()).toEqual([
      'ROW_DELETE: {"grp":"A","line":1,"name":"picked"} -> {} @ {"grp":"A","line":1} (ROW DELETED.)',
      'ROW_DELETE: {"grp":"A","line":2,"name":"other"} -> {} @ {"grp":"A","line":2} (ROW DELETED. Not the row picked, which was the one where grp = A and line = 1.)',
    ]);
  });
});

describe("a write that reached one row with another key", () => {
  it("names the row that was changed, in the message and in the change log", async () => {
    database.part = [
      { code: "A B", name: "neighbour", qty: 5 },
      { code: "A+B", name: "picked", qty: 10 },
    ];
    // A proxy that decodes the address once more than it should.
    instead = (request) =>
      writeRows(database, { ...request, url: decodeURIComponent(request.url) });
    const container = open("part");
    await edit(container, '["A+B"]', "qty", "999");
    await submit();

    expect(message()).toBe(
      "The database changed a row with a different key. This was meant for the row where code = A+B, and the row it changed is the one where code = A B."
    );
    expect(screen.getByText("qty column changed")).toBeDefined();
    expect(screen.getByText("Not done as asked")).toBeDefined();
    expect(audited()).toEqual([
      'qty: unknown -> 999 @ {"code":"A B"} (Not the row picked, which was the one where code = A+B.)',
    ]);
  });
});

/**
 * Every pending change used to go out at once, each addressed by the row's key. A change to
 * the key then raced the rest, and whichever arrived after it found no row.
 */
describe("several changes to one row", () => {
  const one = (): TableRow[] => [{ code: "K1", name: "picked", qty: 10 }];
  const isPatch = (request: Sent): boolean => request.method === "PATCH";

  it("sends an edit of the key only after the other edits have been answered", async () => {
    database.part = one();
    hold = isPatch;
    const container = open("part");
    await edit(container, '["K1"]', "qty", "999");
    await edit(container, '["K1"]', "code", "K9");
    pressSubmit();

    expect(await whileOneIsHeld()).toEqual([
      'PATCH ?and=(code.eq.K1) {"qty":999}',
    ]);
    hold = null;
    parked[0]?.release();
    await answered();

    expect(writes()).toEqual([
      'PATCH ?and=(code.eq.K1) {"qty":999}',
      'PATCH ?and=(code.eq.K1) {"code":"K9"}',
    ]);
    expect(database.part).toEqual([{ code: "K9", name: "picked", qty: 999 }]);
    expect(message()).toBeNull();
    expect(screen.getByText("No unsubmitted changes found...")).toBeDefined();
    expect(audited()).toEqual([
      'qty: 10 -> 999 @ {"code":"K1"}',
      'code: K1 -> K9 @ {"code":"K1"}',
    ]);
  });

  it("files a deletion under the key the row has in the database, not the one it is about to have", async () => {
    database.part = one();
    const container = open("part");
    await edit(container, '["K1"]', "code", "K9");
    markForDeletion(container, '["K1"]');

    expect(screen.getByText("Where code = K1")).toBeDefined();
  });

  it("deletes a row after its key has been changed, at the key it was given", async () => {
    database.part = one();
    hold = isPatch;
    const container = open("part");
    await edit(container, '["K1"]', "code", "K9");
    markForDeletion(container, '["K1"]');
    pressSubmit();

    expect(await whileOneIsHeld()).toEqual([
      'PATCH ?and=(code.eq.K1) {"code":"K9"}',
    ]);
    parked[0]?.release();
    await answered();

    expect(writes()).toEqual([
      'PATCH ?and=(code.eq.K1) {"code":"K9"}',
      "DELETE ?and=(code.eq.K9)",
    ]);
    expect(database.part).toEqual([]);
    expect(message()).toBeNull();
    expect(audited()).toEqual([
      'code: K1 -> K9 @ {"code":"K1"}',
      'ROW_DELETE: {"code":"K9","name":"picked","qty":10} -> {} @ {"code":"K9"} (ROW DELETED.)',
    ]);
  });

  it("does the same when the row was marked before its key was edited", async () => {
    database.part = one();
    const container = open("part");
    markForDeletion(container, '["K1"]');
    await edit(container, '["K1"]', "code", "K9");
    await submit();

    expect(writes()).toEqual([
      'PATCH ?and=(code.eq.K1) {"code":"K9"}',
      "DELETE ?and=(code.eq.K9)",
    ]);
    expect(database.part).toEqual([]);
    expect(message()).toBeNull();
  });

  it("follows the key as the database spelled it", async () => {
    database.part = one();
    // A trigger, or a `char(4)` column: what was stored is not what was sent.
    instead = (request) => {
      if (request.method === "PATCH") {
        database.part = [{ code: "k9  ", name: "picked", qty: 10 }];
        return new Response(JSON.stringify(database.part));
      }
      return writeRows(database, request);
    };
    const container = open("part");
    await edit(container, '["K1"]', "code", "K9");
    markForDeletion(container, '["K1"]');
    await submit();

    expect(writes()[1]).toBe('DELETE ?and=(code.eq."k9  ")');
    expect(database.part).toEqual([]);
  });

  it("deletes a row only after an edit of it has been answered", async () => {
    database.part = one();
    hold = isPatch;
    const container = open("part");
    await edit(container, '["K1"]', "qty", "999");
    markForDeletion(container, '["K1"]');
    pressSubmit();

    expect(await whileOneIsHeld()).toEqual([
      'PATCH ?and=(code.eq.K1) {"qty":999}',
    ]);
    parked[0]?.release();
    await answered();

    expect(database.part).toEqual([]);
    expect(message()).toBeNull();
    expect(audited()).toEqual([
      'qty: 10 -> 999 @ {"code":"K1"}',
      'ROW_DELETE: {"code":"K1","name":"picked","qty":999} -> {} @ {"code":"K1"} (ROW DELETED.)',
    ]);
  });

  it("still deletes the row where it is when the edit of its key was refused", async () => {
    database.part = one();
    instead = (request) =>
      request.method === "PATCH"
        ? new Response(
            JSON.stringify({ code: "23505", message: "duplicate key value" }),
            { status: 409 }
          )
        : writeRows(database, request);
    const container = open("part");
    await edit(container, '["K1"]', "code", "K9");
    markForDeletion(container, '["K1"]');
    await submit();

    expect(writes()[1]).toBe("DELETE ?and=(code.eq.K1)");
    expect(database.part).toEqual([]);
  });

  it("does not make one row wait for another", async () => {
    database.part = [...one(), { code: "K2", name: "other", qty: 20 }];
    hold = (request) => request.url.includes("K1");
    const container = open("part");
    await edit(container, '["K1"]', "qty", "999");
    await edit(container, '["K2"]', "qty", "888");
    pressSubmit();

    await whileOneIsHeld();
    expect(database.part[1]).toEqual({ code: "K2", name: "other", qty: 888 });
    parked[0]?.release();
    await answered();
  });
});

/**
 * `JSON.parse` reads every number into 64 bits of floating point and does not say when
 * that rounds it. The rows here are parsed from the text PostgREST would send, so that
 * the rounding is the browser's own and not something a test wrote down.
 */
describe("a row whose key the browser may not hold exactly", () => {
  const inexact =
    "Their key is a number too long for a browser to hold exactly (more than 15 digits, or a whole number above 9007199254740991), so the key shown may be rounded and a change could reach a different row.";

  /** Opens `big` with rows read from JSON text, as `response.json()` reads them. */
  function openParsed(text: string, table = "big"): HTMLElement {
    const rows = z
      .array(z.record(z.string(), z.json()))
      .parse(JSON.parse(text));
    database[table] = rows;
    return open(table);
  }

  const neighbours = `[
    {"id": 9007199254740992, "name": "even", "qty": 1},
    {"id": 9007199254740993, "name": "odd", "qty": 2},
    {"id": 7, "name": "seven", "qty": 3}
  ]`;

  it("shows two rows whose keys arrive as one number as two rows", () => {
    const container = openParsed(neighbours);

    // One id for both made the grid draw one of them twice and the other not at all.
    expect(shown(container)).toEqual([
      '["9007199254740992"] | 9007199254740992 | even | 1',
      '["9007199254740992"]~2 | 9007199254740992 | odd | 2',
      '["7"] | 7 | seven | 3',
    ]);
  });

  it("opens no editor on either, and says why", async () => {
    const container = openParsed(neighbours);

    expect(await editorOpens(container, '["9007199254740992"]', "qty")).toBe(
      false
    );
    expect(message()).toBe(
      "This row cannot be edited or deleted here. Its key is a number too long for a browser to hold exactly (more than 15 digits, or a whole number above 9007199254740991), so the key shown may be rounded and a change could reach a different row."
    );
    expect(await editorOpens(container, '["9007199254740992"]~2', "name")).toBe(
      false
    );
  });

  describe("the message about it", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    function doubleClickLockedRow(container: HTMLElement): void {
      const cell = gridRow(container, '["9007199254740992"]').querySelector(
        '[data-field="qty"]'
      );
      if (cell === null) {
        throw new Error("the locked row has no qty cell");
      }
      fireEvent.doubleClick(cell);
    }

    function wait(ms: number): void {
      act(() => {
        vi.advanceTimersByTime(ms);
      });
    }

    it("does not turn into another one while it fades out", () => {
      const container = openParsed(neighbours);
      doubleClickLockedRow(container);
      wait(5000);

      // Still in the document, fading. It read "Unknown error" from here on.
      expect(message()).toMatch(/^This row cannot be edited or deleted here\./);
      wait(1000);
      expect(message()).toBeNull();
    });
  });

  it("offers neither for deletion", () => {
    const container = openParsed(neighbours);

    expect(checkbox(container, '["9007199254740992"]').disabled).toBe(true);
    expect(checkbox(container, '["9007199254740992"]~2').disabled).toBe(true);
    expect(checkbox(container, '["7"]').disabled).toBe(false);

    fireEvent.click(checkbox(container, '["9007199254740992"]'));
    expect(screen.queryByText("Delete row")).toBeNull();
  });

  it("says how many rows are locked, and why, in the edit card", () => {
    openParsed(neighbours);

    expect(
      screen.getByText(
        `2 of these rows cannot be edited or deleted. ${inexact}`
      )
    ).toBeDefined();
  });

  it("marks them, so that they do not look editable", () => {
    const container = openParsed(neighbours);

    expect(gridRow(container, '["9007199254740992"]').className).toContain(
      "postgui-row--locked"
    );
    expect(gridRow(container, '["7"]').className).not.toContain(
      "postgui-row--locked"
    );
  });

  it("leaves the other rows of the table editable and deletable", async () => {
    const container = openParsed(neighbours);
    await edit(container, '["7"]', "qty", "999");
    await submit();

    expect(writes()).toEqual(['PATCH ?and=(id.eq.7) {"qty":999}']);
    expect(database.big?.map((row) => row.qty)).toEqual([1, 2, 999]);
    expect(message()).toBeNull();
  });

  it("sends nothing for a locked row, whatever is pressed", async () => {
    const container = openParsed(neighbours);
    await editorOpens(container, '["9007199254740992"]', "qty");
    fireEvent.click(checkbox(container, '["9007199254740992"]~2'));
    fireEvent.click(screen.getByText("Submit"));
    fireEvent.click(screen.getByText("Are you sure?"));
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(sent).toEqual([]);
  });

  it("locks a long key that has no neighbour on screen too", async () => {
    // Arrives as 1234567890123456800.
    const container = openParsed(
      '[{"id": 1234567890123456789, "name": "alone", "qty": 1}]'
    );

    expect(shown(container)).toEqual([
      '["1234567890123456800"] | 1234567890123456800 | alone | 1',
    ]);
    expect(await editorOpens(container, '["1234567890123456800"]', "qty")).toBe(
      false
    );
    expect(
      screen.getByText(/^1 of these rows cannot be edited or deleted\. Its key/)
    ).toBeDefined();
  });

  it.each([
    [
      "the largest whole number a browser holds exactly",
      "9007199254740991",
      true,
    ],
    ["its negative", "-9007199254740991", true],
    ["the first one it does not", "9007199254740992", false],
    ["a short fraction", "1.5", true],
    ["a fraction of fifteen digits", "0.123456789012345", true],
    ["a fraction of twenty digits", "0.12345678901234567890", false],
    ["a small number written with an exponent", "1.5e-7", true],
    ["a long one written with an exponent", "1.2345678901234567e-7", false],
    [
      "a number as text, which is exact however long",
      '"12345678901234567890"',
      true,
    ],
    ["true", "true", true],
  ])("%s: %s", async (_name, json, editable) => {
    const container = openParsed(`[{"id": ${json}, "name": "x", "qty": 1}]`);
    const [only = ""] = shown(container);
    const rowId = only.slice(0, only.indexOf(" | "));

    expect(await editorOpens(container, rowId, "qty")).toBe(editable);
    expect(checkbox(container, rowId).disabled).toBe(!editable);
  });

  it("locks two rows that show the same key when neither looks long", async () => {
    // A `numeric` holds both. A browser holds 0.1 twice.
    const container = openParsed(`[
      {"id": 0.1, "name": "short", "qty": 1},
      {"id": 0.1000000000000000000001, "name": "long", "qty": 2},
      {"id": 0.2, "name": "other", "qty": 3}
    ]`);

    expect(shown(container)).toEqual([
      '["0.1"] | 0.1 | short | 1',
      '["0.1"]~2 | 0.1 | long | 2',
      '["0.2"] | 0.2 | other | 3',
    ]);
    expect(await editorOpens(container, '["0.1"]', "qty")).toBe(false);
    expect(message()).toBe(
      "This row cannot be edited or deleted here. It has the same key as another row here, as far as a browser can tell, so a change could reach the wrong one."
    );
    expect(await editorOpens(container, '["0.1"]~2', "qty")).toBe(false);
    expect(await editorOpens(container, '["0.2"]', "qty")).toBe(true);
    expect(
      screen.getByText(
        "2 of these rows cannot be edited or deleted. They have the same key as another row here, as far as a browser can tell, so a change could reach the wrong one."
      )
    ).toBeDefined();
  });

  it("locks a row when any column of its key is too long", async () => {
    const container = openParsed(
      `[
        {"doc": "A", "rev": 9007199254740993, "name": "long"},
        {"doc": "A", "rev": 2, "name": "short"}
      ]`,
      "version"
    );

    expect(
      await editorOpens(container, '["A","9007199254740992"]', "name")
    ).toBe(false);
    expect(await editorOpens(container, '["A","2"]', "name")).toBe(true);
  });

  it.each([
    ["null", "null"],
    ["a list", '["a","b"]'],
    ["an object", '{"a":1}'],
  ])("locks a row whose key is %s", async (_name, json) => {
    const container = openParsed(
      `[{"id": ${json}, "name": "x", "qty": 1}, {"id": "null", "name": "the word", "qty": 2}]`
    );
    const [first = ""] = shown(container);

    expect(
      await editorOpens(container, first.slice(0, first.indexOf(" | ")), "qty")
    ).toBe(false);
    expect(message()).toBe(
      "This row cannot be edited or deleted here. Its key is missing, or is a list or an object, and PostGUI cannot address it safely."
    );
  });

  it("the header checkbox still clears marks and never adds one, with one row left unmarked", () => {
    const container = openParsed(`[
      {"id": 1, "name": "a", "qty": 1},
      {"id": 2, "name": "b", "qty": 2},
      {"id": 9007199254740993, "name": "locked", "qty": 3}
    ]`);
    markForDeletion(container, '["1"]');
    expect(screen.getAllByText("Delete row")).toHaveLength(1);

    // Every selectable row but one is marked. "Select all" is now the same list a click
    // on that row's own checkbox would send.
    fireEvent.click(screen.getByRole("checkbox", { name: /select all rows/i }));
    expect(screen.queryByText("Delete row")).toBeNull();

    markForDeletion(container, '["2"]');
    expect(screen.getAllByText("Delete row")).toHaveLength(1);
  });
});
