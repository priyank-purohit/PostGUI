/**
 * What the exported bytes are.
 *
 * Every expectation in this file was produced by the implementation it replaces --
 * `json2csv` 5.0.7 and `js2xmlparser` 4.0.1, run in node against the same input -- and
 * then pasted here as a literal. That is the point: the libraries are gone from
 * `package.json`, so the only way their output can keep being the contract is for it to
 * be written down somewhere that fails when it changes.
 *
 * Batch 8 also ran the two implementations side by side over the live pagila database
 * -- 51,805 `rental` rows, 5,000 `payment` rows, `film` with its `text[]` column,
 * `actor_info` with its `jsonb` one, both delimiters, header and no header, and an empty
 * row set -- and every one of the 22 comparisons was byte-identical. That run is in
 * `report/batches/08-exports.md`; this file is the part of it that survives the
 * dependencies.
 */
import { describe, expect, it } from "vitest";

import type { TableRow } from "../api/schemas";
import {
  columnValues,
  delimitedChunks,
  ExportError,
  exportFileName,
  fastaChunks,
  jsonChunks,
  xmlChunks,
} from "./exportFormats";

function text(chunks: Iterable<string>): string {
  let out = "";
  for (const chunk of chunks) {
    out += chunk;
  }
  return out;
}

/** Ten pagila `actor` rows, trimmed to three. Real values, real timestamp format. */
const actors: TableRow[] = [
  {
    actor_id: 1,
    first_name: "PENELOPE",
    last_name: "GUINESS",
    last_update: "2024-09-30T17:32:40.627694+00:00",
  },
  {
    actor_id: 3,
    first_name: "ED",
    last_name: "CHASE",
    last_update: "2026-07-01T14:47:47.440506+00:00",
  },
];
const actorColumns = ["actor_id", "first_name", "last_name", "last_update"];

/**
 * Everything a PostgREST row can hold that the writers treat specially, in one row:
 * an embedded quote, an embedded delimiter, a number, a float, a boolean, a null, an
 * empty string, a newline, a `text[]`, a `jsonb` object, XML's two escapable characters,
 * and a tab.
 */
