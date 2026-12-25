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
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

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
  urlQuery: null,
  rowLimit: 25,
  // The state the URL expresses by silence: a table opened from the schema tree, which
  // shows ten rows. Every test that submits or deep-links turns it off.
  preview: true,
  exactCount: false,
  isLoggedIn: false,
  token: null,
  userName: "Unknown username",
  publicDBStatus: "read",
  onSubmit: noop,
};

function renderPane(node: React.ReactElement) {
  return render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>{node}</QueryClientProvider>
    </StrictMode>
  );
}

/**
 * The shape `Screen` is: Submit does not fetch, it changes the address, and the address
 * comes back down as props.
 *
 * This is the parent re-render the old `componentDidUpdate` guard existed to survive --
 * `addToHistory` used to be what made the parent render; now it is the navigation. The
 * property being asserted is the same one: one press, one read.
 */
function RoutedParent(): React.ReactElement {
  const [view, setView] =
    useState<
      Nullable<{
        query: Nullable<Query>;
        rowLimit: number;
        exactCount: boolean;
      }>
    >(null);
  return (
    <>
      <RightPane
        {...props}
        urlQuery={view?.query ?? null}
        preview={view === null}
        rowLimit={view?.rowLimit ?? props.rowLimit}
        exactCount={view?.exactCount ?? false}
        onSubmit={(query, rowLimit, exactCount) => {
          setView({ query, rowLimit, exactCount });
        }}
      />
      <span data-testid="submits">{view === null ? "0" : "1"}</span>
    </>
  );
}

/**
 * Counts the row reads that reach the network, by wrapping the fake PostgREST
 * `src/setupTests.ts` has already installed. Row reads are the observable end of every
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

// The builder is a lazy chunk, and on a busy machine loading it for the first time takes
// longer than the second `findBy` waits.
beforeAll(async () => {
  await import("./QueryBuilderPane");
});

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
    // "Options" also appears in the Downloads pane that DataTable renders below -- when
    // its chunk has landed, which on this synchronous assertion it has not.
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

    // `findBy`, not `getBy`: batch 11 put the builder behind a `lazy()` boundary, so it
    // arrives a microtask after the pane rather than with it. Nothing else about the
    // assertion changed -- the wait is for the chunk, not for the behaviour.
    fireEvent.click(await screen.findByText("Add rule"));

    // Scoped to the builder: the grid below renders an `actor_id` column header too.
    // The Material adapter's field selector is a MUI `Select`, so what is in the DOM
    // before it is opened is the *selected* option's text -- which is the head of the
    // list `getQueryFields` produced.
    await waitFor(() => {
      const rule = container.querySelector(".rule");
      expect(rule).not.toBeNull();
      expect(rule?.querySelector(".rule-fields")?.textContent).toContain(
        "actor_id"
      );
      expect(rule?.querySelector(".rule-operators")?.textContent).toContain(
        "="
      );
      expect(rule?.querySelector(".rule-value")).not.toBeNull();
    });
  });
});

/**
 * The columns arrive after the page is drawn, and the builder starts again when they do. A
 * rule added before that had no column to choose from, and then disappeared.
 */
describe("before the table's columns are known", () => {
  const addRule = async (): Promise<HTMLElement> =>
    screen.findByRole("button", { name: "Add rule" });

  it("keeps the builder still, and lets go of it when they arrive", async () => {
    const { rerender } = renderPane(
      <RightPane {...props} columns={[]} visibleColumns={[]} />
    );
    expect((await addRule()).hasAttribute("disabled")).toBe(true);

    rerender(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <RightPane {...props} />
        </QueryClientProvider>
      </StrictMode>
    );
    expect((await addRule()).hasAttribute("disabled")).toBe(false);
  });

  it("does not offer to save rows that have not arrived, or that never did", async () => {
    let answer: (response: Response) => void = () => undefined;
    const inner = globalThis.fetch;
    globalThis.fetch = (input, init) =>
      /\/actor/.test(typeof input === "string" ? input : "")
        ? new Promise<Response>((resolve) => {
            answer = resolve;
          })
        : inner(input, init);
    renderPane(<RightPane {...props} />);
    const download = await screen.findByRole("button", { name: "Download" });
    const waits = (): string | null => download.getAttribute("aria-disabled");
    expect(waits()).toBe("true");

    answer(new Response("{}", { status: 500 }));
    await screen.findByText("Query error");
    expect(waits()).toBe("true");
  });

  it("keeps it still while there is no list of tables at all", async () => {
    renderPane(<RightPane {...props} dbSchemaDefinitions={null} />);
    expect((await addRule()).hasAttribute("disabled")).toBe(true);
  });
});

