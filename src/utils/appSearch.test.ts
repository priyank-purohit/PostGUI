/**
 * The route search parameters, against the links people actually have.
 *
 * `App.parseURL`'s five regular expressions had no tests, and three of them were wrong in
 * ways only a stranger's link would show: one digit of database index, a greedy
 * `query=.*` that swallowed every parameter after it, and an `exactCount` that
 * recognised `True`/`False` and nothing else. Each of those is a case below.
 */
import { describe, expect, it } from "vitest";

import {
  MAX_ROW_LIMIT,
  parseDbIndex,
  readAppSearch,
  searchFor,
  validateAppSearch,
} from "./appSearch";

describe("validateAppSearch", () => {
  it("keeps the three parameters PostGUI understands", () => {
    expect(
      validateAppSearch({ query: { a: 1 }, rowLimit: 10, exactCount: true })
    ).toEqual({ query: { a: 1 }, rowLimit: 10, exactCount: true });
  });

  it("drops everything else, because what it returns is what the address bar gets", () => {
    expect(validateAppSearch({ utm_source: "email", table: "actor" })).toEqual(
      {}
    );
  });

  /**
   * The correction this module was rewritten for.
   *
   * The first version validated here and returned an `unreadable: string[]` alongside
   * the values. TanStack Router re-stringifies the validated search into the location,
   * so `/db/0/table/actor?rowLimit=lots` became
   * `...?rowLimit=lots&exactCount=perhaps&unreadable=%5B%22rowLimit%22...%5D` in the
   * address bar -- a diagnostic pasted into the link being diagnosed.
   */
  it("adds nothing to what the link carried", () => {
    const raw = { rowLimit: "lots", exactCount: "perhaps" };
    expect(Object.keys(validateAppSearch(raw))).toEqual([
      "rowLimit",
      "exactCount",
    ]);
  });

  it("hands the query on untouched, whatever it is", () => {
    // `parseSavedQuery` decides whether this is a query. This function does not.
    expect(validateAppSearch({ query: "not json at all" })).toEqual({
      query: "not json at all",
    });
  });
});

describe("readAppSearch", () => {
  it("says nothing is wrong with a link that carried nothing", () => {
    expect(readAppSearch({})).toEqual({
      rowLimit: null,
      exactCount: null,
      unreadable: [],
    });
  });

  it("reads a row limit written as a number or as a string", () => {
    expect(readAppSearch({ rowLimit: 500 }).rowLimit).toBe(500);
    expect(readAppSearch({ rowLimit: "500" }).rowLimit).toBe(500);
  });

  it("clamps a row limit above the ceiling rather than rejecting it", () => {
    expect(readAppSearch({ rowLimit: 99999999 }).rowLimit).toBe(MAX_ROW_LIMIT);
  });

  it("reports a row limit that is not one, instead of silently defaulting", () => {
    for (const value of ["lots", "", 0, -5, Number.NaN, true, null]) {
      const read = readAppSearch({ rowLimit: value });
      expect(read.rowLimit).toBeNull();
      expect(read.unreadable).toEqual(["rowLimit"]);
    }
  });

  it("accepts the 2019 spelling of exactCount and the modern one", () => {
    expect(readAppSearch({ exactCount: "True" }).exactCount).toBe(true);
    expect(readAppSearch({ exactCount: "False" }).exactCount).toBe(false);
    expect(readAppSearch({ exactCount: true }).exactCount).toBe(true);
    expect(readAppSearch({ exactCount: "true" }).exactCount).toBe(true);
    expect(readAppSearch({ exactCount: "false" }).exactCount).toBe(false);
  });

  it("reports a value that is neither, instead of reading it as false", () => {
    const read = readAppSearch({ exactCount: "perhaps" });
    expect(read.exactCount).toBeNull();
    expect(read.unreadable).toEqual(["exactCount"]);
  });

  it("names both when both are wrong", () => {
    expect(
      readAppSearch({ rowLimit: "lots", exactCount: "perhaps" }).unreadable
    ).toEqual(["rowLimit", "exactCount"]);
  });
});

describe("searchFor", () => {
  it("omits what it was not given, so a link is as short as it can be", () => {
    expect(searchFor({})).toEqual({});
    expect(searchFor({ query: null })).toEqual({});
    expect(searchFor({ exactCount: false })).toEqual({});
  });

  it("writes the three parameters when they mean something", () => {
    expect(
      searchFor({
        query: { combinator: "and" },
        rowLimit: 25,
        exactCount: true,
      })
    ).toEqual({ query: { combinator: "and" }, rowLimit: 25, exactCount: true });
  });

  it("clamps a row limit on the way out as well as on the way in", () => {
    expect(searchFor({ rowLimit: 0 }).rowLimit).toBe(1);
    expect(searchFor({ rowLimit: 10_000_000 }).rowLimit).toBe(MAX_ROW_LIMIT);
  });
});

describe("parseDbIndex", () => {
  it("reads an index inside the configured list", () => {
    expect(parseDbIndex("0", 1)).toBe(0);
    expect(parseDbIndex("2", 3)).toBe(2);
  });

  /** `/\/db\/\d\//` matched one digit, so `/db/10/` read as database 1. */
  it("reads more than one digit", () => {
    expect(parseDbIndex("10", 20)).toBe(10);
  });

  it("answers null for an index this deployment does not have", () => {
    expect(parseDbIndex("9", 1)).toBeNull();
  });

  it("answers null for a segment that is not a number, rather than guessing", () => {
    // `Number.parseInt` alone reads both of these as 1.
    expect(parseDbIndex("1abc", 5)).toBeNull();
    expect(parseDbIndex("1e3", 5)).toBeNull();
    expect(parseDbIndex("-1", 5)).toBeNull();
    expect(parseDbIndex(undefined, 5)).toBeNull();
  });
});
