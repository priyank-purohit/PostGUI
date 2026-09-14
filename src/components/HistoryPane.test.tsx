/**
 * The history pane, which batch 9 rebuilt on route history.
 *
 * It had no test before -- it was 604 lines of `any` -- and three of the things asserted
 * here are defects the rewrite fixed rather than behaviour it preserved: the share
 * button no longer opens the entry it is copying, a copy that fails now says so, and
 * clicking an entry navigates instead of setting two pieces of state in two components
 * and hoping they land in order.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import HistoryPane from "./HistoryPane";
import type { HistoryEntry } from "../utils/queryHistory";

const API_URL = "http://localhost:3001";

const actor: HistoryEntry = { dbIndex: 0, table: "actor", query: null };
const filmQuery: HistoryEntry = {
  dbIndex: 0,
  table: "film",
  query: {
    combinator: "and",
    rules: [{ field: "title", operator: "contains", value: "ACADEMY" }],
  },
};

const noop = () => undefined;

interface Rendered {
  opened: Array<HistoryEntry>;
}

function renderPane(
  overrides: Partial<React.ComponentProps<typeof HistoryPane>> = {},
): Rendered {
  const opened: Array<HistoryEntry> = [];
  render(
    <HistoryPane
      dbIndex={0}
      open
      current={null}
      onClose={noop}
      onOpen={(entry) => opened.push(entry)}
      hrefFor={(entry) =>
        `https://postgui.example/db/${String(entry.dbIndex)}/table/${entry.table}`
      }
      {...overrides}
    />,
  );
  return { opened };
}

let writeText: ReturnType<typeof vi.fn>;

beforeEach(() => {
  localStorage.clear();
  writeText = vi.fn(() => Promise.resolve());
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
});

afterEach(() => {
  localStorage.clear();
});

describe("what it shows", () => {
  it("lists the stored entries, newest first", () => {
    localStorage.setItem(
      "queryHistory",
      JSON.stringify([actor, filmQuery]),
    );
    renderPane();

    const names = screen
      .getAllByRole("button", { name: /Copy a shareable link/ })
      .map((button) => button.getAttribute("aria-label"));
    expect(names).toEqual([
      "Copy a shareable link to film",
      "Copy a shareable link to actor",
    ]);
  });

  it("shows a table with no query as the 2019 pane did", () => {
    localStorage.setItem("queryHistory", JSON.stringify([actor]));
    renderPane();

    expect(screen.getByText("Get random rows...")).toBeDefined();
  });

  it("summarises a query one rule to a line", () => {
    localStorage.setItem("queryHistory", JSON.stringify([filmQuery]));
    renderPane();

    expect(screen.getByText("title contains ACADEMY")).toBeDefined();
  });

  /** Entries are per database; the 2019 pane filtered by URL substring. */
  it("hides entries belonging to another database", () => {
    localStorage.setItem(
      "queryHistory",
      JSON.stringify([actor, { ...filmQuery, dbIndex: 1 }]),
    );
    renderPane();

    expect(screen.queryByText("title contains ACADEMY")).toBeNull();
    expect(screen.getByText("Get random rows...")).toBeDefined();
  });

  it("reads and converts an entry written before batch 9", () => {
    localStorage.setItem(
      "localHistory",
      JSON.stringify([
        [
          `${API_URL}/actor?and=(first_name.eq.PENELOPE)&limit=25000`,
          {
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
          },
        ],
      ]),
    );
    renderPane();

    expect(screen.getByText("first_name = PENELOPE")).toBeDefined();
  });
});

describe("recording the route", () => {
  it("records the route it is given and writes it down", async () => {
    renderPane({ current: filmQuery });

    await waitFor(() => {
      expect(screen.getByText("title contains ACADEMY")).toBeDefined();
    });
    expect(JSON.parse(localStorage.getItem("queryHistory") ?? "[]")).toEqual([
      filmQuery,
    ]);
  });

  it("records nothing when there is no table on screen", () => {
    renderPane({ current: null });

    expect(localStorage.getItem("queryHistory")).toBeNull();
  });
});

describe("opening and sharing", () => {
  it("navigates when an entry is clicked", () => {
    localStorage.setItem("queryHistory", JSON.stringify([filmQuery]));
    const { opened } = renderPane();

    fireEvent.click(screen.getByText("title contains ACADEMY"));

    expect(opened).toEqual([filmQuery]);
  });

  /**
   * In 2019 the link icon was a `<div>` with an `onClick` *inside* the row button, so
   * React fired both handlers and copying a link loaded that query as a side effect.
   */
  it("does not open the entry when the share button is pressed", async () => {
    localStorage.setItem("queryHistory", JSON.stringify([filmQuery]));
    const { opened } = renderPane();

    fireEvent.click(
      screen.getByRole("button", { name: "Copy a shareable link to film" }),
    );

    await waitFor(() => {
      expect(screen.getByText("Link copied!")).toBeDefined();
    });
    expect(opened).toEqual([]);
    expect(writeText).toHaveBeenCalledWith(
      "https://postgui.example/db/0/table/film",
    );
  });

  /**
   * `document.execCommand("Copy")` returned a boolean and the 2019 code showed the
   * snackbar only when it was `true` -- there was no `else`. Batch 8 replaced every
   * other clipboard call in the tree and left this one, because reporting a failure
   * means awaiting a promise.
   */
  it("says so when the clipboard refuses", async () => {
    writeText.mockRejectedValueOnce(new Error("denied"));
    localStorage.setItem("queryHistory", JSON.stringify([filmQuery]));
    renderPane();

    fireEvent.click(
      screen.getByRole("button", { name: "Copy a shareable link to film" }),
    );

    await waitFor(() => {
      expect(
        screen.getByText(
          "PostGUI could not reach the clipboard. Check the browser's permissions for this page.",
        ),
      ).toBeDefined();
    });
  });
});

describe("deleting", () => {
  it("empties both stores, once confirmed", async () => {
    localStorage.setItem("localHistory", JSON.stringify([[`${API_URL}/actor`, null]]));
    localStorage.setItem("queryHistory", JSON.stringify([filmQuery]));
    renderPane();

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes" }));

    await waitFor(() => {
      expect(screen.queryByText("title contains ACADEMY")).toBeNull();
    });
    expect(localStorage.getItem("queryHistory")).toBe("[]");
    expect(localStorage.getItem("localHistory")).toBe("[]");
  });
});
