/**
 * The point of the batch, as an assertion: the four states are told apart in words.
 */
import { describe, expect, it } from "vitest";

import type { ApiFailure } from "./errors";
import { describeEmpty, describeFailure } from "./messages";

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
