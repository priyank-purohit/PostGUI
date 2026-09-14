import { render, screen } from "@testing-library/react";
import React from "react";

// Was `import App from "./App"` -- a path that has never existed. The file is
// `src/components/App.tsx`, so this test threw "Cannot find module" on every run
// since it was written, and nothing noticed because nothing ran it.
import App from "./components/App";
import {
  offendingComponents,
  resetLifecycleWarnings,
} from "./testUtils/lifecycleWarnings";

/**
 * Renders the application and waits for the router to put the shell on screen.
 *
 * Batch 9 added the `await`. `RouterProvider` resolves the first match after mount
 * rather than during it, so a synchronous `render(<App/>)` returns an empty container --
 * which would have made the lifecycle assertion below pass for the wrong reason, by
 * measuring a tree that had not been built yet. `findByText` fails loudly instead if the
 * shell never arrives.
 */
async function renderApp() {
  const rendered = render(<App />);
  await screen.findByText("Query Builder");
  return rendered;
}

it("renders without crashing", async () => {
  await renderApp();
});

it("renders the three-pane shell", async () => {
  const { container } = await renderApp();

  // Navigation, LeftPane and RightPane all mounted.
  expect(container.querySelector(".bodyDiv")).not.toBeNull();
  expect(screen.getAllByText("Query Builder").length).toBeGreaterThan(0);
});

/**
 * Batch 6's finish line, asserted: **nothing** uses a legacy lifecycle any more.
 *
 * The history of this list is the history of the programme. Before batch 4 React named
 * ten components here -- `DataTable`, `DbSchema`, `Downloads`, `FeatureDiscoveryPrompt`,
 * `HistoryPane`, `Navigation`, `RightPane`, `RightPaneChips`, plus `ReactTable2` and
 * `ReactTablePagination2` from inside `react-table@6`. (`EditCard` and `NewRow`'s
 * `ResponsiveDialog` made twelve, but only once logged in, which is why the batch-4
 * brief's list was two short.) Batch 4 moved the eight application components to
 * `getDerivedStateFromProps` or `componentDidUpdate` and left the two it did not own.
 * Batch 6 removed the dependency those two live in, so the list is empty.
 *
 * An empty list is also what a broken capture produces, so the canary below proves the
 * reading rather than assuming it. Reintroduce `componentWillReceiveProps` anywhere and
 * this fails by name.
 */
it("names no component in React's legacy-lifecycle warning", async () => {
  await renderApp();

  expect(offendingComponents()).toEqual([]);

  // The canary: React's own message shape, fed straight to the capture. If this stops
  // being recorded, the assertion above has stopped meaning anything.
  console.warn(
    "Warning: componentWillReceiveProps has been renamed, and is not recommended for use." +
      "\n\nPlease update the following components: %s",
    "CanaryComponent",
  );
  expect(offendingComponents()).toEqual(["CanaryComponent"]);
  resetLifecycleWarnings();
});