describe("the row count", () => {
  /** Answers every row read with these rows and this `Content-Range`. */
  function answerWith(rows: Array<object>, contentRange: string): void {
    const inner = globalThis.fetch;
    globalThis.fetch = (input, init) =>
      typeof input === "string" && /\/actor/.test(input)
        ? Promise.resolve(
            new Response(JSON.stringify(rows), {
              headers: { "content-range": contentRange },
            })
          )
        : inner(input, init);
  }
  const rows = [{ actor_id: 1 }, { actor_id: 2 }];

  it("marks an estimated total as one", async () => {
    answerWith(rows, "0-1/1043");
    renderPane(<RightPane {...props} />);

    expect(
      await screen.findByText("Displaying 2 of ~1,043 rows")
    ).toBeDefined();
  });

  it("states a total that was counted", async () => {
    answerWith(rows, "0-1/1043");
    renderPane(<RightPane {...props} preview={false} exactCount={true} />);

    expect(await screen.findByText("Displaying 2 of 1,043 rows")).toBeDefined();
  });

  // What PostgREST answers when nothing matches: no range, and an estimate that is never
  // below 1 or a count of 0.
  it.each(["*/1", "*/0", "*/*"])(
    "says 0 rows when nothing matches (%s)",
    async (contentRange) => {
      answerWith([], contentRange);
      const { container } = renderPane(<RightPane {...props} />);

      // The chip already says 0 before the answer, so wait for the answer.
      await waitFor(() => {
        expect(queryClient.isFetching()).toBe(0);
        expect(queryClient.getQueryCache().getAll()).not.toHaveLength(0);
      });
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(container.textContent).toContain("Displaying 0 rows");
      expect(container.textContent).not.toContain("NaN");
    }
  );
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
    // See the note on the builder's `lazy()` boundary above.
    fireEvent.click(await screen.findByText("Add rule"));

    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(reads.length).toBe(afterMount);
  });

  it("settles when the parent re-renders in response to a submitted query", async () => {
    const reads = trackRowReads();

    renderPane(<RoutedParent />);
    await waitFor(() => {
      expect(reads.length).toBeGreaterThan(0);
    });
    const afterMount = reads.length;

    // Submit with an empty builder: no filters, one navigation, one read.
    fireEvent.click(runButton());
    await waitFor(() => {
      expect(screen.getByTestId("submits").textContent).toBe("1");
    });
    await new Promise((resolve) => setTimeout(resolve, 150));

    // One submission, one extra read -- not a cascade, and not a second submission
    // triggered by the parent's re-render.
    expect(reads.length).toBe(afterMount + 1);
    expect(reads[reads.length - 1]).toContain("limit=25");
  });
});

/** The button inside the wrapper, whatever it is called at the moment. */
function runButton(): HTMLElement {
  const button = screen.getByTitle("Run Query").querySelector("button");
  if (button === null) {
    throw new Error("no Submit button inside the Run Query wrapper");
  }
  return button;
}

