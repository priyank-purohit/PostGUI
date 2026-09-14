import { render, screen } from "@testing-library/react";
import React from "react";

import type { PrimaryKeyEntry, TableRow } from "../api/schemas";
import { ACTOR_ROWS, PRIMARY_KEYS } from "../testUtils/postgrest";
import DataTable, { type DataTableProps } from "./DataTable";

const FILM_ACTOR_ROWS: TableRow[] = [
  { actor_id: 1, film_id: 23, last_update: "2024-01-01T00:00:00+00:00" },
  { actor_id: 12, film_id: 3, last_update: "2024-01-02T00:00:00+00:00" },
];

const props: DataTableProps = {
  dbIndex: 0,
  table: "actor",
  columns: ["actor_id", "first_name", "last_name"],
  data: ACTOR_ROWS,
  url: "http://localhost:3001/actor?limit=25",
  dbPkInfo: PRIMARY_KEYS,
  token: null,
};

/** The `data-id` @mui/x-data-grid stamps on each rendered row, in order. */
function renderedRowIds(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll("[role='row'][data-id]")).map(
    (row) => row.getAttribute("data-id") ?? ""
  );
}

it("renders column headers for the selected table", () => {
  render(<DataTable {...props} />);

  expect(screen.getAllByText("first_name").length).toBeGreaterThan(0);
  expect(screen.getAllByText("last_name").length).toBeGreaterThan(0);
});

it("renders the rows it was handed", () => {
  render(<DataTable {...props} />);

  expect(screen.getByText("PENELOPE")).toBeDefined();
  expect(screen.getByText("WAHLBERG")).toBeDefined();
});

/**
 * The row-keying regression, and the reason this file is worth its length.
 *
 * `react-table@6` needed an `_id` column, and `DataTable` built it inside
 * `getDerivedStateFromProps` from **`state.tablePrimaryKeys`** -- the pre-update value --
 * while looking the *next* key list up against `state.table`, also pre-update. Batch 4
 * documented the consequence rather than changing it mid-upgrade. Against the old
 * component this exact sequence produced:
 *
 *     mount on actor          tablePrimaryKeys ["actor_id"]  ids [[], []]
 *     switch to film_actor    tablePrimaryKeys ["actor_id"]  ids [[1], [12]]
 *
 * -- every row on `actor` sharing the id `[]`, and `film_actor`'s composite rows keyed by
 * `actor_id` alone, which collides as soon as one actor appears in two films. The grid
 * derives its ids from `props.dbPkInfo` and `props.table` in the same pass as the rows
 * now, so neither can lag by a render.
 */
it("keys rows from the current table's primary keys, on mount and across a switch", () => {
  const { container, rerender } = render(<DataTable {...props} />);

  // Single-column key: one value per row, and the two rows differ.
  expect(renderedRowIds(container)).toEqual(['["1"]', '["2"]']);

  rerender(
    <DataTable
      {...props}
      table="film_actor"
      columns={["actor_id", "film_id", "last_update"]}
      data={FILM_ACTOR_ROWS}
    />
  );

  // Composite key: both columns, in the order the database reports them, and
  // ("1","23") does not collide with ("12","3").
  expect(renderedRowIds(container)).toEqual(['["1","23"]', '["12","3"]']);
});

/**
 * A table the database reports no primary key for is read-only -- `EditCard` refuses to
 * mount without one -- but the grid still has to give every row a distinct id or it
 * renders nothing. This is the `sales_by_store`-style view case.
 */
it("falls back to row position when the table has no primary key", () => {
  const noKeys: PrimaryKeyEntry[] = [];
  const { container } = render(<DataTable {...props} dbPkInfo={noKeys} />);

  expect(renderedRowIds(container)).toEqual(["#0", "#1"]);
  expect(screen.queryByText("Edit Table Contents")).toBeNull();
});

/**
 * Cells are read-only until the edit feature is switched on, which only happens through
 * `EditCard` and only when logged in. The grid marks an editable cell in the DOM, so
 * "not editable" is checkable without driving a keyboard.
 */
it("renders read-only cells until the edit feature is enabled", () => {
  const { container } = render(<DataTable {...props} />);

  expect(
    container.querySelectorAll('[role="gridcell"][data-colindex]').length
  ).toBeGreaterThan(0);
  expect(container.querySelectorAll(".postgui-cell--editable").length).toBe(0);
});
