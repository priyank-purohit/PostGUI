/**
 * `RightPane`: the two render smoke tests it has always had, plus the one it never had.
 *
 * ## The guard this file exists to pin
 *
 * The 2019 component read its props into `this.state` and used `componentDidUpdate` to
 * notice changes. Batch 4 converted it from `componentWillReceiveProps` and had to add
 * `if (prevProps === this.props) return;`, because the two lifecycles do not fire on the
 * same schedule: the old one ran only when the *parent* re-rendered, the new one also
 * runs after this component's own `setState`. Without the guard, any `setState` here --
 * a row-limit keystroke, the exact-count checkbox, pressing Submit -- re-entered
 * `componentDidUpdate`, which called `setState` again, forever. React's update-depth
 * guard never catches that, because no render loop is involved; the symptom was a test
 * run that simply never returned.
 *
 * **Nothing pinned it.** The batch-7 brief says the guard is pinned by a test that fails
 * with `expected 50 to be less than or equal to 4` -- that is `DbSchema.test.tsx`'s
 * "selecting the first table settles", and it renders `DbSchema`. `RightPane.test.js`
 * rendered this component once with static props and asserted on two strings, which
 * cannot see a loop that needs a state change to start.
 *
 * So the guard's replacement gets a test. In a function component the guard is the
 * dependency array -- an effect runs when a *named* value changes, not when something
 * changed -- and the two properties worth asserting are the two the old guard bought:
 * a state change of this component's own does not re-read rows, and a re-render caused
 * by the parent reacting to this component (which is exactly what `addToHistory` does)
 * does not either.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import React, { StrictMode, useState } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { queryClient } from "../api/queries";
import { OPENAPI } from "../testUtils/postgrest";
import { RightPane, type RightPaneProps } from "./RightPane";
import type { Query } from "../utils/queryRules";

const noop = () => undefined;

const props: RightPaneProps = {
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
  isLoggedIn: false,
  token: null,
  userName: "Unknown username",
  publicDBStatus: "read",
  changeRules: noop,
  addToHistory: noop,
};

function renderPane(node: React.ReactElement) {
  return render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>{node}</QueryClientProvider>
    </StrictMode>,
  );
}

/**
 * Counts the row reads that reach the network, by wrapping the fake PostgREST
 * `src/setupTests.js` has already installed. Row reads are the observable end of every
 * loop this component could fall into.
 */
function trackRowReads(): Array<string> {
  const urls: Array<string> = [];
  const inner = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    if (/\/actor/.test(url)) {
      urls.push(url);
    }
    return inner(input, init);
  };
  return urls;
}

let restoreFetch: typeof globalThis.fetch;

beforeEach(() => {
  restoreFetch = globalThis.fetch;
  queryClient.clear();
});

afterEach(() => {
  globalThis.fetch = restoreFetch;
});

describe("rendering", () => {
  it("renders the query builder pane", () => {
    renderPane(<RightPane {...props} />);

    expect(screen.getByText("Query Builder")).toBeDefined();
    // "Options" also appears in the Downloads pane that DataTable renders below.
    expect(screen.getAllByText("Options").length).toBeGreaterThan(0);
  });

  it("renders the selected table name and row-limit control", () => {
    renderPane(<RightPane {...props} />);

    expect(screen.getAllByText("actor").length).toBeGreaterThan(0);
    // Regex, not an exact string: MUI appends a "*" to the label of a required field.
    expect(screen.getByLabelText(/Row-limit/)).toBeDefined();
  });

  it("offers the selected table's columns to the builder", async () => {
    const { container } = renderPane(<RightPane {...props} />);

    fireEvent.click(screen.getByText("Add rule"));

    // Scoped to the builder: the grid below renders an `actor_id` column header too.
    // The Material adapter's field selector is a MUI `Select`, so what is in the DOM
    // before it is opened is the *selected* option's text -- which is the head of the
    // list `getQueryFields` produced.
    await waitFor(() => {
      const rule = container.querySelector(".rule");
      expect(rule).not.toBeNull();
      expect(rule?.querySelector(".rule-fields")?.textContent).toContain(
        "actor_id",
      );
      expect(rule?.querySelector(".rule-operators")?.textContent).toContain("=");
      expect(rule?.querySelector(".rule-value")).not.toBeNull();
    });
  });
});

