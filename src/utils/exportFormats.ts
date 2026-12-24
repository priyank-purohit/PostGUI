/**
 * What an exported document *is*, in one place, owned by this repository.
 *
 * Until batch 8 the three formats came from three different places: CSV from `json2csv`
 * 5.0.7 (a node library reached through a hand-written `resolve.alias` in
 * `vite.config.ts`, because its `module` entry does `var Transform = stream.Transform`
 * at module scope and Vite does not polyfill node builtins), XML from `js2xmlparser`
 * 4.0.1, and JSON from a bare `JSON.stringify`. Between them they were ~180 kB of
 * dependency for about 120 lines of behaviour, none of which was covered by a test.
 *
 * Everything here is a **generator of string chunks**, never a whole document. The old
 * code built one string per export -- `json2csv.parse(rows)`, `js2xmlparser.parse(rows)`,
 * `JSON.stringify(rows)` -- and handed it to `downloadjs`, which copied it into a `Blob`.
 * Peak memory was therefore two full copies of the document, and the document for a
 * 250,000-row batch download is not small. `blobFromChunks` in `utils/download.ts` pulls
 * these generators one chunk at a time through a `ReadableStream`, so the only thing
 * JavaScript holds at once is a single row.
 *
 * ## Byte-compatibility
 *
 * These functions reproduce the 2019 output exactly, quirks included, because a person
 * with a saved spreadsheet should not find that a column's quoting changed under them.
 * `exportFormats.test.ts` pins each quirk against a fixture captured from the real
 * libraries. Batch 8 differed from them in three places, all failure paths that used to
 * produce nothing at all, and names them in the test and in `report/batches/08-exports.md`.
 *
 * XML differs in one more way: text that no parser could open, or that a parser would
 * change, is escaped or refused. See `escapeXmlText` and `requireXmlText`.
 */
import type { JsonValue, TableRow } from "../api/schemas";

/** The formats the downloads pane offers. `delimitedColumn` is copy-only. */
export type ExportFormat =
  "delimited" | "json" | "xml" | "fasta" | "delimitedColumn";

// ---------------------------------------------------------------------------------
// Delimited (CSV / TSV / anything else the user types)
// ---------------------------------------------------------------------------------

export interface DelimitedOptions {
  /** The visible columns, in order. Only these are exported. */
  columns: readonly string[];
  /** Already unescaped -- `"\\t"` from the text field is a real tab by the time it lands here. */
  delimiter: string;
  header: boolean;
}

/**
 * `json2csv`'s `JSON2CSVBase.processValue`, reproduced.
 *
 * Three behaviours in it are easy to get wrong and all three are load-bearing for
 * byte-compatibility:
 *
 * - **Every string is quoted**, whether or not it contains the delimiter. `"PENELOPE"`,
 *   not `PENELOPE`.
 * - **`null` is not quoted, it is nothing at all.** `processValue` returns `undefined`
 *   for null, and `fastJoin` turns `undefined` into the empty string -- so a null cell
 *   is `a,,b`, while an empty-string cell is `a,"",b`. The two are distinguishable in
 *   the output, which is more than most CSV writers manage.
 * - **Objects and arrays are JSON, then quoted as a string**, so their inner `"` are
 *   doubled: `["Trailers"]` exports as `"[""Trailers""]"`.
 *
 * One branch of the original is not reproduced, deliberately: it stripped the outer
 * quotes off a `JSON.stringify` result that began with `"`. Only a value with a
 * `toJSON` method can produce that, and the rows here have been through Zod -- they are
 * `JsonValue`, which has no such thing.
 */
function delimitedCell(value: JsonValue | undefined): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "boolean" || typeof value === "number") {
    return String(value);
  }
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return `"${text.replaceAll('"', '""')}"`;
}

/**
 * One CSV record, or `null` for a record `json2csv` would have dropped.
 *
 * It dropped two kinds: a row whose every exported cell is null/undefined, and -- via
 * `processData`'s `.filter(row => row)` -- a row that joined to the empty string, which
 * is the same thing said twice unless there are no columns at all.
 */
function delimitedRow(
  row: TableRow,
  columns: readonly string[],
  delimiter: string
): string | null {
  let allEmpty = true;
  let line = "";
  for (const [index, column] of columns.entries()) {
    const value = row[column];
    if (value !== null && value !== undefined) {
      allEmpty = false;
    }
    line += (index === 0 ? "" : delimiter) + delimitedCell(value);
  }
  return allEmpty ? null : line;
}

