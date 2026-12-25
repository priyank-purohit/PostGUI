/**
 * What the grid does when something else happens before a write has finished.
 *
 * Every one of these failed while `DataTable` was a class, for one of three reasons. It
 * derived its rows from the props again on *every* render by its parent, so a render that
 * had nothing to do with the rows undid what a write had just done to them. It read
 * `this.state.table` and `this.props.dbIndex` when a response arrived rather than when the
 * request was made. And it took a deleted row out of whichever table was on screen, by an id
 * that is only unique within one table.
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
import { writeRows } from "../testUtils/postgrest";
import DataTable, { type DataTableProps } from "./DataTable";

// `configModel.ts` reads this global once, when it is imported, so it has to be set first.
vi.hoisted(() => {
  Reflect.set(globalThis, "__POSTGUI_CONFIG__", {
    databases: [
      { title: "First", url: "http://localhost:3001" },
      { title: "Second", url: "http://localhost:3002" },
    ],
  });
});

interface Sent {
  method: string;
  url: string;
  body: unknown;
}

const originalFetch = globalThis.fetch;
let sent: Sent[];
let refreshed: number;
/** Answers the PATCH or DELETE that is in flight. */
let release: () => void;

beforeEach(() => {
  sent = [];
  refreshed = 0;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  // What the server holds. A write answers with the rows it wrote, as PostgREST does.
  const database: Record<string, TableRow[]> = {
    actor: [
      { actor_id: 1, first_name: "PENELOPE" },
      { actor_id: 2, first_name: "NICK" },
    ],
  };
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : new Request(input).url;
    const body: unknown =
      typeof init?.body === "string" ? JSON.parse(init.body) : null;
    const method = init?.method ?? "GET";
    sent.push({ method, url, body });
    if (method === "POST") {
      return new Response("[]");
    }
    await held;
    return writeRows(database, { method, url, body, prefer: null });
  };
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function actor(): DataTableProps {
  return {
    dbIndex: 0,
    table: "actor",
    columns: ["actor_id", "first_name"],
    data: [
      { actor_id: 1, first_name: "PENELOPE" },
      { actor_id: 2, first_name: "NICK" },
    ],
    url: "http://localhost:3001/actor?limit=25",
    dbPkInfo: [
      { table: "actor", primary_keys: ["actor_id"] },
      { table: "film", primary_keys: ["film_id"] },
    ],
    isLoggedIn: true,
    token: "test.jwt.token",
    userName: "admin@postgui.local",
    refreshRows: () => {
      refreshed += 1;
    },
  };
}

const FILMS: TableRow[] = [
  { film_id: 1, title: "ACADEMY DINOSAUR" },
  { film_id: 2, title: "ACE GOLDFINGER" },
];

/** The same grid once the user has opened another table, whose rows have the same ids. */
function film(before: DataTableProps): DataTableProps {
  return {
    ...before,
    table: "film",
    columns: ["film_id", "title"],
    data: FILMS,
    url: "http://localhost:3001/film?limit=25",
  };
}

function gridRow(rowId: string): HTMLElement {
  const found = screen
    .getAllByRole("row")
    .find((row) => row.getAttribute("data-id") === rowId);
  if (found === undefined) {
    throw new Error(`no row ${rowId}`);
  }
  return found;
}

function rowIds(): string[] {
  return screen
    .getAllByRole("row")
    .map((row) => row.getAttribute("data-id") ?? "")
    .filter((id) => id !== "");
}

function cellText(rowId: string, field: string): Nullable<string> {
  return (
    gridRow(rowId).querySelector(`[data-field="${field}"]`)?.textContent ?? null
  );
}

async function editCell(from: string, to: string): Promise<void> {
  fireEvent.doubleClick(screen.getByRole("gridcell", { name: from }));
  const input = await screen.findByDisplayValue(from);
  fireEvent.change(input, { target: { value: to } });
  fireEvent.keyDown(input, { key: "Enter" });
  await screen.findByRole("gridcell", { name: to });
}

function enableEditing(): void {
  fireEvent.click(screen.getByLabelText("Enable table edit feature"));
}

function submit(): void {
  fireEvent.click(screen.getByText("Submit"));
  fireEvent.click(screen.getByText("Are you sure?"));
}

/** Lets the held write finish, and waits until what follows from it is on screen. */
async function finish(): Promise<void> {
  await act(async () => {
    release();
    await waitFor(() => {
      expect(refreshed).toBe(1);
    });
  });
}

describe("a render by the parent that brings no new rows", () => {
  it("does not bring a deleted row back before the refresh has answered", async () => {
    const props = actor();
    const { rerender } = render(<DataTable {...props} />);
    enableEditing();
    fireEvent.click(within(gridRow('["2"]')).getByRole("checkbox"));
    submit();
    await finish();
    expect(rowIds()).toEqual(['["1"]']);

    rerender(<DataTable {...props} noDataText="Loading ..." />);
    expect(rowIds()).toEqual(['["1"]']);
  });

  it("does not separate a row from a pending edit of its primary key", async () => {
    const props = actor();
    const { rerender } = render(<DataTable {...props} />);
    enableEditing();
    await editCell("1", "77");

    rerender(<DataTable {...props} noDataText="Loading ..." />);
    expect(rowIds()).toEqual(['["1"]', '["2"]']);

    // The edit is filed under the row's id, so removing it can only put the old value back
    // while the two still agree.
    fireEvent.click(screen.getByLabelText("Delete"));
    expect(cellText('["1"]', "actor_id")).toBe("1");
  });
});

describe("opening another table before the write has answered", () => {
  async function editThenLeave(): Promise<void> {
    const props = actor();
    const { rerender } = render(<DataTable {...props} />);
    enableEditing();
    await editCell("PENELOPE", "PENNY");
    submit();
    rerender(<DataTable {...film(props)} />);
    await finish();
  }

  /** Deletes actor 2 and opens `film` before the answer. Film 2 has the same row id. */
  async function deleteThenLeave(): Promise<void> {
    const props = actor();
    const { rerender } = render(<DataTable {...props} />);
    enableEditing();
    fireEvent.click(within(gridRow('["2"]')).getByRole("checkbox"));
    submit();
    rerender(<DataTable {...film(props)} />);
    await finish();
  }

  /** What `EditCard` says about changes to any table while editing is off. */
  const warning = /Unsubmitted changes are detected/;

  it("audits an edit against the table it was made in", async () => {
    await editThenLeave();
    expect(sent[1]?.body).toMatchObject({ table_changed: "actor" });
  });

  it("does not leave the edit behind as unsubmitted", async () => {
    await editThenLeave();
    expect(screen.queryByText(warning)).toBeNull();
  });

  it("audits a delete against the table it was made in", async () => {
    await deleteThenLeave();
    expect(sent[1]?.body).toMatchObject({ table_changed: "actor" });
  });

  it("does not leave the delete behind as unsubmitted", async () => {
    await deleteThenLeave();
    expect(screen.queryByText(warning)).toBeNull();
  });

  it("does not take the deleted row's id out of the table now on screen", async () => {
    await deleteThenLeave();
    expect(rowIds()).toEqual(['["1"]', '["2"]']);
  });
});

it("audits in the database that was written to, when another is opened first", async () => {
  const props = actor();
  const { rerender } = render(<DataTable {...props} />);
  enableEditing();
  await editCell("PENELOPE", "PENNY");
  submit();
  rerender(<DataTable {...film(props)} dbIndex={1} />);
  await finish();

  expect(sent.map(({ method, url }) => `${method} ${url}`)).toEqual([
    "PATCH http://localhost:3001/actor?and=(actor_id.eq.1)",
    "POST http://localhost:3001/change_log",
  ]);
});
