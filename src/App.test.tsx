import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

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
    "CanaryComponent"
  );
  expect(offendingComponents()).toEqual(["CanaryComponent"]);
  resetLifecycleWarnings();
});

/**
 * What the theme in `App.tsx` pins, read back as computed style.
 *
 * An upgrade can undo any of these without a word. MUI ignores a `styleOverrides` key it no
 * longer has, Vite does not type-check, and a changed default is not an error anywhere. MUI
 * 9 did both: it dropped the two keys behind the colours and narrowed the icon column. The
 * colours are also covered by `e2e/a11y.spec.ts`, which needs a database; the icon column
 * is covered by nothing else.
 *
 * jsdom applies emotion's stylesheet, so these read what the cascade resolved to rather
 * than what the theme object says.
 */
describe("the theme still reaches the components it pins", () => {
  /** `pink.A700`, 5.79:1 on white. MUI's own choice, `pink.A400`, is 4.18:1 and fails AA. */
  const SECONDARY_DARK = "rgb(197, 17, 98)";

  it("draws an outlined secondary Chip in secondary.dark", async () => {
    await renderApp();

    const label = await screen.findByText(/^Displaying /);
    const chip = label.closest(".MuiChip-root");
    if (chip === null) {
      throw new Error("The row count is not in a Chip any more.");
    }
    expect(getComputedStyle(chip).color).toBe(SECONDARY_DARK);
  });

  it("draws a secondary text Button in secondary.dark", async () => {
    await renderApp();
    fireEvent.click(screen.getByRole("button", { name: "Login" }));

    const submit = within(await screen.findByRole("dialog")).getByRole(
      "button",
      { name: "Login" }
    );
    expect(getComputedStyle(submit).color).toBe(SECONDARY_DARK);
  });

  it("keeps the schema tree's icon column 56px wide", async () => {
    const { container } = await renderApp();
    await screen.findAllByText("actor");

    const widths = [...container.querySelectorAll(".MuiListItemIcon-root")].map(
      (icon) => getComputedStyle(icon).minWidth
    );
    expect(widths.length).toBeGreaterThan(0);
    expect(new Set(widths)).toEqual(new Set(["56px"]));
  });
});