const edge: TableRow[] = [
  {
    s: 'he said "hi"',
    c: "a,b",
    n: 42,
    f: 1.5,
    b: true,
    z: null,
    e: "",
    nl: "line1\nline2",
    arr: ["Trailers", "Deleted Scenes"],
    obj: { a: 1, b: [2, 3] },
    amp: "R&D <tag> 'q'",
    tab: "a\tb",
  },
];
describe("delimitedChunks", () => {
  it("quotes the header and every string cell, always", () => {
    expect(
      text(
        delimitedChunks(actors, {
          columns: actorColumns,
          delimiter: ",",
          header: true,
        })
      )
    ).toBe(
      '"actor_id","first_name","last_name","last_update"\n' +
        '1,"PENELOPE","GUINESS","2024-09-30T17:32:40.627694+00:00"\n' +
        '3,"ED","CHASE","2026-07-01T14:47:47.440506+00:00"'
    );
  });

  it("omits the header row without leaving a blank line behind", () => {
    expect(
      text(
        delimitedChunks(actors, {
          columns: actorColumns,
          delimiter: ",",
          header: false,
        })
      ).startsWith('1,"PENELOPE"')
    ).toBe(true);
  });

  it("writes no trailing newline", () => {
    const csv = text(
      delimitedChunks(actors, {
        columns: actorColumns,
        delimiter: ",",
        header: true,
      })
    );
    expect(csv.endsWith("\n")).toBe(false);
  });

  /**
   * The distinction most CSV writers throw away. `json2csv` returned `undefined` for
   * null, which its joiner rendered as nothing at all, while an empty string went
   * through the normal string path and came out quoted -- so the two are still
   * distinguishable in the file.
   */
  it("writes null as an empty field and an empty string as a quoted one", () => {
    const csv = text(
      delimitedChunks(edge, {
        columns: ["z", "e"],
        delimiter: ",",
        header: false,
      })
    );
    expect(csv).toBe(',""');
  });

  it("JSON-encodes arrays and objects, then quotes them as strings", () => {
    expect(
      text(
        delimitedChunks(edge, {
          columns: ["arr", "obj"],
          delimiter: ",",
          header: false,
        })
      )
    ).toBe('"[""Trailers"",""Deleted Scenes""]","{""a"":1,""b"":[2,3]}"');
  });

  it("doubles an embedded quote and leaves an embedded newline alone", () => {
    expect(
      text(
        delimitedChunks(edge, {
          columns: ["s", "nl"],
          delimiter: ",",
          header: false,
        })
      )
    ).toBe('"he said ""hi""","line1\nline2"');
  });

  it("uses the delimiter it is given, and does not quote around it", () => {
    expect(
      text(
        delimitedChunks(actors.slice(0, 1), {
          columns: actorColumns,
          delimiter: "\t",
          header: false,
        })
      )
    ).toBe('1\t"PENELOPE"\t"GUINESS"\t"2024-09-30T17:32:40.627694+00:00"');
  });

  /** `processRow` returned `undefined` for a row with nothing in it, and it was filtered. */
  it("drops a row whose every exported column is null", () => {
    const rows: TableRow[] = [
      { a: null, b: null },
      { a: 1, b: null },
    ];
    expect(
      text(
        delimitedChunks(rows, {
          columns: ["a", "b"],
          delimiter: ",",
          header: false,
        })
      )
    ).toBe("1,");
  });

  it("emits the header alone when there are no rows", () => {
    expect(
      text(
        delimitedChunks([], {
          columns: ["a", "b"],
          delimiter: ",",
          header: true,
        })
      )
    ).toBe('"a","b"');
  });

  it("exports only the visible columns, in the order given", () => {
    expect(
      text(
        delimitedChunks(actors.slice(0, 1), {
          columns: ["last_name", "actor_id"],
          delimiter: ",",
          header: true,
        })
      )
    ).toBe('"last_name","actor_id"\n"GUINESS",1');
  });
});

describe("jsonChunks", () => {
  it("is JSON.stringify of the array, assembled a row at a time", () => {
    expect(text(jsonChunks(actors))).toBe(JSON.stringify(actors));
    expect(text(jsonChunks(edge))).toBe(JSON.stringify(edge));
    expect(text(jsonChunks([]))).toBe("[]");
  });

  it("yields one chunk per row plus the two brackets", () => {
    expect([...jsonChunks(actors)]).toHaveLength(4);
  });

  /**
   * JSON export ignores the visible-column selection and writes whole rows. That is
   * what shipped -- `downloadTableAsJSON` never looked at `columns` -- and it is
   * arguably the right answer for a format whose point is fidelity. It is asserted
   * rather than assumed, because the CSV path does the opposite.
   */
  it("writes every key in the row, not just the visible columns", () => {
    expect(text(jsonChunks(edge))).toContain('"tab":"a\\tb"');
  });
});

