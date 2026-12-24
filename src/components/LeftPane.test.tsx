import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";

import { queryClient } from "../api/queries";
import { LeftPane } from "./LeftPane";

const noop = () => undefined;

/**
 * `LeftPane` contains `DbSchema`, which reads the database with `useQuery` since batch 4
 * and therefore needs the provider `App.tsx` mounts. Rendering it bare fails with
 * "No QueryClient set, use QueryClientProvider to set one".
 */
function renderLeftPane(extra: { leftPaneVisibility?: boolean } = {}) {
  return render(
    <QueryClientProvider client={queryClient}>
      <LeftPane {...props} {...extra} />
    </QueryClientProvider>
  );
}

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
  renderLeftPane();

  // DbPicker labels its list item "Database"; the subtitle is the title of
  // databases[0] in src/data/config.json.
  expect(screen.getAllByText("Database").length).toBeGreaterThan(0);
  expect(screen.getAllByText("DVD Rentals").length).toBeGreaterThan(0);
});

it("names the picker after the database it shows", () => {
  renderLeftPane();

  // It carried `aria-label="Database"`, which replaces the text inside a button rather than
  // adding to it, so a screen reader was never told which database is selected.
  expect(
    screen.getByRole("button", { name: "Database DVD Rentals" })
  ).toBeDefined();
});

it("stays mounted when collapsed", () => {
  const { container } = renderLeftPane({ leftPaneVisibility: false });

  // Collapsing is a pure style change, so the subtree is still there.
  expect(container.firstChild).not.toBeNull();
  expect(screen.getAllByText("Database").length).toBeGreaterThan(0);
});
