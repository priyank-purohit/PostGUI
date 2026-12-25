/**
 * The saved-query boundary.
 *
 * A saved query reaches this application from two places that anybody can edit -- the
 * `?query=` parameter of a shared link and `localStorage.localHistory` -- and until batch
 * 7 neither was checked. `App.parseURL` did `JSON.parse(query)` on the URL bar's contents
 * inside the constructor, annotated `Nullable<string>` while holding an object, and
 * passed the result to jQuery-QueryBuilder. Malformed JSON threw a `SyntaxError` before
 * `this.state` was assigned; well-formed JSON of the wrong shape threw inside the plugin.
 * Either way the whole tree failed to mount.
 *
 * These tests are the "malformed input" half of ADR 0001 decision 4 for that boundary,
 * plus the two things the rules have to keep doing: convert a query saved by the old
 * builder, and compose the same PostgREST URL the old builder composed.
 */
import { describe, expect, it } from "vitest";

import {
  EMPTY_QUERY,
  buildFilterParam,
  buildKeyFilterParam,
  fieldNamesIn,
  isCompleteQuery,
  operatorLabel,
  operatorOptions,
  parseSavedQuery,
  parseSavedQueryJson,
  takesNoValue,
  toSavedQuery,
  type Query,
} from "./queryRules";

/** `parseSavedQuery` or fail the test -- narrower than `?? throw` at each call site. */
function mustParse(value: unknown): Query {
  const parsed = parseSavedQuery(value);
  if (parsed === null) {
    throw new Error(`expected a query, got ${JSON.stringify(value)}`);
  }
  return parsed;
}

describe("parseSavedQuery, on the current format", () => {
  it("accepts a query and keeps only the declared keys", () => {
    const parsed = parseSavedQuery({
      combinator: "and",
      not: false,
      // `id` and `valueSource` are react-querybuilder's own bookkeeping.
      rules: [
        {
          id: "0a1b",
          valueSource: "value",
          field: "first_name",
          operator: "contains",
          value: "PE",
        },
      ],
    });

    expect(parsed).toEqual({
      combinator: "and",
      not: false,
      rules: [{ field: "first_name", operator: "contains", value: "PE" }],
    });
  });

  it("accepts nested groups", () => {
    const parsed = parseSavedQuery({
      combinator: "and",
      rules: [
        { field: "first_name", operator: "contains", value: "PE" },
        {
          combinator: "or",
          not: true,
          rules: [
            { field: "last_name", operator: "=", value: "GUINESS" },
            { field: "actor_id", operator: ">", value: "150" },
          ],
        },
      ],
    });

    expect(parsed).not.toBeNull();
    expect(fieldNamesIn(mustParse(parsed))).toEqual([
      "first_name",
      "last_name",
      "actor_id",
    ]);
  });

  it("defaults a missing value to the empty string", () => {
    expect(
      parseSavedQuery({
        combinator: "and",
        rules: [{ field: "last_name", operator: "null" }],
      })
    ).toEqual({
      combinator: "and",
      rules: [{ field: "last_name", operator: "null", value: "" }],
    });
  });
});

describe("parseSavedQuery, on malformed input", () => {
  // Every one of these used to be either a TypeError inside jQuery-QueryBuilder or an
  // unhandled `ConfigError`, which unmounted the application.
  const rejected: Array<[string, unknown]> = [
    ["null", null],
    ["undefined", undefined],
    ["a string", "combinator=and"],
    ["a number", 42],
    ["an array", [{ field: "a", operator: "=", value: "b" }]],
    ["an empty object", {}],
    ["a group with no combinator", { rules: [] }],
    [
      "a group whose combinator is not and/or",
      { combinator: "xor", rules: [] },
    ],
    ["a group whose rules are not an array", { combinator: "and", rules: {} }],
    [
      "a rule with no field",
      { combinator: "and", rules: [{ operator: "=", value: "x" }] },
    ],
    [
      "a rule whose field is empty",
      { combinator: "and", rules: [{ field: "", operator: "=", value: "x" }] },
    ],
    [
      "a rule with no operator",
      { combinator: "and", rules: [{ field: "actor_id", value: "1" }] },
    ],
    [
      "a rule naming an operator this build does not have",
      {
        combinator: "and",
        rules: [{ field: "actor_id", operator: "sounds_like", value: "1" }],
      },
    ],
    [
      "a rule whose value is an object",
      {
        combinator: "and",
        rules: [{ field: "actor_id", operator: "=", value: { a: 1 } }],
      },
    ],
    [
      "a nested group that is itself malformed",
      {
        combinator: "and",
        rules: [{ combinator: "and", rules: [{ field: "a" }] }],
      },
    ],
  ];

  for (const [name, value] of rejected) {
    it(`rejects ${name}`, () => {
      expect(parseSavedQuery(value)).toBeNull();
    });
  }

  it("rejects an unknown operator rather than silently composing eq", () => {
    // `translateOperatorToPostgrest` ended in `return "eq"`, so a typo in a hand-edited
    // link quietly became an equality test against the value.
    expect(
      parseSavedQuery({
        combinator: "and",
        rules: [{ field: "actor_id", operator: "≈", value: "1" }],
      })
    ).toBeNull();
  });
});

