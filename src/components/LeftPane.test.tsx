import { render, screen } from "@testing-library/react";
import React from "react";

import { LeftPane } from "./LeftPane";

const noop = () => undefined;

const props = {
  leftPaneVisibility: true,
  dbIndex: 0,
  table: "",
  searchTerm: "",
  token: null,
  changeSearchTerm: noop,
  changeDbIndex: noop,
  changeTable: noop,
  changeColumns: noop,
  changeDbSchemaDefinitions: noop,
  changeDbPkInfo: noop,
  changeVisibleColumns: noop,
  publicDBStatus: "read",
};

it("renders the database picker", () => {
  render(<LeftPane {...props} />);

  // DbPicker labels its list item "Database"; the subtitle is the title of
  // databases[0] in src/data/config.json.
  expect(screen.getAllByText("Database").length).toBeGreaterThan(0);
  expect(screen.getAllByText("DVD Rentals").length).toBeGreaterThan(0);
});

it("stays mounted when collapsed", () => {
  const { container } = render(<LeftPane {...props} leftPaneVisibility={false} />);

  // Collapsing is a pure style change, so the subtree is still there.
  expect(container.firstChild).not.toBeNull();
  expect(screen.getAllByText("Database").length).toBeGreaterThan(0);
});