describe("running the query that is already in the address", () => {
  it("asks the database again, once for each press", async () => {
    const reads = trackRowReads();
    renderPane(<RightPane {...props} preview={false} />);
    await screen.findByLabelText("Query succeeded. Run query again");
    const before = reads.length;

    fireEvent.click(runButton());
    await waitFor(() => {
      expect(reads).toHaveLength(before + 1);
    });
    fireEvent.click(runButton());
    await waitFor(() => {
      expect(reads).toHaveLength(before + 2);
    });
    expect(new Set(reads).size).toBe(1);
  });

  it("starts over when it is pressed while the query is running", async () => {
    const inner = globalThis.fetch;
    const reads: Array<AbortSignal | null | undefined> = [];
    globalThis.fetch = (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (!url.includes("/actor")) {
        return inner(input, init);
      }
      reads.push(init?.signal);
      // The first answer never comes, except as the end of a request that was given up.
      return reads.length > 1
        ? inner(input, init)
        : new Promise((_, reject) => {
            init?.signal?.addEventListener("abort", () => {
              reject(new DOMException("Aborted", "AbortError"));
            });
          });
    };
    render(
      <QueryClientProvider client={queryClient}>
        <RightPane {...props} preview={false} />
      </QueryClientProvider>
    );
    await screen.findByLabelText("Running query");

    fireEvent.click(runButton());

    expect(await screen.findByText("PENELOPE")).toBeDefined();
    expect(reads).toHaveLength(2);
    expect(reads[0]?.aborted).toBe(true);
    expect(await screen.findByLabelText(/^Query succeeded/)).toBeDefined();
  });
});

describe("rules that have not been run yet", () => {
  /** Adds a rule on the first column and types into it, without running it. */
  async function typeRule(value: string): Promise<void> {
    fireEvent.click(await screen.findByText("Add rule"));
    fireEvent.change(await screen.findByLabelText("Value"), {
      target: { value },
    });
    expect(screen.getByDisplayValue(value)).toBeDefined();
  }

  const pane = (changed: Partial<RightPaneProps>): React.ReactElement => (
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <RightPane {...props} {...changed} />
      </QueryClientProvider>
    </StrictMode>
  );

  /** What a login changes: the session, and a list of columns that is read again. */
  const loggedIn = (): Partial<RightPaneProps> => ({
    isLoggedIn: true,
    token: "test.jwt.token",
    columns: [...props.columns],
    visibleColumns: [...props.visibleColumns],
  });

  it("are still there after a login", async () => {
    const { rerender } = render(pane({}));
    await typeRule("42");
    rerender(pane(loggedIn()));
    expect(screen.getByDisplayValue("42")).toBeDefined();
  });

  it("are still there after a login when they change a query that was run", async () => {
    const urlQuery: Query = {
      combinator: "and",
      rules: [{ field: "first_name", operator: "=", value: "PENELOPE" }],
    };
    const { rerender } = render(pane({ urlQuery, preview: false }));
    const box = await screen.findByDisplayValue("PENELOPE");
    fireEvent.change(box, { target: { value: "NICK" } });
    rerender(pane({ urlQuery, preview: false, ...loggedIn() }));
    expect(screen.getByDisplayValue("NICK")).toBeDefined();
  });

  it("go when another table, or the same one in another database, is opened", async () => {
    const { rerender } = render(pane({}));
    await typeRule("42");
    rerender(pane({ table: "film" }));
    expect(screen.queryByDisplayValue("42")).toBeNull();

    rerender(pane({}));
    await typeRule("43");
    rerender(pane({ dbIndex: 1 }));
    expect(screen.queryByDisplayValue("43")).toBeNull();
  });

  it("go when they name a column the table no longer has", async () => {
    const { rerender } = render(pane({}));
    await typeRule("42");
    rerender(pane({ columns: ["first_name"], visibleColumns: ["first_name"] }));
    expect(screen.queryByDisplayValue("42")).toBeNull();
  });
});