/**
 * A delimited document, one chunk per record.
 *
 * The line endings are `\n`, which is what shipped: `json2csv` defaults `eol` to
 * `os.EOL`, and the `os` shim compiled into the browser bundle CRA resolved defines
 * `EOL = '\n'`. There is no trailing newline, on either side of the change.
 */
export function* delimitedChunks(
  rows: readonly TableRow[],
  options: DelimitedOptions
): Generator<string> {
  const { columns, delimiter, header } = options;
  let wroteSomething = false;

  if (header && columns.length > 0) {
    yield columns.map((name) => delimitedCell(name)).join(delimiter);
    wroteSomething = true;
  }

  for (const row of rows) {
    const line = delimitedRow(row, columns, delimiter);
    if (line === null) {
      continue;
    }
    yield wroteSomething ? `\n${line}` : line;
    wroteSomething = true;
  }
}

// ---------------------------------------------------------------------------------
// JSON
// ---------------------------------------------------------------------------------

/**
 * `JSON.stringify(rows)`, emitted one row at a time.
 *
 * Byte-identical by construction: `JSON.stringify` of an array is its elements'
 * stringifications joined with `,` inside `[]`, and every element here is an object, so
 * none of them can serialise to `undefined` and become `null`.
 */
export function* jsonChunks(rows: readonly TableRow[]): Generator<string> {
  yield "[";
  let first = true;
  for (const row of rows) {
    yield first ? JSON.stringify(row) : `,${JSON.stringify(row)}`;
    first = false;
  }
  yield "]";
}

// ---------------------------------------------------------------------------------
// XML
// ---------------------------------------------------------------------------------

const XML_INDENT = "    ";

/**
 * `js2xmlparser` escaped exactly two characters in a text node, and `>` was not one of
 * them -- `&lt;BOB>` is what it wrote. That is legal XML, so it is reproduced rather than
 * "fixed", and the test pins it.
 *
 * The two it should have escaped and did not: the `>` of `]]>`, the one place a bare `>` is
 * forbidden, and a carriage return, which a parser reads back as a line feed unless it is
 * written as a character reference.
 */
function escapeXmlText(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll("]]>", "]]&gt;")
    .replaceAll("\r", "&#13;");
}

/**
 * Anything outside XML 1.0's `Char`: most control characters, half of a surrogate pair,
 * U+FFFE and U+FFFF. A character reference to one is as illegal as the character itself.
 */
const NOT_XML_TEXT =
  /[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/u;

/**
 * The XML Name production, near enough: enough of it to reject the names that made
 * `js2xmlparser` throw. See `xmlChunks` for what is done with the answer.
 */
const XML_NAME = /^[A-Za-z_:][\w.:-]*$/;

export class ExportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExportError";
  }
}

/**
 * Refuses text XML has no way to hold, rather than writing a file that will not open or
 * leaving the character out without a word.
 */
function requireXmlText(text: string, column: string): void {
  const code = NOT_XML_TEXT.exec(text)?.[0].codePointAt(0);
  if (code !== undefined) {
    const name = `U+${code.toString(16).toUpperCase().padStart(4, "0")}`;
    throw new ExportError(
      `The column "${column}" holds a character that XML cannot represent (${name}), so this table cannot be exported as XML.`
    );
  }
}

/**
 * `null` becomes the text `null`, exactly as `js2xmlparser` rendered it -- not an empty
 * element, and not an omitted one. `String` is the right formatter rather than a
 * coincidence: the writer underneath did `"" + value`, and the two agree everywhere.
 */
function xmlScalarText(
  value: string | number | boolean | null | undefined,
  column: string
): string {
  const text = String(value);
  requireXmlText(text, column);
  return escapeXmlText(text);
}

/**
 * One `<name>...</name>`, or several when `value` is an array -- `js2xmlparser` renders
 * an array as repeated sibling elements under the parent's key, so `special_features`
 * with two entries becomes two `<special_features>` elements and an empty array becomes
 * no element at all.
 *
 * `column` is the column this value is in, or `null` for the row itself. Inside a `jsonb`
 * value `name` is one of its keys, and an error has to name what the user can see.
 */
