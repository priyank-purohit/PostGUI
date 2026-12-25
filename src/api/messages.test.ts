/**
 * The point of the batch, as an assertion: the four states are told apart in words.
 */
import { describe, expect, it } from "vitest";

import type { ApiFailure } from "./errors";
import {
  describeEmpty,
  describeFailure,
  describeLockedRow,
  describeLockedRows,
  describeWriteMiss,
} from "./messages";

const URL = "http://localhost:3001/rpc/primary_keys";

const unreachable: ApiFailure = {
  kind: "unreachable",
  url: URL,
  detail: "fetch failed",
};
const missing: ApiFailure = {
  kind: "missing",
  url: URL,
  status: 404,
  body: null,
};
const malformed: ApiFailure = {
  kind: "malformed",
  url: URL,
  detail: "0.primary_keys: Invalid input",
};

describe("primary_keys -- the four states the old code conflated", () => {
  const sentences = [
    describeFailure(unreachable, "primary_keys"),
    describeFailure(missing, "primary_keys"),
    describeEmpty("primary_keys"),
    describeFailure(malformed, "primary_keys"),
  ];

  it("produces four different sentences", () => {
    expect(new Set(sentences).size).toBe(4);
  });

  it("only blames a missing function when the server actually said 404", () => {
    const claimsMissingFunction = sentences.filter((sentence) =>
      sentence.includes("no primary_keys() function")
    );
    expect(claimsMissingFunction).toEqual([
      describeFailure(missing, "primary_keys"),
    ]);
  });

  it("says the server is unreachable when it is unreachable", () => {
    expect(describeFailure(unreachable, "primary_keys")).toContain(
      "Cannot reach the database"
    );
  });

  it("says the answer was empty when it was empty, and mentions row editing", () => {
    expect(describeEmpty("primary_keys")).toContain("no primary keys");
    expect(describeEmpty("primary_keys")).toContain("row editing");
  });

  it("says the shape was wrong when the shape was wrong, and quotes the field", () => {
    expect(describeFailure(malformed, "primary_keys")).toContain(
      "0.primary_keys"
    );
  });
});

describe("endpoint-specific wording", () => {
  it("never blames a missing function for the schema document, which has none", () => {
    const sentence = describeFailure(
      {
        kind: "missing",
        url: "http://localhost:3001/",
        status: 404,
        body: null,
      },
      "schema"
    );
    expect(sentence).toContain("No PostgREST API");
    expect(sentence).not.toContain("() function");
  });

  it("distinguishes 'not authorized to call it' from 'it does not exist'", () => {
    const forbidden = describeFailure(
      {
        kind: "unauthorized",
        url: URL,
        status: 403,
        body: {
          code: "42501",
          message: "permission denied",
          details: null,
          hint: null,
        },
      },
      "primary_keys"
    );
    expect(forbidden).toContain("exists");
    expect(forbidden).toContain("permission denied");
    expect(forbidden).not.toEqual(describeFailure(missing, "primary_keys"));
  });

  it("tells an anonymous user that an empty schema may just mean 'log in'", () => {
    expect(describeEmpty("schema")).toContain("log in");
  });
});

describe("a write that did not do what was asked", () => {
  const where = "code = A+B";
  const sentences = [
    describeWriteMiss("change", where, { kind: "none" }),
    describeWriteMiss("delete", where, { kind: "none" }),
    describeWriteMiss("change", where, { kind: "refused" }),
    describeWriteMiss("delete", where, { kind: "refused" }),
    describeWriteMiss("change", where, {
      kind: "others",
      rows: ["code = A B"],
    }),
    describeWriteMiss("delete", where, {
      kind: "others",
      rows: ["code = A B"],
    }),
    describeWriteMiss("delete", where, {
      kind: "others",
      rows: ["grp = A and line = 1", "grp = A and line = 2"],
    }),
  ];

  it("has a sentence of its own for each, and every one names the row that was picked", () => {
    expect(new Set(sentences).size).toBe(sentences.length);
    for (const sentence of sentences) {
      expect(sentence).toContain(where);
    }
  });

  it("says that nothing happened when nothing happened", () => {
    expect(sentences[0]).toMatch(/^Nothing was changed/);
    expect(sentences[1]).toMatch(/^Nothing was deleted/);
    expect(sentences[2]).toMatch(/^Nothing was changed.*more than one row/);
  });

  it("names five rows and counts the rest", () => {
    const rows = [1, 2, 3, 4, 5, 6, 7].map((n) => `id = ${String(n)}`);
    expect(
      describeWriteMiss("change", where, { kind: "others", rows })
    ).toContain(
      "It changed: id = 1; id = 2; id = 3; id = 4; id = 5; and 2 more."
    );
  });

  it("names the rows that were written instead", () => {
    expect(sentences[4]).toContain("changed a row with a different key");
    expect(sentences[4]).toContain("the one where code = A B");
    expect(sentences[6]).toContain("deleted 2 rows");
    expect(sentences[6]).toContain(
      "It deleted: grp = A and line = 1; grp = A and line = 2."
    );
  });
});

describe("a row that cannot be edited", () => {
  it("says why, differently for each reason", () => {
    const reasons = [
      describeLockedRow("inexact"),
      describeLockedRow("duplicate"),
      describeLockedRow("unaddressable"),
    ];
    expect(new Set(reasons).size).toBe(3);
    expect(reasons[0]).toContain("9007199254740991");
    expect(reasons[1]).toContain("the same key as another row");
    expect(reasons[2]).toContain("a list or an object");
  });

  it("counts them in the singular and in the plural", () => {
    expect(describeLockedRows("inexact", 1)).toMatch(
      /^1 of these rows cannot be edited or deleted\. Its key/
    );
    expect(describeLockedRows("inexact", 2)).toMatch(
      /^2 of these rows cannot be edited or deleted\. Their key/
    );
    expect(describeLockedRows("duplicate", 2)).toContain("They have");
  });
});