describe("the re-render guard", () => {
  it("reads the rows of the selected table once on mount", async () => {
    const reads = trackRowReads();
    renderPane(<RightPane {...props} />);

    await waitFor(() => {
      expect(reads.length).toBeGreaterThan(0);
    });
    await new Promise((resolve) => setTimeout(resolve, 50));

    // StrictMode mounts, unmounts and mounts again, so the effect runs twice; the two
    // reads share a cache key and the second joins the first. Either way this is a small
    // constant, not a number that keeps climbing.
    expect(reads.length).toBeLessThanOrEqual(2);
    expect(reads[0]).toContain("/actor?limit=10");
  });

  it("does not re-read rows when its own state changes", async () => {
    const reads = trackRowReads();
    renderPane(<RightPane {...props} />);

    await waitFor(() => {
      expect(reads.length).toBeGreaterThan(0);
    });
    const afterMount = reads.length;

    // Three state changes of the kind that re-entered `componentDidUpdate`.
    fireEvent.change(screen.getByLabelText(/Row-limit/), {
      target: { value: "50" },
    });
    fireEvent.click(screen.getByLabelText("Get exact row count"));
    fireEvent.click(screen.getByText("Add rule"));

    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(reads.length).toBe(afterMount);
  });

  it("settles when the parent re-renders in response to a submitted query", async () => {
    const reads = trackRowReads();

    // `App` is this shape: `addToHistory` writes to its own state, which hands
    // `RightPane` a fresh props object. Under the old code that was a parent render, so
    // `componentDidUpdate` ran -- and the version of it without the guard then called
    // `setState`, which ran it again.
    function Parent(): React.ReactElement {
      const [history, setHistory] = useState<Array<[string, Nullable<Query>]>>(
        [],
      );
      return (
        <>
          <RightPane
            {...props}
            addToHistory={(url, rules) => {
              setHistory((entries) => [...entries, [url, rules]]);
            }}
          />
          <span data-testid="history-length">{history.length}</span>
        </>
      );
    }

    renderPane(<Parent />);
    await waitFor(() => {
      expect(reads.length).toBeGreaterThan(0);
    });
    const afterMount = reads.length;

    // Submit with an empty builder: no filters, one read, one history entry. The
    // button inside the wrapper, not the wrapper itself -- the wrapper's own click
    // handler is the Cancel affordance.
    const submit = screen.getByTitle("Run Query").querySelector("button");
    if (submit === null) {
      throw new Error("no Submit button inside the Run Query wrapper");
    }
    fireEvent.click(submit);
    await waitFor(() => {
      expect(screen.getByTestId("history-length").textContent).not.toBe("0");
    });
    await new Promise((resolve) => setTimeout(resolve, 150));

    // One submission, one extra read -- not a cascade, and not a second submission
    // triggered by the parent's re-render.
    expect(reads.length).toBe(afterMount + 1);
    expect(screen.getByTestId("history-length").textContent).toBe("1");
    expect(reads[reads.length - 1]).toContain("limit=25");
  });
});

describe("loading a saved query", () => {
  it("loads one whose columns all exist in the current table", async () => {
    let cleared = false;
    const saved: Query = {
      combinator: "and",
      rules: [{ field: "first_name", operator: "contains", value: "PE" }],
    };

    renderPane(
      <RightPane
        {...props}
        rulesFromHistoryPane={saved}
        changeRules={() => {
          cleared = true;
        }}
      />,
    );

    await waitFor(() => {
      expect(cleared).toBe(true);
    });
    expect(screen.getByDisplayValue("PE")).toBeDefined();
  });

  it("leaves one naming a column of another table pending", async () => {
    let cleared = false;
    const saved: Query = {
      combinator: "and",
      rules: [{ field: "film_id", operator: "=", value: "1" }],
    };

    renderPane(
      <RightPane
        {...props}
        rulesFromHistoryPane={saved}
        changeRules={() => {
          cleared = true;
        }}
      />,
    );

    await new Promise((resolve) => setTimeout(resolve, 100));

    // Not acknowledged, so it is still waiting for `changeTable` to bring the columns
    // it names -- which is what the 2019 comment meant by "commenting this out ensures
    // the item loads everytime".
    expect(cleared).toBe(false);
    expect(screen.queryByDisplayValue("1")).toBeNull();
  });

  it("converts a query saved by jQuery-QueryBuilder", async () => {
    let cleared = false;
    // Read out of `localStorage.localHistory` on the running application before the
    // migration. The prop is typed `unknown` precisely because this is what can arrive.
    const legacy = {
      condition: "AND",
      not: false,
      valid: true,
      rules: [
        {
          id: "first_name",
          field: "first_name",
          type: "string",
          input: "text",
          operator: "equal",
          value: "PENELOPE",
        },
      ],
    };

    renderPane(
      <RightPane
        {...props}
        rulesFromHistoryPane={legacy}
        changeRules={() => {
          cleared = true;
        }}
      />,
    );

    await waitFor(() => {
      expect(cleared).toBe(true);
    });
    expect(screen.getByDisplayValue("PENELOPE")).toBeDefined();
  });
});