describe("xmlChunks", () => {
  it("wraps a record per row inside a root of the same name", () => {
    expect(text(xmlChunks(actors.slice(0, 1), "actor"))).toBe(
      "<?xml version='1.0'?>\n" +
        "<actor>\n" +
        "    <actor>\n" +
        "        <actor_id>1</actor_id>\n" +
        "        <first_name>PENELOPE</first_name>\n" +
        "        <last_name>GUINESS</last_name>\n" +
        "        <last_update>2024-09-30T17:32:40.627694+00:00</last_update>\n" +
        "    </actor>\n" +
        "</actor>"
    );
  });

  it("declares the document with single quotes, as xmlcreate did", () => {
    expect(text(xmlChunks([], "t")).startsWith("<?xml version='1.0'?>")).toBe(
      true
    );
  });

  it("collapses an empty row set to a self-closing root", () => {
    expect(text(xmlChunks([], "t"))).toBe("<?xml version='1.0'?>\n<t/>");
  });

  it("renders an array as repeated sibling elements", () => {
    expect(text(xmlChunks(edge, "e"))).toContain(
      "        <arr>Trailers</arr>\n        <arr>Deleted Scenes</arr>\n"
    );
  });

  it("renders an empty array as no element at all", () => {
    expect(text(xmlChunks([{ a: [], b: 1 }], "e"))).not.toContain("<a");
  });

  it("nests an object and self-closes an empty one", () => {
    expect(text(xmlChunks(edge, "e"))).toContain(
      "        <obj>\n            <a>1</a>\n            <b>2</b>\n            <b>3</b>\n        </obj>\n"
    );
    expect(text(xmlChunks([{ o: {} }], "e"))).toContain("        <o/>\n");
  });

  it("writes null as the text `null`, and an empty string as a self-closing element", () => {
    expect(text(xmlChunks([{ z: null, e: "" }], "e"))).toContain(
      "        <z>null</z>\n        <e/>\n"
    );
  });

  /**
   * `js2xmlparser` escaped `&` and `<` and nothing else -- not `>`, not `"`, not `'`.
   * A bare `>` in character data is legal XML (only `]]>` is forbidden), so this is
   * reproduced rather than tightened: a spreadsheet full of `&gt;` where the 2019
   * export had `>` would be a change no one asked for.
   */
  it("escapes & and < in text, and deliberately leaves > and quotes alone", () => {
    expect(text(xmlChunks([{ amp: "R&D <tag> 'q' \"r\"" }], "e"))).toContain(
      "<amp>R&amp;D &lt;tag> 'q' \"r\"</amp>"
    );
  });

  it("escapes the > of ]]>, which is the one place it is not allowed", () => {
    expect(text(xmlChunks([{ v: "a]]>b > c ]] >" }], "e"))).toContain(
      "<v>a]]&gt;b > c ]] ></v>"
    );
  });

  it("writes a carriage return as &#13;, so that a parser gives it back", () => {
    const xml = text(xmlChunks([{ v: "one\r\ntwo\tthree" }], "e"));
    expect(xml).toContain("<v>one&#13;\ntwo\tthree</v>");
    const parsed = new DOMParser().parseFromString(xml, "application/xml");
    expect(parsed.querySelector("v")?.textContent).toBe("one\r\ntwo\tthree");
  });

  it.each([
    ["U+0000", "\u0000"],
    ["U+0001", "\u0001"],
    ["U+000B", "\u000b"],
    ["U+001F", "\u001f"],
    ["U+D83D", "\ud83d"],
    ["U+DE00", "\ude00"],
    ["U+FFFE", "\ufffe"],
    ["U+FFFF", "\uffff"],
  ])("refuses %s, naming the column that holds it", (code, character) => {
    const rows: TableRow[] = [{ id: 1, notes: `a${character}b` }];
    expect(() => text(xmlChunks(rows, "t"))).toThrow(ExportError);
    expect(() => text(xmlChunks(rows, "t"))).toThrow(
      `The column "notes" holds a character that XML cannot represent (${code}), so this table cannot be exported as XML.`
    );
  });

  it("names the column when the character is inside an array or an object", () => {
    expect(() => text(xmlChunks([{ tags: ["a", "\u0001"] }], "t"))).toThrow(
      'The column "tags" holds'
    );
    expect(() =>
      text(xmlChunks([{ doc: { note: { by: "\u0001" } } }], "t"))
    ).toThrow('The column "doc" holds');
  });

  it("leaves every character XML does allow as it is", () => {
    const allowed = "\t\n ~\u007f\u0085\u2028\ud7ff\ue000\ufffd😀\u{10ffff}";
    expect(text(xmlChunks([{ v: allowed }], "e"))).toContain(
      `<v>${allowed}</v>`
    );
  });

  it("writes no trailing newline", () => {
    expect(text(xmlChunks(actors, "actor")).endsWith("</actor>")).toBe(true);
  });

  /**
   * The one deliberate behaviour change. `js2xmlparser` threw here too, but
   * `Downloads.js` swallowed the throw in a `console.error`, so the Download button
   * silently did nothing. The message is now shown to the user.
   */
  it("refuses a column name that cannot be an XML element name", () => {
    expect(() => text(xmlChunks([{ "my column": 1 }], "t"))).toThrow(
      ExportError
    );
    expect(() => text(xmlChunks([{ a: 1 }], "my table"))).toThrow(
      /cannot be an XML element name/
    );
  });
});

