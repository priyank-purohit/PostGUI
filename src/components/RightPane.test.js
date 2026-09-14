import { render, screen } from "@testing-library/react";
import React from "react";

import RightPane from "./RightPane.js";
import { OPENAPI } from "../testUtils/postgrest";

const noop = () => undefined;

const props = {
  dbIndex: 0,
  table: "actor",
  columns: ["actor_id", "first_name", "last_name"],
  visibleColumns: ["actor_id", "first_name", "last_name"],
  leftPaneVisibility: true,
  dbSchemaDefinitions: OPENAPI.definitions,
  dbPkInfo: null,
  rulesFromHistoryPane: null,
  rowLimit: 25,
  exactCount: false,
  token: null,
  searchTerm: "",
  changeRules: noop,
  addToHistory: noop,
  publicDBStatus: "read",
};

it("renders the query builder pane", () => {
  render(<RightPane {...props} />);

  expect(screen.getByText("Query Builder")).toBeDefined();
  // "Options" also appears in the Downloads pane that DataTable renders below.
  expect(screen.getAllByText("Options").length).toBeGreaterThan(0);
});

it("renders the selected table name and row-limit control", () => {
  render(<RightPane {...props} />);

  expect(screen.getAllByText("actor").length).toBeGreaterThan(0);
  // Regex, not an exact string: MUI appends a "*" to the label of a required field.
  expect(screen.getByLabelText(/Row-limit/)).toBeDefined();
});
