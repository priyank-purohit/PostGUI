/**
 * The query history: the storage boundary, and the conversion of everything written
 * before batch 9.
 *
 * `localStorage.localHistory` has never had a schema. The 2019 pane did
 * `JSON.parse(localStorage.getItem("localHistory") || "[]")` inside its constructor and
 * assigned the result to `any`, so one hand-edited entry threw before `this.state`
 * existed. These tests are the other half of that: every shape that can be in there,
 * including the ones that cannot be read.
 */
import { beforeEach, describe, expect, it } from "vitest";

import {
  HISTORY_LIMIT,
  clearHistory,
  fromLegacyEntry,
  queryLines,
  readHistory,
  recordVisit,
  sameEntry,
  writeHistory,
  type HistoryEntry,
} from "./queryHistory";
import type { Query } from "./queryRules";

/** `src/data/config.json`'s one database. */
const API_URL = "http://localhost:3001";

const legacyRules = {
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

beforeEach(() => {
  localStorage.clear();
});

describe("fromLegacyEntry", () => {
  it("reads the database and table out of a stored PostgREST URL", () => {
    expect(
      fromLegacyEntry([
        `${API_URL}/actor?and=(first_name.eq.PENELOPE)&limit=25000`,
        legacyRules,
      ]),
    ).toEqual({
      dbIndex: 0,
      table: "actor",
      query: {
        combinator: "and",
        not: false,
        rules: [{ field: "first_name", operator: "=", value: "PENELOPE" }],
      },
    });
  });

  it("keeps a bare table view, which the pane shows as `Get random rows...`", () => {
    expect(fromLegacyEntry([`${API_URL}/film?limit=25000`, null])).toEqual({
      dbIndex: 0,
      table: "film",
      query: null,
    });
  });

  it("drops rules it cannot read rather than the whole entry", () => {
    expect(
      fromLegacyEntry([`${API_URL}/actor?limit=10`, { nonsense: true }]),
    ).toEqual({ dbIndex: 0, table: "actor", query: null });
  });

  it("drops a pair whose URL belongs to no configured database", () => {
    expect(
      fromLegacyEntry(["https://somewhere.else/actor?limit=10", null]),
    ).toBeNull();
  });

  it("drops anything that is not a [url, rules] pair", () => {
    for (const value of [null, 42, "actor", {}, [], [123, null], [API_URL]]) {
      expect(fromLegacyEntry(value)).toBeNull();
    }
  });
});

describe("readHistory", () => {
  it("is empty when there is nothing stored", () => {
    expect(readHistory()).toEqual([]);
  });

  it("survives a `localHistory` that is not JSON at all", () => {
    localStorage.setItem("localHistory", "{oh no");
    expect(readHistory()).toEqual([]);
  });

  it("reads both stores, legacy entries first because they are older", () => {
    localStorage.setItem(
      "localHistory",
      JSON.stringify([[`${API_URL}/actor?limit=10`, null]]),
    );
    localStorage.setItem(
      "queryHistory",
      JSON.stringify([{ dbIndex: 0, table: "film", query: null }]),
    );

    expect(readHistory().map((entry) => entry.table)).toEqual([
      "actor",
      "film",
    ]);
  });

  it("skips a stored entry of the wrong shape and keeps the rest", () => {
    localStorage.setItem(
      "queryHistory",
      JSON.stringify([
        { dbIndex: 0, table: "film", query: null },
        { dbIndex: "zero", table: "actor", query: null },
        { table: "", query: null },
        { dbIndex: 0, table: "actor", query: null },
      ]),
    );
    expect(readHistory().map((entry) => entry.table)).toEqual([
      "film",
      "actor",
    ]);
  });

  it("collapses a route reached twice into its most recent position", () => {
    localStorage.setItem(
      "queryHistory",
      JSON.stringify([
        { dbIndex: 0, table: "film", query: null },
        { dbIndex: 0, table: "actor", query: null },
        { dbIndex: 0, table: "film", query: null },
      ]),
    );
    expect(readHistory().map((entry) => entry.table)).toEqual([
      "actor",
      "film",
    ]);
  });

  /** `localHistory` is read, never written. A downgrade finds it as it left it. */
  it("does not rewrite the legacy store", () => {
    const stored = JSON.stringify([[`${API_URL}/actor?limit=10`, legacyRules]]);
    localStorage.setItem("localHistory", stored);
    readHistory();
    writeHistory(readHistory());
    expect(localStorage.getItem("localHistory")).toBe(stored);
  });

  it("is emptied by clearHistory, both stores", () => {
    localStorage.setItem(
      "localHistory",
      JSON.stringify([[`${API_URL}/actor?limit=10`, null]]),
    );
    localStorage.setItem(
      "queryHistory",
      JSON.stringify([{ dbIndex: 0, table: "film", query: null }]),
    );
    clearHistory();
    expect(readHistory()).toEqual([]);
  });
});

describe("recordVisit", () => {
  const film: HistoryEntry = { dbIndex: 0, table: "film", query: null };
  const actor: HistoryEntry = { dbIndex: 0, table: "actor", query: null };

  it("appends a new visit", () => {
    expect(recordVisit([film], actor)).toEqual([film, actor]);
  });

  it("moves an existing visit to the end rather than duplicating it", () => {
    expect(recordVisit([film, actor], film)).toEqual([actor, film]);
  });

  it("does not mutate the array it was given", () => {
    const entries = [film];
    recordVisit(entries, actor);
    expect(entries).toEqual([film]);
  });

  it("keeps the newest entries when the list is full", () => {
    const many = Array.from({ length: HISTORY_LIMIT }, (_, index) => ({
      dbIndex: 0,
      table: `t${String(index)}`,
      query: null,
    }));
    const next = recordVisit(many, actor);
    expect(next).toHaveLength(HISTORY_LIMIT);
    expect(next[next.length - 1]).toEqual(actor);
    expect(next[0]?.table).toBe("t1");
  });

  it("treats the same table with a different query as a different visit", () => {
    const query: Query = {
      combinator: "and",
      rules: [{ field: "title", operator: "contains", value: "A" }],
    };
    expect(sameEntry(film, { ...film, query })).toBe(false);
    expect(recordVisit([film], { ...film, query })).toHaveLength(2);
  });
});

describe("queryLines", () => {
  it("prints a single rule with no combinator above it", () => {
    expect(
      queryLines({
        combinator: "and",
        rules: [{ field: "first_name", operator: "contains", value: "PE" }],
      }),
    ).toEqual([{ depth: 0, text: "first_name contains PE" }]);
  });

  it("prints the combinator once a group has more than one child", () => {
    expect(
      queryLines({
        combinator: "or",
        rules: [
          { field: "actor_id", operator: ">", value: "150" },
          { field: "last_name", operator: "=", value: "GUINESS" },
        ],
      }),
    ).toEqual([
      { depth: 0, text: "OR" },
      { depth: 0, text: "actor_id > 150" },
      { depth: 0, text: "last_name = GUINESS" },
    ]);
  });

  it("indents a nested group", () => {
    expect(
      queryLines({
        combinator: "and",
        rules: [
          { field: "first_name", operator: "contains", value: "PE" },
          {
            combinator: "or",
            rules: [
              { field: "last_name", operator: "=", value: "GUINESS" },
              { field: "actor_id", operator: ">", value: "150" },
            ],
          },
        ],
      }),
    ).toEqual([
      { depth: 0, text: "AND" },
      { depth: 0, text: "first_name contains PE" },
      { depth: 1, text: "OR" },
      { depth: 1, text: "last_name = GUINESS" },
      { depth: 1, text: "actor_id > 150" },
    ]);
  });

  it("spells the operator the way the dropdown does", () => {
    expect(
      queryLines({
        combinator: "and",
        rules: [{ field: "last_update", operator: "notNull", value: "" }],
      })[0]?.text,
    ).toBe("last_update is not null");
  });

  /**
   * The 2019 renderer did `displayStr.replace(columnName, displayName)` on the whole
   * assembled line, which rewrites the first occurrence *anywhere* -- including inside
   * the value. Renaming where the field is cannot do that.
   */
  it("renames the column and nothing else on the line", () => {
    expect(
      queryLines(
        {
          combinator: "and",
          rules: [
            { field: "first_name", operator: "contains", value: "first_name" },
          ],
        },
        (column) => (column === "first_name" ? "Given name" : column),
      )[0]?.text,
    ).toBe("Given name contains first_name");
  });
});
