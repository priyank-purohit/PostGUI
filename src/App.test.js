import { render, screen } from "@testing-library/react";
import React from "react";

// Was `import App from "./App"` -- a path that has never existed. The file is
// `src/components/App.tsx`, so this test threw "Cannot find module" on every run
// since it was written, and nothing noticed because nothing ran it.
import App from "./components/App";
import {
  offendingComponents,
  sawLifecycleWarning,
} from "./testUtils/lifecycleWarnings";

it("renders without crashing", () => {
  render(<App />);
});

it("renders the three-pane shell", () => {
  const { container } = render(<App />);

  // Navigation, LeftPane and RightPane all mounted.
  expect(container.querySelector(".bodyDiv")).not.toBeNull();
  expect(screen.getAllByText("Query Builder").length).toBeGreaterThan(0);
});

/**
 * Batch 4's finish line, asserted.
 *
 * Before it, React named ten components in this warning: `DataTable`, `DbSchema`,
 * `Downloads`, `FeatureDiscoveryPrompt`, `HistoryPane`, `Navigation`, `RightPane`,
 * `RightPaneChips` -- plus `ReactTable2` and `ReactTablePagination2`. (`EditCard` and
 * `NewRow`'s `ResponsiveDialog` made twelve, but only once logged in, which is why the
 * batch brief's list was two short.)
 *
 * The eight application components moved to `getDerivedStateFromProps` or
 * `componentDidUpdate`. The two that remain are inside `react-table@6` and cannot be
 * fixed from this repository; batch 6 replaces the dependency with
 * `@mui/x-data-grid`, and this assertion is what should then go to an empty list.
 */
it("names only react-table in React's legacy-lifecycle warning", () => {
  render(<App />);

  // Guard against the assertion below passing because nothing warned at all -- if the
  // capture ever stops working, an empty list would look like success.
  expect(sawLifecycleWarning()).toBe(true);
  // Vitest reports `ReactTable`; the browser reports `ReactTable2`, because Vite's
  // dependency pre-bundling renames the class to avoid a collision. Same component.
  const names = offendingComponents().map((name) => name.replace(/\d+$/, ""));
  expect(names).toEqual(["ReactTable", "ReactTablePagination"]);
});