describe("parseSavedQueryJson", () => {
  it("reads a query out of a string", () => {
    expect(
      parseSavedQueryJson(
        '{"combinator":"and","rules":[{"field":"a","operator":"=","value":"b"}]}'
      )
    ).toEqual({
      combinator: "and",
      rules: [{ field: "a", operator: "=", value: "b" }],
    });
  });

  for (const text of ["", "{", "not json at all", "[1,2,3]", '"a string"']) {
    it(`returns null rather than throwing on ${JSON.stringify(text)}`, () => {
      expect(parseSavedQueryJson(text)).toBeNull();
    });
  }
});

describe("the jQuery-QueryBuilder format", () => {
  /**
   * Read out of `localStorage.localHistory` on the running application, immediately
   * before this batch replaced the builder. Not hand-written.
   */
  const savedBeforeTheMigration = {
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

  it("converts a query saved by the old builder", () => {
    expect(parseSavedQuery(savedBeforeTheMigration)).toEqual({
      combinator: "and",
      not: false,
      rules: [{ field: "first_name", operator: "=", value: "PENELOPE" }],
    });
  });

  it("produces the URL the old builder produced for it", () => {
    // The 2019 code's URL for this query, verbatim from the same history entry.
    expect(buildFilterParam(mustParse(savedBeforeTheMigration))).toBe(
      "and=(first_name.eq.PENELOPE)"
    );
  });

  it("converts nested groups and every operator name", () => {
    const converted = parseSavedQuery({
      condition: "AND",
      not: false,
      valid: true,
      rules: [
        { id: "a", field: "a", operator: "contains", value: "PE" },
        {
          condition: "OR",
          not: true,
          rules: [
            { id: "b", field: "b", operator: "is_not_null" },
            { id: "c", field: "c", operator: "greater_or_equal", value: "3" },
          ],
        },
      ],
    });

    expect(converted).toEqual({
      combinator: "and",
      not: false,
      rules: [
        { field: "a", operator: "contains", value: "PE" },
        {
          combinator: "or",
          not: true,
          rules: [
            { field: "b", operator: "notNull", value: "" },
            { field: "c", operator: ">=", value: "3" },
          ],
        },
      ],
    });
  });

  it("falls back to `id` when a rule has no `field`", () => {
    expect(
      parseSavedQuery({
        condition: "OR",
        rules: [{ id: "last_name", operator: "equal", value: "X" }],
      })
    ).toEqual({
      combinator: "or",
      not: false,
      rules: [{ field: "last_name", operator: "=", value: "X" }],
    });
  });

  it("rejects a legacy query naming an operator that was never mapped", () => {
    expect(
      parseSavedQuery({
        condition: "AND",
        rules: [{ id: "a", field: "a", operator: "between", value: "1,2" }],
      })
    ).toBeNull();
  });
});

describe("buildFilterParam", () => {
  const of = (
    field: string,
    operator: string,
    value: string | null = ""
  ): Query => ({ combinator: "and", rules: [{ field, operator, value }] });

  /**
   * Every expectation on the left was read off the running 2019 application before the
   * swap, by building the rule in jQuery-QueryBuilder and pressing Submit. They are the
   * parity contract, not a restatement of the implementation.
   */
  it.each([
    ["=", "PENELOPE", "and=(first_name.eq.PENELOPE)"],
    ["!=", "NICK", "and=(first_name.neq.NICK)"],
    ["contains", "PE", "and=(first_name.ilike.*PE*)"],
    ["in", "NICK,ED", "and=(first_name.in.(NICK,ED))"],
    ["null", null, "and=(first_name.is.null)"],
    ["notNull", null, "and=(first_name.not.is.null)"],
  ])("composes %s", (operator, value, expected) => {
    expect(buildFilterParam(of("first_name", operator, value))).toBe(expected);
  });

  it("quotes a value carrying a non-word character", () => {
    // Live reading from the old builder: and=(first_name.eq."O'HARA")
    expect(buildFilterParam(of("first_name", "=", "O'HARA"))).toBe(
      'and=(first_name.eq."O\'HARA")'
    );
  });

  it("leaves the user's own wildcards alone", () => {
    // `*` is a non-word character, so this is also quoted -- and that is correct.
    // Inside `and=(...)` PostgREST strips the quotes before matching, so the wildcards
    // still apply: `/film?and=(title.ilike."ACAD*")` returns ACADEMY DINOSAUR on a live
    // v16.3 server. (The bare `title=ilike."ACAD*"` form does *not* strip them, which is
    // a real difference between the two filter syntaxes and the reason this quoting rule
    // is only safe because every URL this builder composes uses `and=(...)`.)
    expect(buildFilterParam(of("title", "contains", "ACAD*"))).toBe(
      'and=(title.ilike."ACAD*")'
    );
  });

  it("composes a nested group the way the old builder did", () => {
    // Live reading, same rules, from the pre-migration application.
    const query: Query = {
      combinator: "and",
      not: false,
      rules: [
        { field: "first_name", operator: "contains", value: "PE" },
        {
          combinator: "or",
          not: false,
          rules: [
            { field: "last_name", operator: "=", value: "GUINESS" },
            { field: "actor_id", operator: ">", value: "150" },
          ],
        },
      ],
    };

    expect(buildFilterParam(query)).toBe(
      "and=(first_name.ilike.*PE*,or(last_name.eq.GUINESS,actor_id.gt.150))"
    );
  });

  it("prefixes a negated group with not.", () => {
    expect(
      buildFilterParam({
        combinator: "or",
        not: true,
        rules: [{ field: "a", operator: "=", value: "1" }],
      })
    ).toBe("not.or=(a.eq.1)");
  });

  describe("array columns", () => {
    it("wraps the value in a PostgreSQL array literal", () => {
      expect(
        buildFilterParam(of("special_features", "arrayContains", "Trailers"))
      ).toBe("and=(special_features.cs.{Trailers})");
    });

    it("takes a comma-separated list, like in", () => {
      expect(
        buildFilterParam(
          of("special_features", "arrayOverlaps", "Trailers,Commentaries")
        )
      ).toBe("and=(special_features.ov.{Trailers,Commentaries})");
    });

    it("does not double-wrap a value the user has already braced", () => {
      expect(
        buildFilterParam(
          of("special_features", "arrayContainedBy", "{Trailers}")
        )
      ).toBe("and=(special_features.cd.{Trailers})");
    });
  });

  describe("values and names the URL or PostgREST would misread", () => {
    /**
     * The filter as PostgREST receives it. Its query-string parser splits on `;` as well
     * as on `&`, reads `+` as a space and decodes `%XX` once, and `URL` drops everything
     * after a `#` and any tab or line break, exactly as `fetch` does.
     */
    function received(query: Query): string {
      const url = new URL(
        `http://localhost:3001/t?${String(buildFilterParam(query))}&limit=5`
      );
      const [filter = "", ...rest] = url.search.slice(1).split(/[&;]/);
      expect(rest).toEqual(["limit=5"]);
      return new URLSearchParams(filter).get("and") ?? "";
    }

    const awkward = "a&b#c+d%e%25f=g?h;i é\tj\nk";

    it.each([
      ["=", `(v.eq."${awkward}")`],
      ["!=", `(v.neq."${awkward}")`],
      ["<", `(v.lt.${awkward})`],
      [">", `(v.gt.${awkward})`],
      ["<=", `(v.lte.${awkward})`],
      [">=", `(v.gte.${awkward})`],
      ["contains", `(v.ilike."*${awkward}*")`],
      ["in", `(v.in.(${awkward}))`],
      ["matchesRegex", `(v.match.${awkward})`],
      ["arrayContains", `(v.cs.{${awkward}})`],
      ["arrayContainedBy", `(v.cd.{${awkward}})`],
      ["arrayOverlaps", `(v.ov.{${awkward}})`],
    ])("delivers a %s value as it was typed", (operator, expected) => {
      expect(received(of("v", operator, awkward))).toBe(expected);
    });

    it("encodes each character once, however deep the rule is", () => {
      expect(
        buildFilterParam({
          combinator: "and",
          rules: [
            {
              combinator: "or",
              rules: [{ field: "a", operator: "=", value: "R&D 100%25" }],
            },
          ],
        })
      ).toBe('and=(or(a.eq."R%26D 100%2525"))');
    });

    /** `Downloads` finds the row limit in the URL by looking for `limit=`. */
    it("never writes limit= for a value that says it", () => {
      expect(buildFilterParam(of("v", "contains", "limit=5"))).not.toContain(
        "limit="
      );
    });

    it("escapes a quote and a backslash inside the quotes it adds", () => {
      expect(received(of("v", "=", 'a"b\\c'))).toBe('(v.eq."a\\"b\\\\c")');
    });

    it("finds a backslash with contains, where LIKE would have eaten it", () => {
      // Twice: once for LIKE, whose escape character it is, and once for PostgREST.
      expect(received(of("v", "contains", "C:\\temp"))).toBe(
        '(v.ilike."*C:\\\\\\\\temp*")'
      );
    });

    it("quotes a comparison or a pattern that a comma or a bracket would end", () => {
      expect(received(of("v", ">", "Smith, John"))).toBe(
        '(v.gt."Smith, John")'
      );
      expect(received(of("v", "matchesRegex", "^(PE|NI)\\w"))).toBe(
        '(v.match."^(PE|NI)\\\\w")'
      );
      expect(received(of("v", ">", "{12}x"))).toBe('(v.gt."{12}x")');
    });

    it("quotes an array literal that has a brace inside", () => {
      expect(received(of("v", "arrayContains", '"{A}",b'))).toBe(
        '(v.cs."{\\"{A}\\",b}")'
      );
    });

    it("leaves a comparison alone when it already reads correctly", () => {
      expect(received(of("v", ">", "2024-01-31T10:00:00+00:00"))).toBe(
        "(v.gt.2024-01-31T10:00:00+00:00)"
      );
      expect(received(of("v", "matchesRegex", "^PE\\w+$"))).toBe(
        "(v.match.^PE\\w+$)"
      );
      // Quoted by hand, which was the only way to say this before.
      expect(received(of("v", ">", '"Smith, John"'))).toBe(
        '(v.gt."Smith, John")'
      );
    });

    it.each([
      ["R&D", '("R&D".eq.1)'],
      ["100%", '("100%".eq.1)'],
      ["a.b", '("a.b".eq.1)'],
      ["cost (CAD)", '("cost (CAD)".eq.1)'],
      ['5" pipe\\', '("5\\" pipe\\\\".eq.1)'],
      // PostgREST reads these without quotes, so they are written as they always were.
      ["zip code", "(zip code.eq.1)"],
      ["first-name", "(first-name.eq.1)"],
      ["année", "(année.eq.1)"],
    ])("names the column %s", (field, expected) => {
      expect(received(of(field, "=", "1"))).toBe(expected);
    });
  });

  it("refuses an incomplete query, which is the Incomplete query snackbar", () => {
    expect(buildFilterParam(EMPTY_QUERY)).toBeNull();
    expect(buildFilterParam(of("first_name", "=", ""))).toBeNull();
    expect(buildFilterParam(of("first_name", "=", "   "))).toBeNull();
    expect(
      buildFilterParam({
        combinator: "and",
        rules: [
          { field: "a", operator: "=", value: "1" },
          { combinator: "or", rules: [] },
        ],
      })
    ).toBeNull();
  });
});

describe("buildKeyFilterParam", () => {
  /** What PostgREST is handed, read the way it reads a query string. See `received` above. */
  function received(filter: string): string {
    const url = new URL(`http://localhost:3001/t?${filter}`);
    const parts = url.search.slice(1).split(/[&;]/);
    expect(parts).toHaveLength(1);
    return new URLSearchParams(parts[0]).get("and") ?? "";
  }

  it("writes an ordinary key exactly as it has always been written", () => {
    expect(buildKeyFilterParam([["actor_id", 1]])).toBe("and=(actor_id.eq.1)");
    expect(
      buildKeyFilterParam([
        ["actor_id", 1],
        ["film_id", 23],
      ])
    ).toBe("and=(actor_id.eq.1,film_id.eq.23)");
  });

  /**
   * Each of these reached another row, several rows or none before. The second column of
   * the address is what a bracket in the first used to cut off.
   */
  it.each([
    ["A+B", '(id.eq."A+B",line.eq.1)'],
    ["jane+work@example.com", '(id.eq."jane+work@example.com",line.eq.1)'],
    ["A)", '(id.eq."A)",line.eq.1)'],
    ["Bolt (M6)", '(id.eq."Bolt (M6)",line.eq.1)'],
    ["A,B", '(id.eq."A,B",line.eq.1)'],
    ["A&B", '(id.eq."A&B",line.eq.1)'],
    ["A#B", '(id.eq."A#B",line.eq.1)'],
    ["A;B", '(id.eq."A;B",line.eq.1)'],
    ["%41", '(id.eq."%41",line.eq.1)'],
    ["50%25", '(id.eq."50%25",line.eq.1)'],
    ['"A"', '(id.eq."\\"A\\"",line.eq.1)'],
    ['"A\\B"', '(id.eq."\\"A\\\\B\\"",line.eq.1)'],
    ["A\tB", '(id.eq."A\tB",line.eq.1)'],
    ["A\nB", '(id.eq."A\nB",line.eq.1)'],
    [" A ", '(id.eq." A ",line.eq.1)'],
    [
      "2026-01-02T03:04:05+00:00",
      '(id.eq."2026-01-02T03:04:05+00:00",line.eq.1)',
    ],
  ])("delivers the key %j as it is", (value, expected) => {
    expect(
      received(
        buildKeyFilterParam([
          ["id", value],
          ["line", 1],
        ])
      )
    ).toBe(expected);
  });

  it("addresses a row whose key is the empty string, which no builder rule may be", () => {
    expect(
      buildFilterParam({
        combinator: "and",
        rules: [{ field: "id", operator: "=", value: "" }],
      })
    ).toBeNull();
    expect(received(buildKeyFilterParam([["id", ""]]))).toBe("(id.eq.)");
    expect(received(buildKeyFilterParam([["id", " "]]))).toBe('(id.eq." ")');
  });

  it("spells a number and a boolean the way JSON printed them", () => {
    expect(
      received(
        buildKeyFilterParam([
          ["a", -7],
          ["b", 1.5],
          ["c", true],
        ])
      )
    ).toBe('(a.eq."-7",b.eq."1.5",c.eq.true)');
  });

  /**
   * Outside `and=(...)` PostgREST 16.3 takes the first four for its own parameters and
   * ignores the filter, which leaves a PATCH or a DELETE with none.
   */
  it.each([
    "limit",
    "offset",
    "columns",
    "on_conflict",
    "select",
    "order",
    "and",
    "or",
    "not",
  ])(
    "keeps a column called %s inside the brackets, where it is a column",
    (column) => {
      const filter = buildKeyFilterParam([[column, "x"]]);
      expect(filter.startsWith("and=")).toBe(true);
      expect(received(filter)).toBe(`(${column}.eq.x)`);
    }
  );

  it("quotes a column name PostgREST would misread, by the same rule as a filter", () => {
    expect(received(buildKeyFilterParam([["cost (CAD)", "1"]]))).toBe(
      '("cost (CAD)".eq.1)'
    );
    expect(received(buildKeyFilterParam([["R&D", "1"]]))).toBe('("R&D".eq.1)');
  });
});

describe("isCompleteQuery", () => {
  it("does not require a value for the null tests", () => {
    expect(
      isCompleteQuery({
        combinator: "and",
        rules: [{ field: "a", operator: "null", value: "" }],
      })
    ).toBe(true);
  });

  it("is false for a group with no rules", () => {
    expect(isCompleteQuery(EMPTY_QUERY)).toBe(false);
  });
});

describe("operators", () => {
  it("keeps the caller's order, because the first entry is the default", () => {
    expect(operatorOptions(["notNull", "=", "in"]).map((o) => o.name)).toEqual([
      "notNull",
      "=",
      "in",
    ]);
  });

  it("drops a name it cannot compose", () => {
    expect(operatorOptions(["=", "sounds_like"]).map((o) => o.name)).toEqual([
      "=",
    ]);
  });

  it("knows which operators take no value", () => {
    expect(takesNoValue("null")).toBe(true);
    expect(takesNoValue("notNull")).toBe(true);
    expect(takesNoValue("contains")).toBe(false);
  });

  it("labels current and legacy names, for the history pane", () => {
    expect(operatorLabel("notNull")).toBe("is not null");
    // `localStorage` still holds entries written with jQuery-QueryBuilder's names.
    expect(operatorLabel("is_not_null")).toBe("is not null");
    expect(operatorLabel("greater_or_equal")).toBe(">=");
    // Anything else is shown as it is rather than mislabelled.
    expect(operatorLabel("nonsense")).toBe("nonsense");
  });
});

describe("toSavedQuery", () => {
  it("drops the builder's internal ids before the query is written down", () => {
    const fromTheBuilder: Query = {
      id: "group-uuid",
      combinator: "and",
      not: false,
      rules: [
        {
          id: "rule-uuid",
          valueSource: "value",
          field: "a",
          operator: "=",
          value: "1",
        },
      ],
    };

    expect(JSON.stringify(toSavedQuery(fromTheBuilder))).toBe(
      '{"combinator":"and","not":false,"rules":[{"field":"a","operator":"=","value":"1"}]}'
    );
  });
});