describe("fastaChunks", () => {
  it("builds the header from every visible column except the sequence", () => {
    const rows: TableRow[] = [
      { id: 1, name: "alpha", nucleotide_seq: "ACGT" },
      { id: 2, name: "beta", nucleotide_seq: "TTTT" },
    ];
    expect(
      text(
        fastaChunks(rows, {
          columns: ["id", "name", "nucleotide_seq"],
          sequenceColumn: "nucleotide_seq",
        })
      )
    ).toBe(">1|alpha\nACGT\n>2|beta\nTTTT\n");
  });

  it("stringifies a non-scalar header column the way `+` did", () => {
    const rows: TableRow[] = [{ tags: ["x", "y"], z: null, seq: "AC" }];
    expect(
      text(
        fastaChunks(rows, {
          columns: ["tags", "z", "seq"],
          sequenceColumn: "seq",
        })
      )
    ).toBe(">x,y|null\nAC\n");
  });
});

describe("columnValues", () => {
  const rows: TableRow[] = [
    { v: "PENELOPE" },
    { v: "NICK WAHLBERG" },
    { v: "PENELOPE" },
    { v: 42 },
    { v: null },
    { v: "" },
  ];

  it("quotes any value with a character outside [A-Za-z0-9_]", () => {
    expect(columnValues(rows, "v", false)).toBe(
      'PENELOPE,"NICK WAHLBERG",PENELOPE,42,null,'
    );
  });

  it("deduplicates while keeping first-seen order", () => {
    expect(columnValues(rows, "v", true)).toBe(
      'PENELOPE,"NICK WAHLBERG",42,null,'
    );
  });

  it("deduplicates arrays by what they copy as, not by identity", () => {
    const lists: TableRow[] = [
      { v: ["Trailers", "Commentaries"] },
      { v: ["Trailers"] },
      { v: ["Trailers", "Commentaries"] },
      { v: ["Commentaries", "Trailers"] },
      { v: null },
      { v: ["Trailers"] },
      { v: null },
    ];
    expect(columnValues(lists, "v", true)).toBe(
      '"Trailers,Commentaries",Trailers,"Commentaries,Trailers",null'
    );
    expect(columnValues(lists, "v", false).match(/Trailers/g)).toHaveLength(5);
  });

  it("keeps one of two values that copy as the same word", () => {
    const rowsOfBoth: TableRow[] = [{ v: "null" }, { v: null }, { v: "NULL" }];
    expect(columnValues(rowsOfBoth, "v", true)).toBe("null,NULL");
  });

  /**
   * Two quirks kept on purpose, because the output is pasted into the query builder's
   * `in` operator and changing it would change queries people have saved: `null`
   * copies as the bare word, and an embedded quote is not escaped.
   */
  it("does not escape a quote inside a value", () => {
    expect(columnValues([{ v: 'a"b' }], "v", false)).toBe('"a"b"');
  });

  it("copies an empty value as nothing at all", () => {
    expect(columnValues([{ v: "" }, { v: "x" }], "v", false)).toBe(",x");
  });
});