function* xmlElement(
  name: string,
  value: JsonValue | undefined,
  depth: number,
  column: string | null = null
): Generator<string> {
  const pad = XML_INDENT.repeat(depth);

  if (Array.isArray(value)) {
    for (const item of value) {
      yield* xmlElement(name, item, depth, column);
    }
    return;
  }

  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value);
    if (entries.length === 0) {
      yield `${pad}<${name}/>\n`;
      return;
    }
    yield `${pad}<${name}>\n`;
    for (const [key, child] of entries) {
      requireXmlName(key);
      yield* xmlElement(key, child, depth + 1, column ?? key);
    }
    yield `${pad}</${name}>\n`;
    return;
  }

  const text = xmlScalarText(value, column ?? name);
  // `useSelfClosingTagIfEmpty` was on, so an empty string is `<f/>`, not `<f></f>`.
  yield text === ""
    ? `${pad}<${name}/>\n`
    : `${pad}<${name}>${text}</${name}>\n`;
}

function requireXmlName(name: string): void {
  if (!XML_NAME.test(name)) {
    throw new ExportError(
      `"${name}" cannot be an XML element name, so this table cannot be exported as XML.`
    );
  }
}

/**
 * A whole XML document, one element at a time.
 *
 * The declaration uses single quotes because `xmlcreate`, the writer underneath
 * `js2xmlparser`, used single quotes; the indent is four spaces for the same reason.
 * There is no trailing newline. An empty row set is `<table/>`.
 *
 * **Batch 8's one deliberate behaviour change in this module is here.** `js2xmlparser`
 * *threw* on a column name that is not a valid XML name, and `Downloads.js` caught the
 * throw in a `catch (err) { console.error(err) }` -- so the Download button did
 * nothing at all, with no message, for any table with such a column. The throw is kept,
 * as a typed `ExportError`, and `Downloads.tsx` shows its message in the snackbar.
 */
export function* xmlChunks(
  rows: readonly TableRow[],
  rootName: string
): Generator<string> {
  requireXmlName(rootName);
  yield "<?xml version='1.0'?>\n";
  if (rows.length === 0) {
    yield `<${rootName}/>`;
    return;
  }
  yield `<${rootName}>\n`;
  for (const row of rows) {
    yield* xmlElement(rootName, row, 1);
  }
  yield `</${rootName}>`;
}

// ---------------------------------------------------------------------------------
// FASTA
// ---------------------------------------------------------------------------------

/**
 * What `"" + value` produced, written out.
 *
 * Two places below -- the FASTA header and the single-column clipboard copy -- were
 * built with `+=` against a raw row value, so a `text[]` column came out as
 * `Trailers,Deleted Scenes` and a `jsonb` one as `[object Object]`. Reproducing that
 * needs the rule spelled, because `String()` on a value that might be an object is
 * exactly what `@typescript-eslint/no-base-to-string` exists to stop, and it is right
 * to: the intent has to be declared rather than inferred from a coercion.
 *
 * `Array.prototype.join` renders `null` as the empty string while `String(null)` is
 * `"null"`, so an array's elements take the first rule and a bare value takes the
 * second: `String([null, 1])` is `",1"`, but `String(null)` is `"null"`. (`join` treats
 * `undefined` the same way, but a `JsonValue` array cannot hold one -- JSON has no
 * `undefined` -- so there is nothing to test for.)
 */
function concatText(value: JsonValue | undefined): string {
  if (Array.isArray(value)) {
    return value
      .map((item) => (item === null ? "" : concatText(item)))
      .join(",");
  }
  if (value !== null && typeof value === "object") {
    return "[object Object]";
  }
  return String(value);
}

export interface FastaOptions {
  /** The visible columns. Every one except `sequenceColumn` goes into the header line. */
  columns: readonly string[];
  sequenceColumn: string;
}

/**
 * FASTA, for the bioinformatics databases this tool was written against. The header is
 * every other visible column, pipe-separated, and the record is the sequence column.
 *
 * `concatText` rather than a formatter: the original built the header with `+=`, so what
 * a non-scalar column looks like in a FASTA header is whatever JavaScript's `+` made of
 * it.
 */
export function* fastaChunks(
  rows: readonly TableRow[],
  options: FastaOptions
): Generator<string> {
  const { columns, sequenceColumn } = options;
  const headerColumns = columns.filter((name) => name !== sequenceColumn);
  for (const row of rows) {
    let header = ">";
    for (const column of headerColumns) {
      header += `|${concatText(row[column])}`;
    }
    // Only the first `>|` -- which is the one this loop just built at the front.
    yield `${header.replace(">|", ">")}\n${concatText(row[sequenceColumn])}\n`;
  }
}

// ---------------------------------------------------------------------------------
// A single column's values, for the clipboard
// ---------------------------------------------------------------------------------

/** Any character outside `[A-Za-z0-9_]` makes the value quoted. `\W` already covers `|` and `\s`. */
const NEEDS_QUOTING = /[\W|\s]/;

