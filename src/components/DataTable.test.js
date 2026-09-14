import { render, screen } from "@testing-library/react";
import React from "react";

import DataTable from "./DataTable.js";
import { ACTOR_ROWS, PRIMARY_KEYS } from "../testUtils/postgrest";

const noop = () => undefined;

const props = {
  dbIndex: 0,
  table: "actor",
  columns: ["actor_id", "first_name", "last_name"],
  visibleColumns: ["actor_id", "first_name", "last_name"],
  data: ACTOR_ROWS,
  url: "http://localhost:3001/actor?limit=25",
  dbPkInfo: PRIMARY_KEYS,
  token: null,
  rows: ACTOR_ROWS.length,
  publicDBStatus: "read",
  changeVisibleColumns: noop,
};

it("renders column headers for the selected table", () => {
  render(<DataTable {...props} />);

  expect(screen.getAllByText("first_name").length).toBeGreaterThan(0);
  expect(screen.getAllByText("last_name").length).toBeGreaterThan(0);
});

it("renders the rows it was handed", () => {
  // react-table@6 only fills rows from props via componentWillReceiveProps, so the
  // second render is what puts data on screen. Rendering twice is the smoke test.
  const { rerender } = render(<DataTable {...props} data={[]} />);
  rerender(<DataTable {...props} />);

  expect(screen.getByText("PENELOPE")).toBeDefined();
  expect(screen.getByText("WAHLBERG")).toBeDefined();
});
