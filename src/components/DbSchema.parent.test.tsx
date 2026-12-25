/**
 * What `DbSchema` tells its parent, and when.
 *
 * The schema tree owns none of the application's state and decides most of it: which table
 * is open, which columns it has and which of them are visible all leave this component
 * through callbacks. Batch 16 wrote these tests against `DbSchemaView` while it was still a
 * class, and all but one of them pass on it. That one says so.
 *
 * The configuration below has a second database, which `src/data/config.json` does not, so
 * the path that switches between them is covered here and nowhere else.
 */
import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type React from "react";
import { StrictMode, useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { queryClient } from "../api/queries";
import { OPENAPI, PRIMARY_KEYS, routeRequest } from "../testUtils/postgrest";
import DbSchema, { type IDbSchemaProps } from "./DbSchema";

// `configModel.ts` reads this global once, when it is imported, so it has to be set first.
vi.hoisted(() => {
  const database = {
    publicDbAcessType: "read",
    foreignKeySearch: true,
    primaryKeyFunction: true,
  };
  Reflect.set(globalThis, "__POSTGUI_CONFIG__", {
    databases: [
      { ...database, title: "First", url: "http://localhost:3001" },
      {
        ...database,
        title: "Second",
        url: "http://localhost:3002",
        // Every column but these two starts hidden.
        tableRules: {
          actor: { defaultViewColumns: ["actor_id", "first_name"] },
        },
      },
    ],
  });
});

interface Calls {
  table: string[];
  columns: string[][];
  visible: string[][];
  search: string[];
  definitions: number;
  primaryKeys: unknown[];
  /** The names of the callbacks, in the order they were called. */
  order: string[];
}

let calls: Calls;
const originalFetch = globalThis.fetch;

beforeEach(() => {
  calls = {
    table: [],
    columns: [],
    visible: [],
    search: [],
    definitions: 0,
    primaryKeys: [],
    order: [],
  };
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  queryClient.clear();
});

function propsFor(overrides: Partial<IDbSchemaProps> = {}): IDbSchemaProps {
  return {
    dbIndex: 0,
    table: "",
    searchTerm: "",
    token: "test.jwt.token",
    changeTable: (table) => {
      calls.table.push(table);
      calls.order.push("table");
    },
    changeColumns: (columns) => {
      calls.columns.push(columns);
      calls.order.push("columns");
    },
    changeVisibleColumns: (columns) => {
      calls.visible.push(columns);
      calls.order.push("visible");
    },
    changeSearchTerm: (term) => {
      calls.search.push(term);
      calls.order.push("search");
    },
    changeDbSchemaDefinitions: () => {
      calls.definitions += 1;
      calls.order.push("definitions");
    },
    changeDbPkInfo: (entries) => {
      calls.primaryKeys.push(entries);
      calls.order.push("primaryKeys");
    },
    ...overrides,
  };
}

function tree(props: IDbSchemaProps): React.ReactElement {
  return (
    <QueryClientProvider client={queryClient}>
      <DbSchema {...props} />
    </QueryClientProvider>
  );
}

const TABLES = Object.keys(OPENAPI.definitions);
const FIRST = TABLES[0] ?? "";
const SECOND = TABLES[1] ?? "";
const columnsOf = (table: string): string[] =>
  Object.keys(
    Object.entries(OPENAPI.definitions).find(([name]) => name === table)?.[1]
      .properties ?? {}
  );

function tableButton(table: string): HTMLElement {
  const found = document.getElementById(`schema-table-${table}`);
  if (found === null) {
    throw new Error(`no ${table}`);
  }
  return found;
}

async function loaded(): Promise<void> {
  await waitFor(() => {
    expect(screen.getByText("Tables and Columns")).toBeDefined();
    expect(calls.table.length).toBeGreaterThan(0);
  });
}

/** Serves the usual fake PostgREST with a different set of tables, in this order. */
function databaseHasTables(...tables: string[]): void {
  globalThis.fetch = (input) => {
    const url = typeof input === "string" ? input : new Request(input).url;
    return Promise.resolve(
      new URL(url).pathname === "/"
        ? new Response(
            JSON.stringify({
              ...OPENAPI,
              definitions: Object.fromEntries(
                tables.map((table) => [table, OPENAPI.definitions.actor])
              ),
            })
          )
        : routeRequest(url)
    );
  };
}

function columnButton(table: string, column: string): HTMLElement {
  const found = document.getElementById(`schema-column-${table}-${column}`);
  if (found === null) {
    throw new Error(`no ${table}.${column}`);
  }
  return found;
}

describe("what the parent is told when the schema arrives", () => {
  it("the first table, its columns, its visible columns, the definitions and the primary keys", async () => {
    render(tree(propsFor()));
    await loaded();

    expect(calls.table.at(-1)).toBe(FIRST);
    expect(calls.columns.at(-1)).toEqual(columnsOf(FIRST));
    expect(calls.visible.at(-1)).toEqual(columnsOf(FIRST));
    expect(calls.definitions).toBeGreaterThan(0);
    await waitFor(() => {
      expect(calls.primaryKeys.at(-1)).toEqual(PRIMARY_KEYS);
    });
    // The definitions go up before the table does: `Screen` checks one against the other.
    expect(calls.order.filter((name) => name !== "primaryKeys")).toEqual([
      "definitions",
      "table",
      "columns",
      "visible",
    ]);
  });

  /**
   * The columns come two commits after the definitions, and somebody depends on it.
   *
   * `RightPane` empties its rows in an effect when the definitions change, and the grid
   * empties itself in an effect of its own after that. React folds each into the next commit
   * `DbSchema` causes, so all of it is one step for the browser. Told any sooner, the grid
   * collapses in a step by itself, and a click that was already on its way to the edit card
   * lands on whatever has moved there. The two effects below stand in for those two.
   */
  it("the definitions, and the columns once the rows have been emptied", async () => {
    const commits: string[] = [];
    function Parent(): React.ReactElement {
      const [definitions, setDefinitions] = useState(false);
      const [rows, setRows] = useState("rows");
      const [grid, setGrid] = useState("rows");
      const [columns, setColumns] = useState<string[]>([]);
      useEffect(() => {
        if (definitions) {
          setRows("empty");
        }
      }, [definitions]);
      useEffect(() => {
        setGrid(rows);
      }, [rows]);
      useEffect(() => {
        if (columns.length > 0) {
          commits.push(`rows: ${rows}, grid: ${grid}`);
        }
      }, [rows, grid, columns]);
      return tree(
        propsFor({
          changeDbSchemaDefinitions: () => {
            setDefinitions(true);
          },
          changeColumns: setColumns,
        })
      );
    }
    render(<Parent />);
    await loaded();

    expect(commits).toEqual(["rows: empty, grid: empty"]);
  });

  it("no primary keys, when the database reports none", async () => {
    globalThis.fetch = (input) => {
      const url = typeof input === "string" ? input : new Request(input).url;
      return Promise.resolve(
        url.includes("/rpc/primary_keys")
          ? new Response("[]")
          : routeRequest(url)
      );
    };
    render(tree(propsFor()));
    // The message is the sign that the answer has been read.
    expect(await screen.findByText(/reports no primary keys/)).toBeDefined();
    expect(calls.primaryKeys).toEqual([]);
  });

  it("opens the second table when the first is the audit log", async () => {
    databaseHasTables("change_log", "city");
    render(tree(propsFor()));
    await loaded();
    expect(calls.table).toEqual(["city"]);
  });

  it("opens nothing when the audit log is the only table", async () => {
    databaseHasTables("change_log");
    render(tree(propsFor()));
    await loaded();
    expect(calls.table).toEqual([""]);
    expect(calls.columns).toEqual([[]]);
  });

  it("says there is no table when the database has none", async () => {
    databaseHasTables();
    render(tree(propsFor({ table: "actor" })));
    await waitFor(() => {
      expect(calls.table).toEqual([""]);
    });
    expect(calls.columns).toEqual([]);
  });

  it("re-asserts a table the address already named instead of replacing it", async () => {
    render(tree(propsFor({ table: SECOND })));
    await loaded();

    expect(new Set(calls.table)).toEqual(new Set([SECOND]));
    expect(calls.columns.at(-1)).toEqual(columnsOf(SECOND));
  });

  it("says so a bounded number of times under StrictMode", async () => {
    render(<StrictMode>{tree(propsFor())}</StrictMode>);
    await loaded();
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(new Set(calls.table)).toEqual(new Set([FIRST]));
    expect(calls.table.length).toBeLessThanOrEqual(4);
  });
});

describe("selection", () => {
  it("a click selects, and a click on the selected table deselects", async () => {
    render(tree(propsFor()));
    await loaded();

    fireEvent.click(tableButton(SECOND));
    expect(calls.table.at(-1)).toBe(SECOND);
    expect(calls.columns.at(-1)).toEqual(columnsOf(SECOND));
    expect(calls.visible.at(-1)).toEqual(columnsOf(SECOND));

    fireEvent.click(tableButton(SECOND));
    expect(calls.table.at(-1)).toBe("");
    expect(calls.columns.at(-1)).toEqual([]);
    expect(calls.visible.at(-1)).toEqual([]);
  });

  it("the echo of its own selection through props announces nothing more", async () => {
    const props = propsFor();
    const { rerender } = render(tree(props));
    await loaded();

    fireEvent.click(tableButton(SECOND));
    const before = {
      table: calls.table.length,
      columns: calls.columns.length,
      visible: calls.visible.length,
    };
    // The navigation resolving: the parent hands the same table back.
    rerender(tree({ ...props, table: SECOND }));

    expect({
      table: calls.table.length,
      columns: calls.columns.length,
      visible: calls.visible.length,
    }).toEqual(before);
  });

  it("a table arriving through props alone -- Back, a history entry -- is adopted and announced", async () => {
    const props = propsFor();
    const { rerender } = render(tree(props));
    await loaded();
    rerender(tree({ ...props, table: FIRST }));
    const before = calls.columns.length;

    rerender(tree({ ...props, table: SECOND }));

    await waitFor(() => {
      expect(calls.columns.length).toBeGreaterThan(before);
    });
    expect(calls.table.at(-1)).toBe(SECOND);
    expect(calls.columns.at(-1)).toEqual(columnsOf(SECOND));
    expect(calls.visible.at(-1)).toEqual(columnsOf(SECOND));
    // And the tree now treats it as selected: one more click deselects.
    fireEvent.click(tableButton(SECOND));
    expect(calls.table.at(-1)).toBe("");
  });
});

describe("column visibility", () => {
  it("toggling a column reports the selected table's visible columns", async () => {
    render(tree(propsFor()));
    await loaded();
    const [firstColumn, ...rest] = columnsOf(FIRST);

    const column = columnButton(FIRST, firstColumn ?? "");
    fireEvent.click(column);
    expect(calls.visible.at(-1)).toEqual(rest);

    fireEvent.click(column);
    expect(calls.visible.at(-1)).toEqual(columnsOf(FIRST));
  });
});

describe("column visibility, away from the selected table", () => {
  it("toggling another table's column reports the selected table's, not that one's", async () => {
    render(tree(propsFor()));
    await loaded();

    fireEvent.click(columnButton(SECOND, columnsOf(SECOND)[0] ?? ""));
    expect(calls.visible.at(-1)).toEqual(columnsOf(FIRST));
  });
});

describe("what survives a refetch", () => {
  it("a column the user hid stays hidden, and a default-hidden one is hidden again", async () => {
    const props = propsFor({ dbIndex: 1 });
    const { rerender } = render(tree(props));
    await loaded();
    expect(calls.visible.at(-1)).toEqual(["actor_id", "first_name"]);

    fireEvent.click(columnButton("actor", "first_name"));
    fireEvent.click(columnButton("actor", "last_name"));
    expect(calls.visible.at(-1)).toEqual(["actor_id", "last_name"]);

    const announced = calls.definitions;
    rerender(tree({ ...props, table: "actor", token: "another.jwt.token" }));
    await waitFor(() => {
      expect(calls.definitions).toBeGreaterThan(announced);
    });
    expect(calls.visible.at(-1)).toEqual(["actor_id"]);
  });

  it("the tree stays on screen while the reads are fetched again for a new token", async () => {
    const props = propsFor();
    const { rerender } = render(tree(props));
    await loaded();

    rerender(tree({ ...props, table: FIRST, token: "another.jwt.token" }));

    // Synchronously after the render in which every read is pending again.
    expect(screen.getByText("Tables and Columns")).toBeDefined();
    expect(tableButton(FIRST)).toBeDefined();
    const announced = calls.definitions;
    await waitFor(() => {
      expect(calls.definitions).toBeGreaterThan(announced);
    });
    expect(calls.table.at(-1)).toBe(FIRST);
  });
});

describe("search", () => {
  it("hides the tables the term does not match, and closing the chip clears the term", async () => {
    const props = propsFor();
    const { rerender } = render(tree(props));
    await loaded();

    rerender(tree({ ...props, table: FIRST, searchTerm: `${SECOND}[table]` }));

    await waitFor(() => {
      expect(tableButton(FIRST).style.display).toBe("none");
    });
    expect(tableButton(SECOND).style.display).not.toBe("none");

    const chip = screen.getByText(`Searching: ${SECOND}[table]`).parentElement;
    const close = chip?.querySelector("svg");
    if (close === null || close === undefined) {
      throw new Error("no delete icon");
    }
    fireEvent.click(close);
    expect(calls.search.at(-1)).toBe("");
  });
});

describe("switching database", () => {
  async function switched(table: string): Promise<void> {
    const props = propsFor();
    const { rerender } = render(tree(props));
    await loaded();
    rerender(tree({ ...props, table: FIRST, searchTerm: "act" }));
    await waitFor(() => {
      expect(calls.primaryKeys.length).toBeGreaterThan(0);
    });

    calls.order = [];
    calls.table = [];
    calls.columns = [];
    calls.visible = [];
    rerender(tree({ ...props, dbIndex: 1, table, searchTerm: "act" }));
    await waitFor(() => {
      expect(calls.table.at(-1)).toBe(FIRST);
    });
  }

  it("clears the table, the columns and the search, then opens the new database's first table", async () => {
    await switched("");
    expect(calls.table).toEqual(["", FIRST]);
    expect(calls.columns).toEqual([[], columnsOf(FIRST)]);
    // The second database's own rules decide what starts hidden.
    expect(calls.visible).toEqual([[], ["actor_id", "first_name"]]);
    expect(calls.search).toEqual([""]);
    expect(calls.order.slice(0, 4)).toEqual([
      "table",
      "columns",
      "visible",
      "search",
    ]);
  });

  it("does not draw the last database's foreign keys on the new one's tables", async () => {
    globalThis.fetch = (input) => {
      const url = typeof input === "string" ? input : new Request(input).url;
      return url.startsWith("http://localhost:3002/rpc/foreign_keys")
        ? Promise.reject(new TypeError("Failed to fetch"))
        : Promise.resolve(routeRequest(url));
    };
    const props = propsFor();
    const { rerender } = render(tree(props));
    await loaded();
    await waitFor(() => {
      expect(screen.queryAllByTitle(/^Foreign Key to/)).not.toEqual([]);
    });

    rerender(tree({ ...props, dbIndex: 1 }));
    await screen.findByText(/Cannot reach the database/);
    expect(columnButton(FIRST, columnsOf(FIRST)[0] ?? "")).toBeDefined();
    expect(screen.queryAllByTitle(/^Foreign Key to/)).toEqual([]);
  });

  /** The one test in this file that fails on the class, which cleared them after reading. */
  it("draws the foreign keys again on coming back to a database already read", async () => {
    const props = propsFor();
    const { rerender } = render(tree(props));
    await loaded();
    const drawn = async (): Promise<void> => {
      await waitFor(() => {
        expect(screen.queryAllByTitle(/^Foreign Key to/)).not.toEqual([]);
      });
    };
    await drawn();
    rerender(tree({ ...props, dbIndex: 1 }));
    await drawn();
    rerender(tree(props));
    await drawn();
  });

  /**
   * Pinned as it is, not as it should be: a link into another database's table loses the
   * table. No deployment with one database can reach it.
   */
  it("drops a table the address names in the same step", async () => {
    await switched(SECOND);
    expect(calls.table).toEqual(["", FIRST]);
  });
});

describe("the message about a failed read", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    globalThis.fetch = () => Promise.reject(new TypeError("Failed to fetch"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("stays for twelve seconds and then goes away by itself", async () => {
    render(tree(propsFor()));
    expect(await screen.findByText(/Cannot reach the database/)).toBeDefined();

    await vi.advanceTimersByTimeAsync(11000);
    expect(screen.queryByText(/Cannot reach the database/)).not.toBeNull();

    await vi.advanceTimersByTimeAsync(2000);
    await waitFor(() => {
      expect(screen.queryByText(/Cannot reach the database/)).toBeNull();
    });
  });
});