/**
 * The "Copy single column values" affordance: a comma-separated list meant to be pasted
 * straight into the query builder's `in` operator, which is why it is comma-separated
 * regardless of the delimiter chosen for files.
 *
 * Reproduced quirks: `null` copies as the bare word `null` (`String(null)` is truthy and
 * word-shaped, so it is neither quoted nor skipped), an empty string copies as nothing
 * between two commas, and a quote inside a value is **not** escaped -- the wrapping is
 * `"` + value + `"` and always was. Fixing that would silently change what pastes into
 * a filter someone has saved.
 *
 * "Unique" compares what would be copied, and keeps the first of each. The values
 * themselves will not do: every array is a different object, so two rows holding the same
 * list both survived. It also means a null and the text `null` are one entry, because they
 * paste as the same word.
 */
export function columnValues(
  rows: readonly TableRow[],
  column: string,
  uniqueOnly: boolean
): string {
  const texts = rows.map((row) => concatText(row[column]));

  let output = "";
  for (const text of uniqueOnly ? new Set(texts) : texts) {
    output +=
      text !== "" && NEEDS_QUOTING.test(text) ? `"${text}",` : `${text},`;
  }
  return output.replace(/,$/, "");
}

// ---------------------------------------------------------------------------------
// File names
// ---------------------------------------------------------------------------------

export interface FileNameOptions {
  /** The composed PostgREST URL the rows came from. */
  url: string;
  /** `lib.getDbConfig(dbIndex, "url")`, stripped off the front of the name. */
  databaseUrl: string;
  format: ExportFormat;
  /** Unescaped, as `delimitedChunks` takes it. */
  delimiter: string;
  header: boolean;
  /** When set, the `limit=N` in the name is replaced by the batch's row range. */
  batchRange: { lower: number; upper: number; cap: number } | null;
}

/** `.csv` for a comma, `.tsv` for a tab, `.txt` for anything else the user typed. */
function delimitedExtension(delimiter: string): string {
  if (delimiter === ",") {
    return ".csv";
  }
  return delimiter === "\t" ? ".tsv" : ".txt";
}

/**
 * Undoes the encoding `buildFilterParam` puts into the URL, so that a filter on `R&D` names
 * its file by what was typed. A `%` that does not start an escape stays as it is: a table
 * may be called `100%`.
 */
function decoded(text: string): string {
  return text.replace(/(?:%[\dA-F]{2})+/gi, (escapes) => {
    try {
      return decodeURIComponent(escapes);
    } catch {
      return escapes;
    }
  });
}

/**
 * The 2019 name generator, moved out of the component and made a pure function.
 *
 * The regexes are unchanged, and the comment that used to sit above them is worth
 * keeping: the URL is the name, with its punctuation turned into dashes and its long
 * value lists collapsed, so a file called
 * `actor-first_name-eq.PENELOPE-limit-25000-header.csv` says what is in it.
 *
 * It was `createFileName()`, a method that called `setState` to store its own result and
 * was re-run from eight `setState` callbacks. Nothing stores it now -- `Downloads.tsx`
 * calls this during render, which is what a value derived from other values should be.
 */
export function exportFileName(options: FileNameOptions): string {
  const { url, databaseUrl, format, delimiter, header, batchRange } = options;

  let name = decoded(url.replace(`${databaseUrl}/`, ""))
    .replace("?", "-")
    .replace(/&/g, "-")
    .replace(/=/g, "-")
    // A single non-nested AND/OR condition longer than 15 characters collapses...
    .replace(/\([^()]{15,}\)/g, "(vals)")
    // ...and a group of those longer than 50 collapses again...
    .replace(/\(([^()]|\(vals\)){50,}\)/g, "(nested-vals)")
    // ...and an `in` operator's comma-separated list longer than 30 becomes (in-vals).
    .replace(/[.]([\w,"\s]{30,})[,]/g, "(in-vals)");

  if (batchRange !== null) {
    // Only at the end, where the row limit is. A filter can say `limit=5` as well.
    name = name.replace(
      /limit-\d*$/,
      `limit-${String(batchRange.cap)}-range-${String(batchRange.lower)}-${String(batchRange.upper)}`
    );
  }

  if (format === "delimited") {
    const extension = delimitedExtension(delimiter);
    return header ? `${name}-header${extension}` : `${name}${extension}`;
  }
  if (format === "xml" || format === "json" || format === "fasta") {
    return `${name}.${format}`;
  }
  return `${name}.txt`;
}
