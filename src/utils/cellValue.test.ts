/**
 * What typed text becomes, by the kind of value the column holds.
 *
 * The last block is the one that matters: until 2.0.1 every row of it was saved as something
 * else, without a word.
 */
import { describe, expect, it } from "vitest";

import type { JsonValue } from "../api/schemas";
import {
  editorText,
  kindOfCell,
  kindOfField,
  readTyped,
  sameValue,
  type CellKind,
} from "./cellValue";

describe("reading what was typed", () => {
  it.each<[CellKind, string, JsonValue]>([
    ["text", "PENNY", "PENNY"],
    ["text", " false ", " false "],
    ["number", "12", 12],
    ["number", " -1.50 ", -1.5],
    ["number", ".5", 0.5],
    ["number", "1e3", 1000],
    ["number", "9007199254740991", 9007199254740991],
    ["number", "123456789.123456", 123456789.123456],
    ["boolean", "true", true],
    ["boolean", "false", false],
    ["boolean", " F ", false],
    ["boolean", "No", false],
    ["boolean", "0", false],
    ["boolean", "yes", true],
    ["list", '["a", "b,c"]', ["a", "b,c"]],
    ["list", "[]", []],
    ["list", '{a,"b,c"}', '{a,"b,c"}'],
    ["json", '{"a": [1, null]}', { a: [1, null] }],
    ["json", '"text"', "text"],
    ["json", "null", null],
  ])("a %s: %s", (kind, text, value) => {
    expect(readTyped(text, kind)).toEqual({ value });
  });

  it.each<CellKind>(["text", "number", "boolean", "list", "json"])(
    "a %s that was cleared is empty in the database",
    (kind) => {
      expect(readTyped("", kind)).toEqual({ value: null });
    }
  );

  it.each<[CellKind, string, RegExp]>([
    ["number", "1O", /^"1O" is not a number\.$/],
    ["number", "   ", /is not a number/],
    ["number", "1,5", /is not a number/],
    ["number", "0x10", /is not a number/],
    ["number", "Infinity", /is not a number/],
    ["number", "1e999", /too long for a browser/],
    ["number", "9007199254740993", /too long for a browser/],
    ["number", "1.0000000000000000001", /too long for a browser/],
    ["boolean", "maybe", /^"maybe" is neither true nor false\.$/],
    ["list", "a,b", /^"a,b" is not a list\. Write it as \["a", "b"\]\.$/],
    ["list", '"a"', /is not a list/],
    ["json", '{"a": }', /is not valid JSON/],
    ["json", '{"a": [{"id": 9007199254740993}]}', /too long for a browser/],
  ])("a %s refuses %s", (kind, text, problem) => {
    const reading = readTyped(text, kind);
    expect("problem" in reading ? reading.problem : reading).toMatch(problem);
  });
});

describe("what kind of value a cell holds", () => {
  it.each<[string, Parameters<typeof kindOfCell>, CellKind]>([
    ["a number", [undefined, 1], "number"],
    ["a boolean", [undefined, false], "boolean"],
    ["a list", [undefined, ["a"]], "list"],
    ["a document", [undefined, { a: 1 }], "json"],
    ["text", [undefined, "1"], "text"],
    // The database reads the text of these itself, and says what is wrong with it.
    ["an empty cell", [{ datatype: "integer" }, null], "text"],
    ["an empty list", [{ datatype: "array" }, null], "list"],
    // A JSON column can hold any of the others, so the column decides and not the value.
    ["text in JSON", [{ datatype: "string", holdsJson: true }, "a"], "json"],
    ["a list in JSON", [{ datatype: "string", holdsJson: true }, [1]], "json"],
    [
      "nothing in JSON",
      [{ datatype: "string", holdsJson: true }, null],
      "json",
    ],
  ])("%s", (_, cell, kind) => {
    expect(kindOfCell(...cell)).toBe(kind);
  });

  it("goes by the column for a new row, which has no value yet", () => {
    expect(kindOfField({ datatype: "integer" })).toBe("number");
    expect(kindOfField({ datatype: "double" })).toBe("number");
    expect(kindOfField({ datatype: "boolean" })).toBe("boolean");
    expect(kindOfField({ datatype: "array" })).toBe("list");
    expect(kindOfField({ datatype: "string" })).toBe("text");
    expect(kindOfField({ datatype: "string", holdsJson: true })).toBe("json");
  });
});

it.each<[CellKind, JsonValue]>([
  ["list", ["a", "b,c"]],
  ["json", { a: [1, "x"] }],
  ["json", "text"],
  ["json", null],
])(
  "the editor of a %s starts with text that reads back as %j",
  (kind, value) => {
    expect(readTyped(editorText(value, kind), kind)).toEqual({ value });
  }
);

it("tells apart values that only look the same", () => {
  expect(sameValue(["a,b"], ["a", "b"])).toBe(false);
  expect(sameValue(null, "null")).toBe(false);
  expect(sameValue({ a: 1 }, { a: 1 })).toBe(true);
  expect(sameValue(undefined, null)).toBe(true);
  expect(sameValue(12, "12")).toBe(true);
});