describe("the address bar", () => {
  it("runs the query a link carries, on mount", async () => {
    const reads = trackRowReads();
    renderPane(
      <RightPane
        {...props}
        preview={false}
        urlQuery={{
          combinator: "and",
          rules: [{ field: "first_name", operator: "=", value: "PENELOPE" }],
        }}
      />
    );

    await waitFor(() => {
      expect(reads.length).toBeGreaterThan(0);
    });
    expect(reads[0]).toContain("/actor?and=(first_name.eq.PENELOPE)&limit=25");
    // And it is in the builder, not just in the request.
    expect(screen.getByDisplayValue("PENELOPE")).toBeDefined();
  });

  it("keeps the same value box while a filter from a link is edited", async () => {
    renderPane(
      <RightPane
        {...props}
        preview={false}
        urlQuery={{
          combinator: "and",
          rules: [
            {
              combinator: "or",
              rules: [
                { field: "first_name", operator: "=", value: "PENELOPE" },
              ],
            },
          ],
        }}
      />
    );
    const box = await screen.findByDisplayValue("PENELOPE");
    box.focus();

    // A new box in its place would not have the focus, and the next key would go nowhere.
    for (const value of ["P", "PE", "PEN"]) {
      fireEvent.change(box, { target: { value } });
      expect(screen.getByDisplayValue(value)).toBe(box);
      expect(document.activeElement).toBe(box);
    }
  });

  it("previews rather than guessing while the table's columns are still loading", async () => {
    const reads = trackRowReads();
    renderPane(
      <RightPane
        {...props}
        columns={[]}
        visibleColumns={[]}
        preview={false}
        urlQuery={{
          combinator: "and",
          rules: [{ field: "first_name", operator: "=", value: "PENELOPE" }],
        }}
      />
    );

    await waitFor(() => {
      expect(reads.length).toBeGreaterThan(0);
    });
    expect(reads[0]).toContain("/actor?limit=10");
    expect(screen.queryByDisplayValue("PENELOPE")).toBeNull();
  });

  it("asks for nothing at all when the address names a table this database has not got", async () => {
    const reads = trackRowReads();
    renderPane(<RightPane {...props} table="nosuchtable" />);

    await new Promise((resolve) => setTimeout(resolve, 100));

    // `Screen` says what happened; a request that is certain to 404 adds nothing.
    expect(reads.length).toBe(0);
  });

  /**
   * `part#old` used to be read as `part`: the URL ended at the `#`, and another table's
   * rows appeared under this one's name, where they could be edited.
   */
  it("reads a table under its own name when the name means something to a URL", async () => {
    const urls: string[] = [];
    const inner = globalThis.fetch;
    globalThis.fetch = (input, init) => {
      urls.push(typeof input === "string" ? input : new Request(input).url);
      return inner(input, init);
    };
    renderPane(
      <RightPane
        {...props}
        table="part#old"
        columns={["code"]}
        visibleColumns={["code"]}
        dbSchemaDefinitions={{
          "part#old": { properties: { code: { type: "string" } } },
        }}
      />
    );

    await waitFor(() => {
      expect(urls.length).toBeGreaterThan(0);
    });
    expect(urls[0]).toBe("http://localhost:3001/part%23old?limit=10");
  });

  it("follows the address when it changes, which is what Back does", async () => {
    const reads = trackRowReads();
    const { rerender } = renderPane(<RightPane {...props} />);

    await waitFor(() => {
      expect(reads.length).toBeGreaterThan(0);
    });
    const afterMount = reads.length;

    rerender(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <RightPane
            {...props}
            preview={false}
            rowLimit={100}
            urlQuery={{
              combinator: "and",
              rules: [
                { field: "last_name", operator: "contains", value: "GU" },
              ],
            }}
          />
        </QueryClientProvider>
      </StrictMode>
    );

    await waitFor(() => {
      expect(reads.length).toBeGreaterThan(afterMount);
    });
    expect(reads[reads.length - 1]).toContain(
      "/actor?and=(last_name.ilike.*GU*)&limit=100"
    );
    // The Options controls follow the address too.
    expect(screen.getByLabelText(/Row-limit/)).toHaveProperty("value", "100");
  });
});

describe("loading the address's query into the builder", () => {
  it("loads one whose columns all exist in the current table", async () => {
    renderPane(
      <RightPane
        {...props}
        preview={false}
        urlQuery={{
          combinator: "and",
          rules: [{ field: "first_name", operator: "contains", value: "PE" }],
        }}
      />
    );

    await waitFor(() => {
      expect(screen.getByDisplayValue("PE")).toBeDefined();
    });
  });

  it("leaves the builder empty for one naming a column of another table", async () => {
    // `Screen` refuses this before it gets here and says so; the gate is repeated
    // because react-querybuilder renders a rule's field as a MUI `Select` whose value
    // has to be one of the options, and an out-of-range value is a console warning.
    renderPane(
      <RightPane
        {...props}
        preview={false}
        urlQuery={{
          combinator: "and",
          rules: [{ field: "film_id", operator: "=", value: "1" }],
        }}
      />
    );

    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(screen.queryByDisplayValue("1")).toBeNull();
  });
});
