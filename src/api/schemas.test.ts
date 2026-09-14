/**
 * The schemas, exercised against real captured responses and against the malformed and
 * empty shapes that used to reach components as `undefined`.
 *
 * The three OpenAPI fixtures are not hand-written. Two were captured in 2021 on the
 * abandoned `origin/v2` branch (PostgREST 7.0.1, authenticated and anonymous) and
 * cherry-picked here per ADR 0001 decision 2; the third was captured from the PostgREST
 * 12.2.3 + pagila stack in `.claude/backend/` while writing this batch. Between them
 * they cover a five-year version spread, which is the only honest way to decide how
 * strict these schemas are allowed to be.
 */
import { describe, expect, it } from "vitest";

import foreignKeysPagila from "../testUtils/fixtures/foreign-keys-pagila.json";
import openApi12Pagila from "../testUtils/fixtures/openapi-postgrest12-pagila.json";
import openApi7Anonymous from "../testUtils/fixtures/openapi-postgrest7-anonymous.json";
import openApi7Authenticated from "../testUtils/fixtures/openapi-postgrest7-authenticated.json";
import primaryKeysPagila from "../testUtils/fixtures/primary-keys-pagila.json";
import {
  foreignKeysResponseSchema,
  loginResponseSchema,
  openApiDocumentSchema,
  primaryKeysResponseSchema,
  tableRowsResponseSchema,
} from "./schemas";

describe("openApiDocumentSchema", () => {
  it("accepts a PostgREST 12.2.3 document captured from the live backend", () => {
    const parsed = openApiDocumentSchema.parse(openApi12Pagila);
    expect(parsed.swagger).toBe("2.0");
    expect(Object.keys(parsed.definitions)).toContain("actor");
    expect(parsed.definitions["actor"]?.properties["first_name"]?.type).toBe(
      "string",
    );
  });

  it("accepts a PostgREST 7.0.1 document captured five years earlier", () => {
    const parsed = openApiDocumentSchema.parse(openApi7Authenticated);
    expect(Object.keys(parsed.definitions)).toHaveLength(23);
  });

  it("treats an anonymous document with no `definitions` key as valid but empty", () => {
    // This is the case that produced a blank schema tree and no message at all: the
    // anonymous role can see no tables, so PostgREST omits `definitions` entirely.
    expect(openApi7Anonymous).not.toHaveProperty("definitions");

    const parsed = openApiDocumentSchema.parse(openApi7Anonymous);
    expect(parsed.definitions).toEqual({});
  });

  it("rejects JSON that is not a Swagger document at all", () => {
    // Pointing config.json at a server that answers 200 with something else used to
    // produce an empty tree indistinguishable from "this database has no tables".
    const result = openApiDocumentSchema.safeParse({ hello: "world" });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["swagger"]);
  });

  it("keeps unknown keys rather than failing on a newer PostgREST", () => {
    const parsed = openApiDocumentSchema.parse({
      swagger: "2.0",
      definitions: {},
      somethingPostgrest14Added: true,
    });
    expect(parsed["somethingPostgrest14Added"]).toBe(true);
  });
});

describe("foreignKeysResponseSchema", () => {
  it("accepts the live pagila response", () => {
    const parsed = foreignKeysResponseSchema.parse(foreignKeysPagila);
    expect(parsed.length).toBeGreaterThan(0);
    expect(parsed).toContainEqual({
      constraint_name: "film_actor_film_id_fkey",
      table_name: "film_actor",
      column_name: "film_id",
      foreign_table: "film",
      foreign_column: "film_id",
    });
  });

  it("accepts an empty array -- a database with no foreign keys is legal", () => {
    expect(foreignKeysResponseSchema.parse([])).toEqual([]);
  });

  it("rejects a row missing foreign_column", () => {
    const result = foreignKeysResponseSchema.safeParse([
      {
        constraint_name: "c",
        table_name: "t",
        column_name: "c",
        foreign_table: "f",
      },
    ]);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual([0, "foreign_column"]);
  });
});

