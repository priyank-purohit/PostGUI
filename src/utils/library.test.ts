/**
 * `getQueryFields`, which is the function that decides whether the landing route renders.
 *
 * Before batch 7, `getQBFilters` mapped `"number"`/`"numeric"` to `"double"` and passed
 * every other OpenAPI type through untouched into jQuery-QueryBuilder's `filters` option.
 * The plugin validates that string against a closed list and throws `ConfigError: Invalid
 * type "array"` on anything else; the throw was unhandled, so React unmounted the whole
 * tree. `film.special_features` is `text[]`, PostgREST types it `"array"`, and `film` is
 * the first table in the OpenAPI `definitions` of a freshly reset pagila -- so
 * `http://127.0.0.1:8771/` was a white screen from batch 4a until this batch, and every
 * screenshot in batches 5 and 6 had to be taken on `/db/0/table/actor/` instead.
 *
 * These tests pin the two halves of the fix: array columns get a real operator set, and
 * *nothing* can produce an unmapped type ever again.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";

import type { OpenApiDefinitions } from "../api/schemas";
import { getQueryFields } from "./library";

/**
 * Shaped like a real PostgREST 16.3 document, with the four cases that matter. The
 * `special_features` and `film_info` entries are copied from the live pagila server
 * (`curl http://localhost:3001/`), not invented.
 */
const definitions: OpenApiDefinitions = {
  film: {
    properties: {
      film_id: { type: "integer", format: "integer" },
      title: { type: "string", format: "text" },
      rental_rate: { type: "number", format: "numeric" },
      // The column that white-screened the application.
      special_features: { type: "array", format: "text[]" },
      // PostgREST gives a `jsonb` column a `format` and no `type` at all.
      film_info: { format: "jsonb" },
      // A type no version of PostgREST emits today, standing in for the next one.
      future_column: { type: "geometry", format: "geometry" },
    },
  },
};

function fieldFor(column: string) {
  const fields = getQueryFields(0, "film", [column], definitions);
  const field = fields[0];
  if (field === undefined) {
    throw new Error(`no field produced for ${column}`);
  }
  return field;
}

/**
 * react-querybuilder's `Field["operators"]` is a union of six shapes (bare strings,
 * `{name}`, `{value}`, option *groups*, ...), so reading `.name` off an element is a
 * type error and narrowing it by hand needs an assertion, which ADR 0001 decision 6
 * bans. The repository already owns a tool for "check the shape of a value at runtime":
 * this asserts that `getQueryFields` produces the one shape it means to.
 */
const operatorListSchema = z.array(
  z.looseObject({ name: z.string(), label: z.string() }),
);

function operatorNames(column: string): Array<string> {
  return operatorListSchema
    .parse(fieldFor(column).operators)
    .map((operator) => operator.name);
}

describe("getQueryFields", () => {
  it("gives an array column PostgREST's three set operators and the null tests", () => {
    expect(fieldFor("special_features").datatype).toBe("array");
    expect(operatorNames("special_features")).toEqual([
      "arrayContains",
      "arrayContainedBy",
      "arrayOverlaps",
      "notNull",
      "null",
    ]);
  });

  it("defaults an array column to `contains all of`, not `is null`", () => {
    // react-querybuilder takes a new rule's operator from the head of this list.
    expect(operatorNames("special_features")[0]).toBe("arrayContains");
  });

  it("does not offer an array column the string `contains`", () => {
    // `ilike` on a text[] is a type error at the database, so offering it would be an
    // operator that always fails.
    expect(operatorNames("special_features")).not.toContain("contains");
  });

  it("treats a column PostgREST gives no type as text", () => {
    expect(fieldFor("film_info").datatype).toBe("string");
    expect(operatorNames("film_info")).toContain("contains");
  });

  it("treats a type this build has never heard of as text", () => {
    expect(fieldFor("future_column").datatype).toBe("string");
    expect(operatorNames("future_column")).toContain("contains");
  });

  it("keeps the 2019 mapping for the types it did recognise", () => {
    expect(fieldFor("film_id").datatype).toBe("integer");
    expect(fieldFor("title").datatype).toBe("string");
    // `number`/`numeric` -> `double` was the one mapping the old code did perform.
    expect(fieldFor("rental_rate").datatype).toBe("double");
  });

  it("gives numeric columns the comparison operators and a text input", () => {
    expect(operatorNames("film_id")).toEqual([
      "=",
      "!=",
      ">",
      "<",
      ">=",
      "<=",
      "notNull",
      "null",
      "in",
    ]);
    // Not `number`: a number input cannot hold `1,2,3`, which is what `in` needs. The
    // 2019 code forced a text input for the same reason, and jQuery-QueryBuilder's
    // integer validator then rejected the list anyway.
    expect(fieldFor("film_id").inputType).toBe("text");
  });

  it("labels a column by its name when config.json does not rename it", () => {
    expect(fieldFor("title").label).toBe("title");
    expect(fieldFor("title").name).toBe("title");
  });

  it("describes every column of a table in order", () => {
    const fields = getQueryFields(
      0,
      "film",
      ["film_id", "title", "special_features"],
      definitions,
    );
    expect(fields.map((field) => field.name)).toEqual([
      "film_id",
      "title",
      "special_features",
    ]);
  });

  it("falls back to text when there is no OpenAPI document at all", () => {
    expect(getQueryFields(0, "film", ["title"], null)[0]?.datatype).toBe(
      "string",
    );
  });

  it("returns a placeholder when no table is selected", () => {
    const fields = getQueryFields(0, "", [], definitions);
    expect(fields.map((field) => field.label)).toEqual([
      "ERROR: select a view...",
    ]);
  });
});