describe("exportFileName", () => {
  const databaseUrl = "http://localhost:3001";

  it("turns the query URL into the name, with the header flag in it", () => {
    expect(
      exportFileName({
        url: "http://localhost:3001/actor?limit=10",
        databaseUrl,
        format: "delimited",
        delimiter: ",",
        header: true,
        batchRange: null,
      })
    ).toBe("actor-limit-10-header.csv");
  });

  it("picks the extension from the delimiter", () => {
    const base = {
      url: "http://localhost:3001/actor?limit=10",
      databaseUrl,
      format: "delimited" as const,
      header: false,
      batchRange: null,
    };
    expect(exportFileName({ ...base, delimiter: "," })).toBe(
      "actor-limit-10.csv"
    );
    expect(exportFileName({ ...base, delimiter: "\t" })).toBe(
      "actor-limit-10.tsv"
    );
    expect(exportFileName({ ...base, delimiter: ";;" })).toBe(
      "actor-limit-10.txt"
    );
  });

  it("collapses a long filter to (vals) and an `in` list to (in-vals)", () => {
    expect(
      exportFileName({
        url: "http://localhost:3001/film?and=(special_features.cs.{Trailers})&limit=25000",
        databaseUrl,
        format: "json",
        delimiter: ",",
        header: true,
        batchRange: null,
      })
    ).toBe("film-and-(vals)-limit-25000.json");

    expect(
      exportFileName({
        url: "http://localhost:3001/payment?and=(customer_id.in.(1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17))&limit=100",
        databaseUrl,
        format: "xml",
        delimiter: ",",
        header: true,
        batchRange: null,
      })
    ).toBe("payment-and-(customer_id.in.(vals))-limit-100.xml");
  });

  it("replaces the row limit with the batch range when one is set", () => {
    expect(
      exportFileName({
        url: "http://localhost:3001/rental?limit=25000",
        databaseUrl,
        format: "delimited",
        delimiter: ",",
        header: true,
        batchRange: { lower: 100000, upper: 200000, cap: 2500000 },
      })
    ).toBe("rental-limit-2500000-range-100000-200000-header.csv");
  });

  const csvName = (
    url: string,
    batchRange: { lower: number; upper: number; cap: number } | null = null
  ): string =>
    exportFileName({
      url: `${databaseUrl}/${url}`,
      databaseUrl,
      format: "delimited",
      delimiter: ",",
      header: false,
      batchRange,
    });

  it("reads the same whether or not the filter had to be encoded", () => {
    // Thirteen characters as typed and fifteen encoded, which would collapse to (vals).
    expect(csvName('city?and=(city.eq."A%26B")&limit=10')).toBe(
      'city-and-(city.eq."A-B")-limit-10.csv'
    );
    expect(csvName('t?and=(v.eq."%2B %23%3D")&limit=10')).toBe(
      't-and-(v.eq."+ #-")-limit-10.csv'
    );
    expect(csvName('t?and=(v.eq."9%2525")&limit=10')).toBe(
      't-and-(v.eq."9%25")-limit-10.csv'
    );
  });

  it("does not fail on a percent sign that is not an escape", () => {
    expect(csvName("100%?and=(v.eq.%26)&limit=10")).toBe(
      "100%-and-(v.eq.-)-limit-10.csv"
    );
    expect(csvName("t?and=(v.eq.%FF)&limit=10")).toBe(
      "t-and-(v.eq.%FF)-limit-10.csv"
    );
  });

  it("puts the batch range on the row limit and not on a filter that mentions one", () => {
    expect(
      csvName('t?and=(v.eq."limit%3D5")&limit=25000', {
        lower: 0,
        upper: 100000,
        cap: 2500000,
      })
    ).toBe('t-and-(v.eq."limit-5")-limit-2500000-range-0-100000.csv');
  });

  it("names the copy-a-column format .txt", () => {
    expect(
      exportFileName({
        url: "http://localhost:3001/actor?limit=10",
        databaseUrl,
        format: "delimitedColumn",
        delimiter: ",",
        header: true,
        batchRange: null,
      })
    ).toBe("actor-limit-10.txt");
  });
});