describe("primaryKeysResponseSchema", () => {
  it("accepts the live pagila response, including composite keys", () => {
    const parsed = primaryKeysResponseSchema.parse(primaryKeysPagila);
    const filmActor = parsed.find((entry) => entry.table === "film_actor");
    expect(filmActor?.primary_keys).toEqual(["actor_id", "film_id"]);
  });

  it("accepts `[]` as a well-formed answer", () => {
    // The eight-year-old bug in one line: `[]` is *valid*. DbSchema used to do
    // `response.data[0]["primary_keys"]` on it, throw a TypeError, and report
    // "Primary keys function does not exist in database".
    expect(primaryKeysResponseSchema.parse([])).toEqual([]);
  });

  it("rejects an entry with no primary_keys array", () => {
    const result = primaryKeysResponseSchema.safeParse([{ table: "actor" }]);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual([0, "primary_keys"]);
  });

  it("rejects a PostgREST error body served with a 200", () => {
    const result = primaryKeysResponseSchema.safeParse({
      code: "42883",
      message: "function primary_keys() does not exist",
    });
    expect(result.success).toBe(false);
  });
});

describe("loginResponseSchema", () => {
  it("accepts the bare object PostgREST 9+ returns", () => {
    const parsed = loginResponseSchema.parse({
      token: "a.b.c",
      tokenExpiry: 1789357958000,
    });
    expect(parsed).toEqual({ token: "a.b.c", tokenExpiry: 1789357958000 });
  });

  it("accepts the one-element array PostgREST 5-8 returned", () => {
    // Auth.js read `rawResp.data[0]`, which is `undefined` against a modern server.
    const parsed = loginResponseSchema.parse([
      { token: "a.b.c", tokenExpiry: 1789357958000 },
    ]);
    expect(parsed.token).toBe("a.b.c");
  });

  it("rejects a response with no tokenExpiry -- bug 1", () => {
    // `scripts/Authentication.sql`'s login() returns only `{token}`. Auth.js read
    // `data.tokenExpiry`, got undefined, and minted itself a one-hour session.
    const result = loginResponseSchema.safeParse({ token: "a.b.c" });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["tokenExpiry"]);
  });

  it("rejects a tokenExpiry that is not a number", () => {
    const result = loginResponseSchema.safeParse({
      token: "a.b.c",
      tokenExpiry: "soon",
    });
    expect(result.success).toBe(false);
  });

  it("rejects an empty token", () => {
    const result = loginResponseSchema.safeParse({
      token: "",
      tokenExpiry: 1789357958000,
    });
    expect(result.success).toBe(false);
  });

  it("rejects a PostgREST 403 body", () => {
    const result = loginResponseSchema.safeParse({
      code: "28P01",
      message: "invalid user or password",
    });
    expect(result.success).toBe(false);
  });
});

describe("tableRowsResponseSchema", () => {
  it("accepts real pagila rows", () => {
    const parsed = tableRowsResponseSchema.parse([
      {
        actor_id: 1,
        first_name: "PENELOPE",
        last_name: "GUINESS",
        last_update: "2024-09-30T17:32:40.627694+00:00",
      },
    ]);
    expect(parsed[0]?.["first_name"]).toBe("PENELOPE");
  });

  it("accepts nulls, nested objects and arrays", () => {
    const parsed = tableRowsResponseSchema.parse([
      { id: 1, meta: { tags: ["a", "b"], nested: { deep: null } } },
    ]);
    expect(parsed[0]?.["meta"]).toEqual({
      tags: ["a", "b"],
      nested: { deep: null },
    });
  });

  it("rejects a bare object where an array of rows was promised", () => {
    expect(tableRowsResponseSchema.safeParse({ actor_id: 1 }).success).toBe(
      false,
    );
  });

  it("accepts an empty result set", () => {
    expect(tableRowsResponseSchema.parse([])).toEqual([]);
  });
});
