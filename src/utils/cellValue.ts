/**
 * What the text somebody types into a cell means.
 *
 * An editor hands back text, and a row holds numbers, booleans, lists and documents. Until
 * 2.0.1 the grid and the New Row dialog each converted one to the other with `Number(text)`
 * and `Boolean(text)`, and neither could say no:
 *
 * - `Number("1O")` is `NaN`, which JSON writes as `null`, so a slip of the finger emptied the
 *   cell.
 * - `Boolean("false")` is `true`. A true cell could not be made false, and a false one that
 *   was edited to say `false` became true.
 * - Anything else went out as the text it was, so a JSON column got one long string in place
 *   of its document.
 *
 * So reading can fail here, and then nothing is changed and the reason is a sentence to show.
 */
import { jsonValueSchema, type JsonValue } from "../api/schemas";
import type { QueryField } from "./library";

/** How many decimal digits a browser's number is certain to keep. C calls it `DBL_DIG`. */
export const EXACT_DIGITS = 15;

export type CellKind = "text" | "number" | "boolean" | "list" | "json";

/** What the text means, or why it means nothing this column can hold. */
export type Reading = { value: JsonValue } | { problem: string };

type FieldType = Pick<QueryField, "datatype" | "holdsJson">;

/** The kind of value a column takes. For a new row, where there is no value to go by. */
export function kindOfField(field: FieldType): CellKind {
  if (field.holdsJson === true) {
    return "json";
  }
  switch (field.datatype) {
    case "integer":
    case "double":
      return "number";
    case "boolean":
      return "boolean";
    case "array":
      return "list";
    case "string":
      return "text";
  }
}

/**
 * The kind of value one cell holds, going by what is in it now.
 *
 * The column is asked only where the value cannot say. A JSON column may hold a plain number
 * or a list, and those are still JSON. An empty cell says nothing at all; for a list or a
 * document that matters, and for the rest the text is sent as it is, because the database
 * reads it exactly and says what is wrong with it.
 */
export function kindOfCell(
  field: FieldType | undefined,
  current: JsonValue | undefined
): CellKind {
  if (field?.holdsJson === true) {
    return "json";
  }
  if (current === null || current === undefined) {
    return field?.datatype === "array" ? "list" : "text";
  }
  if (Array.isArray(current)) {
    return "list";
  }
  switch (typeof current) {
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    case "object":
      return "json";
    default:
      return "text";
  }
}

/** The text an editor starts with. The grid shows a list as `a,b`, which cannot be read back. */
export function editorText(
  value: JsonValue | undefined,
  kind: CellKind
): string {
  if (value === null || value === undefined) {
    return "";
  }
  return kind === "list" || kind === "json" || typeof value === "object"
    ? JSON.stringify(value)
    : String(value);
}

/** The spellings PostgreSQL itself takes for a boolean. */
const TRUE = new Set(["true", "t", "yes", "y", "on", "1"]);
const FALSE = new Set(["false", "f", "no", "n", "off", "0"]);

const TOO_LONG =
  "holds a number that is too long for a browser to keep exactly.";

function quoted(text: string): string {
  return `"${text.length > 40 ? `${text.slice(0, 40)}...` : text}"`;
}

function readNumber(text: string): Reading {
  const digits = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.exec(text.trim())?.[1];
  if (digits === undefined) {
    return { problem: `${quoted(text)} is not a number.` };
  }
  const value = Number(text);
  // A decimal of fifteen digits survives the trip exactly, and so does any safe integer.
  const exact =
    Number.isFinite(value) &&
    (digits.replace(".", "").replace(/^0+/, "").length <= EXACT_DIGITS ||
      (Number.isSafeInteger(value) && !digits.includes(".")));
  return exact ? { value } : { problem: `${quoted(text)} ${TOO_LONG}` };
}

function readBoolean(text: string): Reading {
  const word = text.trim().toLowerCase();
  if (TRUE.has(word)) {
    return { value: true };
  }
  return FALSE.has(word)
    ? { value: false }
    : { problem: `${quoted(text)} is neither true nor false.` };
}

/** Whether a whole number anywhere in `value` is one that `JSON.parse` may have rounded. */
function holdsRoundedInteger(value: JsonValue): boolean {
  if (typeof value === "number") {
    return Number.isInteger(value) && !Number.isSafeInteger(value);
  }
  return (
    value !== null &&
    typeof value === "object" &&
    Object.values(value).some(holdsRoundedInteger)
  );
}

function readJson(text: string): Reading {
  let value: JsonValue;
  try {
    value = jsonValueSchema.parse(JSON.parse(text));
  } catch {
    return { problem: `${quoted(text)} is not valid JSON.` };
  }
  // Also when the number is one that was there already: it was rounded on the way in, and
  // saving the document would write the rounded one over it.
  return holdsRoundedInteger(value)
    ? { problem: `${quoted(text)} ${TOO_LONG}` }
    : { value };
}

function readList(text: string): Reading {
  if (text.trimStart().startsWith("{")) {
    // PostgreSQL's own spelling of a list, `{a,b}`. It has always been taken, and the
    // database reads it better than this could.
    return { value: text };
  }
  const reading = readJson(text);
  return "problem" in reading
    ? reading.problem.endsWith(TOO_LONG)
      ? reading
      : notAList(text)
    : Array.isArray(reading.value)
      ? reading
      : notAList(text);
}

function notAList(text: string): Reading {
  return {
    problem: `${quoted(text)} is not a list. Write it as ["a", "b"].`,
  };
}

/** Reads what was typed. An empty box empties the cell, whatever the column holds. */
export function readTyped(text: string, kind: CellKind): Reading {
  if (text === "") {
    return { value: null };
  }
  switch (kind) {
    case "text":
      return { value: text };
    case "number":
      return readNumber(text);
    case "boolean":
      return readBoolean(text);
    case "list":
      return readList(text);
    case "json":
      return readJson(text);
  }
}

/**
 * Whether two values are the same one to a database.
 *
 * A number and its text are, because either writes the same thing. `["a,b"]` and `["a", "b"]`
 * are not, although the grid shows both as `a,b`; and neither are an empty cell and the word
 * `null`.
 */
export function sameValue(
  one: JsonValue | undefined,
  other: JsonValue | undefined
): boolean {
  const [a, b] = [one ?? null, other ?? null];
  return typeof a === "object" || typeof b === "object"
    ? JSON.stringify(a) === JSON.stringify(b)
    : String(a) === String(b);
}
