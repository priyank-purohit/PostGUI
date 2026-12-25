import CloseIcon from "@mui/icons-material/Close";
import Grid from "@mui/material/Grid";
import IconButton from "@mui/material/IconButton";
import Snackbar from "@mui/material/Snackbar";
import {
  DataGrid,
  GridEditInputCell,
  type GridColDef,
  type GridRenderEditCellParams,
  type GridRowId,
  type GridRowSelectionModel,
} from "@mui/x-data-grid";
import type React from "react";
import {
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from "react";

import { deleteRow, insertRows, patchRow } from "../api/client";
import {
  type ApiFailure,
  failureOf,
  type PostgrestErrorBody,
} from "../api/errors";
import {
  describeFailure,
  describeLockedRow,
  describeLockedRows,
  describeWriteMiss,
  type RowLock,
  type WriteMiss,
} from "../api/messages";
import type { JsonValue, PrimaryKeyEntry, TableRow } from "../api/schemas";
import * as lib from "../utils/library";
import type { QueryField } from "../utils/library";
import {
  EXACT_DIGITS,
  editorText,
  kindOfCell,
  readTyped,
  sameValue,
} from "../utils/cellValue";
import { buildKeyFilterParam } from "../utils/queryRules";
import Downloads from "./Downloads";
import EditCard from "./EditCard";

/**
 * The pseudo-column the row-deletion marks are filed under in `changesMade`.
 *
 * A change is addressed by (table, column, row id). A whole-row deletion has no column,
 * so the original picked the literal string `"id"` for it and `EditCard` keys its
 * "Delete row" list items off the same value. Naming it here stops the two drifting.
 */
export const DELETE_COLUMN = "id";

/**
 * One pending, unsubmitted change.
 *
 * `EditCard` reads `oldValue`, `newValue`, `delete`, `primaryKey`, `error` and
 * `errorResp` off these objects, so the names are a contract with that component.
 * `rowId` replaced the original's `rowIndex`: a position is only valid until the grid
 * sorts or paginates, and `deleteChange` uses it to find the row whose value to restore.
 */
export interface PendingChange {
  oldValue?: JsonValue;
  /** What goes into the PATCH body. `utils/cellValue.ts` reads it from what was typed. */
  newValue?: JsonValue;
  /** The row's primary key as `{ column: value }`, which is what builds the PostgREST filter. */
  primaryKey: Record<string, JsonValue>;
  rowId?: GridRowId;
  /** True when this entry marks the row for deletion rather than editing a cell. */
  delete?: boolean;
  error?: boolean;
  errorResp?: PostgrestErrorBody | null;
  /**
   * Why the change was not made, when no error body says it: the database answered 200 and
   * had changed no row, or not the one this names.
   */
  errorText?: string | null;
}

/** column -> row id -> change. `DELETE_COLUMN` holds the row deletions. */
export type ColumnChanges = Record<string, Record<string, PendingChange>>;
/** table -> the above. */
export type ChangesByTable = Record<string, ColumnChanges>;
/**
 * Position in `config.json` -> the above.
 *
 * Until 2.0.1 the changes were kept by table alone. Two databases can each have an `actor`,
 * and the edits staged in one were then listed, and submitted, in the other.
 */
type ChangesByDatabase = Partial<Record<number, ChangesByTable>>;

export interface DataTableProps {
  dbIndex: number;
  table: string;
  columns?: string[];
  data?: TableRow[];
  url: string;
  dbPkInfo?: Nullable<PrimaryKeyEntry[]>;
  isLoggedIn?: boolean;
  token?: Nullable<string>;
  userName?: string;
  noDataText?: string;
  /**
   * Asks the owner of the rows to re-read them from PostgREST. Optional because the
   * render smoke tests do not mount `RightPane`; see `submitChanges`.
   */
  refreshRows?: () => void;
  /**
   * The seven props below are not read here -- they are forwarded to `EditCard`,
   * `Downloads` and `NewRow` at the bottom of the component. They are declared because `RightPane` became TypeScript in batch 7 and
   * passes them by name, which is excess-property-checked; before that it was `.js` and
   * nothing looked.
   */
  allColumns?: string[];
  totalRows?: Nullable<number>;
  totalIsEstimate?: boolean;
  ready?: boolean;
  rowsLoaded?: boolean;
  /** The columns the query builder describes. `NewRow` renders one input per entry. */
  columnFields?: QueryField[];
  insertNewRow?: (rows: TableRow[]) => void;
}

/** The primary keys of `table`, or `[]` when the database reports none for it. */
function primaryKeysFor(
  dbPkInfo: Nullable<PrimaryKeyEntry[]> | undefined,
  table: string
): string[] {
  if (!dbPkInfo || table === "") {
    return [];
  }
  for (const entry of dbPkInfo) {
    if (entry.table === table) {
      return entry.primary_keys;
    }
  }
  return [];
}

/**
 * Whether a number in a row may not be the number the database holds.
 *
 * `JSON.parse` reads every number into 64 bits of floating point, and says nothing when
 * that rounds it. A `bigint` of `9007199254740993` arrives as `...992`, which is also what
 * its neighbour arrives as. By the time a row is here the digits PostgREST sent are gone,
 * so this can only ask whether the number is one that rounding could have produced:
 *
 * - a whole number beyond `Number.MAX_SAFE_INTEGER`, where not every integer exists;
 * - a fraction that needs more than fifteen digits to write down. Any decimal of fifteen
 *   digits or fewer survives the trip exactly, so a number that prints longer was either
 *   longer still in the database or is a `double precision` that really has that value.
 *   The two cannot be told apart from here, and both are refused.
 *
 * What it cannot see is a long `numeric` that happens to round to a short decimal:
 * `0.1000000000000000000001` arrives as `0.1`, exactly like the row that holds `0.1`.
 */
function mayBeRounded(value: number): boolean {
  if (Number.isInteger(value)) {
    return !Number.isSafeInteger(value);
  }
  const [mantissa = ""] = String(Math.abs(value)).split("e");
  return mantissa.replace(".", "").replace(/^0+/, "").length > EXACT_DIGITS;
}

/** Why a row cannot be addressed by the key it shows, or `null` when it can. */
function keyLockOf(row: TableRow, primaryKeys: string[]): RowLock | null {
  let lock: RowLock | null = null;
  for (const key of primaryKeys) {
    const value = row[key];
    if (typeof value === "string" || typeof value === "boolean") {
      continue;
    }
    if (typeof value !== "number") {
      // Missing, null, a list or an object. `asText` would spell a null `null`, which as a
      // filter matches the row whose key is the word.
      return "unaddressable";
    }
    if (mayBeRounded(value)) {
      lock = "inexact";
    }
  }
  return lock;
}

/**
 * The grid's row ids, and the rows that cannot be edited.
 *
 * `@mui/x-data-grid` needs one stable, unique id per row, and this is where batch 4's
 * documented `_id` quirk dies. The old `addPkAsId` wrote an `_id` column into every row
 * using **the previous table's** primary keys, because it ran inside
 * `getDerivedStateFromProps` against the pre-update state. Selecting a table produced
 * rows whose `_id` was `[]` -- identical for every row -- and switching tables produced
 * `[undefined]`, also identical for every row. The keys only lined up if the parent
 * happened to send new props twice.
 *
 * The id is now derived from `props.dbPkInfo` and `props.table` in the same pass that
 * derives the rows, so it can never lag by a render. It is keyed by row *object*, not by
 * position, because `processRowUpdate` edits the stored row in place and the id must not
 * move when a value does -- including when the edited value is part of the primary key.
 *
 * Tables with no primary key fall back to the row's position. They are read-only: the
 * edit card refuses to mount without primary keys, so nothing addresses those ids.
 *
 * **Two rows can show the same key**, and then the id of every one after the first gets a
 * suffix. It happens when two long numbers round to the same one, and would happen if the
 * database reported a key that is not unique. Given one id for two rows the grid drew one of
 * them twice and the other not at all. Both are locked: see `keyLockOf` for a row whose own
 * key says it cannot be trusted, and `duplicate` is for the rows that only show it together.
 */
function keyRows(
  rows: TableRow[],
  primaryKeys: string[]
): Pick<GridState, "rowIds" | "rowLocks"> {
  const rowIds = new Map<TableRow, string>();
  const rowLocks = new Map<string, RowLock>();
  if (primaryKeys.length === 0) {
    rows.forEach((row, index) => {
      rowIds.set(row, `#${String(index)}`);
    });
    return { rowIds, rowLocks };
  }

  /** key -> the ids of the rows that show it. */
  const sharing = new Map<string, string[]>();
  for (const row of rows) {
    const key = primaryKeyId(row, primaryKeys);
    const ids = sharing.get(key) ?? [];
    sharing.set(key, ids);
    // `["1"]~2`: a key is JSON and ends in a bracket, so no key can be spelled like this.
    const id = ids.length === 0 ? key : `${key}~${String(ids.length + 1)}`;
    ids.push(id);
    rowIds.set(row, id);

    const lock = keyLockOf(row, primaryKeys);
    if (lock !== null) {
      rowLocks.set(id, lock);
    }
  }
  for (const ids of sharing.values()) {
    if (ids.length > 1) {
      for (const id of ids) {
        if (!rowLocks.has(id)) {
          rowLocks.set(id, "duplicate");
        }
      }
    }
  }
  return { rowIds, rowLocks };
}

/** One sentence for each reason rows are locked, with how many. For the edit card. */
function lockNotices(rowLocks: Map<string, RowLock>): string[] {
  const kinds = ["inexact", "duplicate", "unaddressable"] as const;
  const locks = [...rowLocks.values()];
  return kinds.flatMap((kind) => {
    const count = locks.filter((lock) => lock === kind).length;
    return count === 0 ? [] : [describeLockedRows(kind, count)];
  });
}

/**
 * `["1"]`, or `["1","42"]` for a composite key.
 *
 * JSON rather than the original's bare concatenation, which could not tell the composite
 * key `("1", "23")` from `("12", "3")`. The id reaches the DOM as `data-id`, so it stays
 * printable.
 */
function primaryKeyId(row: TableRow, primaryKeys: string[]): string {
  return JSON.stringify(primaryKeys.map((key) => asText(row[key])));
}

/** A copy of `record` without `key`. Avoids `delete`, which mutates and is banned. */
function omit<T>(record: Record<string, T>, key: string): Record<string, T> {
  const next: Record<string, T> = {};
  for (const [name, value] of Object.entries(record)) {
    if (name !== key) {
      next[name] = value;
    }
  }
  return next;
}

/** Writes one change into a fresh copy of the tree, creating the levels it needs. */
function withChange(
  all: ChangesByTable,
  table: string,
  column: string,
  rowId: string,
  change: PendingChange
): ChangesByTable {
  const columns = all[table] ?? {};
  return {
    ...all,
    [table]: { ...columns, [column]: { ...columns[column], [rowId]: change } },
  };
}

/**
 * Removes one change, and any level it leaves empty.
 *
 * Pruning matters: `EditCard` decides whether to show "No unsubmitted changes found"
 * with `JSON.stringify(changesMade) === "{}"`, so an empty-but-present table object
 * reads to it as unsubmitted work.
 */
function withoutChange(
  all: ChangesByTable,
  table: string,
  column: string,
  rowId: string
): ChangesByTable {
  const columns = all[table];
  const rows = columns?.[column];
  if (columns === undefined || rows === undefined) {
    return all;
  }

  const remainingRows = omit(rows, rowId);
  if (Object.keys(remainingRows).length > 0) {
    return { ...all, [table]: { ...columns, [column]: remainingRows } };
  }

  const remainingColumns = omit(columns, column);
  if (Object.keys(remainingColumns).length > 0) {
    return { ...all, [table]: remainingColumns };
  }
  return omit(all, table);
}

/** Reads one change without asserting the levels above it exist. */
function changeAt(
  all: ChangesByTable,
  table: string,
  column: string,
  rowId: string
): PendingChange | undefined {
  return all[table]?.[column]?.[rowId];
}

/**
 * `String()` for a value that came out of someone else's database.
 *
 * A `TableRow` value is a `JsonValue`, so it can be an array or an object, and
 * `String()` renders those as `"a,b"` and `"[object Object]"`. The array spelling is kept
 * -- pagila's `film.special_features` is a `text[]` and that is how it has always
 * displayed -- but an object becomes JSON instead of `[object Object]`, which carried no
 * information at all. Every comparison and every URL in this file goes through here, so
 * the two sides of `oldValue !== newValue` are always spelled the same way.
 */
export function asText(value: JsonValue | undefined): string {
  if (value === null || value === undefined || typeof value !== "object") {
    return String(value);
  }
  return Array.isArray(value)
    ? value.map(asText).join(",")
    : JSON.stringify(value);
}

/**
 * What the grid shows for a value.
 *
 * This is also where batch 3's XSS fix now lives structurally rather than by discipline.
 * The old editable cell was a `contentEditable` div painted with
 * `dangerouslySetInnerHTML`, so any row containing `<img src=x onerror=...>` executed
 * it. `@mui/x-data-grid` renders `formattedValue` as a React text child and edits
 * through an `<input>`, so a value is text on the way in and on the way out; there is no
 * markup path left to take. It goes through `asText` rather than being handed to React
 * directly because a `JsonValue` can be an object or an array (pagila's
 * `film.special_features` is `text[]`), and React throws rather than renders one.
 */
function displayValue(value: JsonValue | undefined): string {
  return value === null || value === undefined ? "" : asText(value);
}

/**
 * PostgREST's own error body, when the failure carried one.
 *
 * `unreachable` never reaches a server, `malformed` got a body that did not parse, and
 * `aborted` is a user action -- none of the three has one to show.
 */
function errorBodyOf(failure: ApiFailure): PostgrestErrorBody | null {
  return failure.kind === "unreachable" ||
    failure.kind === "malformed" ||
    failure.kind === "aborted"
    ? null
    : failure.body;
}

/** The one field that differs between two rows, or `null` if nothing did. */
function changedField(next: TableRow, previous: TableRow): string | null {
  for (const field of Object.keys(next)) {
    if (next[field] !== previous[field]) {
      return field;
    }
  }
  return null;
}

/** `{ column: value }` for the row's primary key -- the shape `EditCard` renders. */
function primaryKeyOf(
  row: TableRow,
  tablePrimaryKeys: string[]
): Record<string, JsonValue> {
  const primaryKey: Record<string, JsonValue> = {};
  for (const key of tablePrimaryKeys) {
    primaryKey[key] = row[key] ?? null;
  }
  return primaryKey;
}

/**
 * The key a row has in the database, which is not always the one it shows.
 *
 * An edit of a key column is written into the row at once, so the row shows the key it is
 * going to have. A change is addressed by the key it has now, and that is the pending
 * edit's old value. Reading the row instead filed a deletion marked after such an edit under
 * a key no row has yet: the DELETE matched nothing and was reported, and logged, as done.
 */
function databaseKeyOf(
  row: TableRow,
  rowId: string,
  tablePrimaryKeys: string[],
  tableChanges: ColumnChanges | undefined
): Record<string, JsonValue> {
  const primaryKey = primaryKeyOf(row, tablePrimaryKeys);
  for (const key of tablePrimaryKeys) {
    const pending = tableChanges?.[key]?.[rowId];
    // A deletion is filed under `DELETE_COLUMN`, which a key column may be called too.
    if (pending !== undefined && pending.delete !== true) {
      primaryKey[key] = pending.oldValue ?? null;
    }
  }
  return primaryKey;
}

/** One pending edit of a cell, and the column it is filed under. */
interface PendingEdit {
  column: string;
  change: PendingChange;
}

/**
 * One row's pending changes, sorted by what each does to the row's address.
 *
 * Every change is addressed by the row's key, and they used to go out together. A PATCH
 * that changes the key then races the others: whichever arrives after it finds no row under
 * the old key, and PostgREST answers that with 200.
 */
interface RowPlan {
  rowId: string;
  /** Edits of columns outside the key. None of them moves the row. */
  edits: PendingEdit[];
  /** Edits of key columns. Each one moves the row, so the next has to follow it there. */
  keyEdits: PendingEdit[];
  /** The deletion. It goes last, to the key the edits before it left the row with. */
  removal: PendingChange | null;
}

function plansFor(
  tableChanges: ColumnChanges,
  tablePrimaryKeys: string[]
): RowPlan[] {
  const plans = new Map<string, RowPlan>();
  for (const [column, rowChanges] of Object.entries(tableChanges)) {
    for (const [rowId, change] of Object.entries(rowChanges)) {
      const plan = plans.get(rowId) ?? {
        rowId,
        edits: [],
        keyEdits: [],
        removal: null,
      };
      plans.set(rowId, plan);
      if (change.delete === true) {
        plan.removal = change;
      } else if (tablePrimaryKeys.includes(column)) {
        plan.keyEdits.push({ column, change });
      } else {
        plan.edits.push({ column, change });
      }
    }
  }
  return [...plans.values()];
}

/** How `sendInOrder` writes. Neither function rejects: a failure is reported where it happens. */
interface RowSender {
  /** Resolves with the row as the database answered it, or `null` if the edit was not made. */
  patch: (
    edit: PendingEdit,
    rowId: string,
    primaryKey: Record<string, JsonValue>
  ) => Promise<TableRow | null>;
  remove: (
    rowId: string,
    primaryKey: Record<string, JsonValue>
  ) => Promise<unknown>;
}

/**
 * Sends one row's changes in an order in which none of them can lose the row.
 *
 * The edits that leave the key alone go together, as they always have. Then the key is
 * changed, one column at a time, each addressed by the key the one before it produced, as
 * the database answered it. The deletion goes last. Rows do not wait for each other.
 *
 * A module-level function because it awaits in a loop, and to keep that out of a component.
 */
async function sendInOrder(plan: RowPlan, send: RowSender): Promise<void> {
  await Promise.all(
    plan.edits.map((edit) =>
      send.patch(edit, plan.rowId, edit.change.primaryKey)
    )
  );

  let moved: Record<string, JsonValue> = {};
  for (const edit of plan.keyEdits) {
    const { column, change } = edit;
    const row = await send.patch(edit, plan.rowId, {
      ...change.primaryKey,
      ...moved,
    });
    if (row !== null) {
      moved = { ...moved, [column]: row[column] ?? change.newValue ?? null };
    }
  }

  if (plan.removal !== null) {
    await send.remove(plan.rowId, { ...plan.removal.primaryKey, ...moved });
  }
}

/**
 * The address of one row: `http://host/actor?and=(actor_id.eq.1)`.
 *
 * The filter is composed by `queryRules.ts`, which is where a value or a column name that
 * means something to a URL or to PostgREST is quoted and encoded. Until now this file wrote
 * `column.eq.value` itself and did neither, so the address that arrived was often another
 * row's: `A+B` was read as `A B`, `Bolt (M6)` ended at its bracket and matched nothing, and
 * `("A)", 1)` lost its second column and matched every row of group `A`.
 *
 * The table is encoded too. A name with a `#` in it used to end the URL there, filter and
 * all, and the write went to every row of whichever table the first half named.
 */
function rowUrl(
  databaseUrl: string,
  table: string,
  primaryKey: Record<string, JsonValue>
): string {
  const filter = buildKeyFilterParam(
    Object.entries(primaryKey).map(([column, value]) => [column, asText(value)])
  );
  return `${databaseUrl}/${encodeURIComponent(table)}?${filter}`;
}

/** `actor_id = 1 and film_id = 2` -- a row's key, for a person. */
export function keyText(primaryKey: Record<string, JsonValue>): string {
  return Object.entries(primaryKey)
    .map(([column, value]) => `${column} = ${asText(value)}`)
    .join(" and ");
}

/**
 * True when `row` is the row `key` names.
 *
 * `edited` is the column a PATCH has just written, when that column is part of the key: the
 * row comes back with the new value there, and the database may have spelled it its own way.
 * A column the answer does not carry is not held against it.
 */
function hasKey(
  row: TableRow,
  key: Record<string, JsonValue>,
  edited: string | null
): boolean {
  return Object.entries(key).every(
    ([column, value]) =>
      column === edited ||
      row[column] === undefined ||
      asText(row[column]) === asText(value)
  );
}

/**
 * What a write meant for one row did instead, or `null` when it did what was asked.
 *
 * PostgREST answers a PATCH or a DELETE with the rows it wrote, and answers 200 whether
 * that is the row that was meant, another, several or none. Nothing read the answer before,
 * so every one of those was shown, and written to the change log, as the change asked for.
 */
function missOf(
  answered: TableRow[],
  key: Record<string, JsonValue>,
  edited: string | null
): WriteMiss | null {
  const [only] = answered;
  if (only === undefined) {
    return { kind: "none" };
  }
  if (answered.length === 1 && hasKey(only, key, edited)) {
    return null;
  }
  return {
    kind: "others",
    rows: answered.map((row) => keyText(primaryKeyOf(row, Object.keys(key)))),
  };
}

/** True for PostgREST's refusal of a write that matched more than one row. */
function reachedSeveralRows(failure: ApiFailure | null): boolean {
  return failure?.kind === "http" && failure.body?.code === "PGRST124";
}

/**
 * Puts a change's original value back into the row it came from, and says whether it did.
 *
 * It writes to the row in place, so it belongs in an event handler and never in the
 * reducer.
 *
 * `oldValue !== undefined` rather than the original's truthiness test. That test skipped
 * the restore whenever the original value was `0`, `""`, `false` or `null` -- so removing
 * a pending change on such a cell left the *new* value on screen with nothing left to
 * submit it. Not one of batch 6's three named defects, but a one-token repair in code
 * that was being rewritten anyway.
 */
function restoreValue(
  rows: TableRow[],
  rowIds: Map<TableRow, string>,
  rowId: string,
  column: string,
  change: PendingChange
): boolean {
  if (change.oldValue === undefined) {
    return false;
  }
  const row = rows.find((candidate) => rowIds.get(candidate) === rowId);
  if (row === undefined) {
    return false;
  }
  row[column] = change.oldValue;
  return true;
}

/** The four props the rows are derived from, as they were when that was last done. */
type RowSource = Pick<
  DataTableProps,
  "data" | "dbIndex" | "dbPkInfo" | "table"
>;

interface GridState extends RowSource {
  rows: TableRow[];
  /** Row object -> grid row id, built with `rows` so the two cannot disagree. */
  rowIds: Map<TableRow, string>;
  /** Grid row id -> why that row cannot be edited or deleted. Most rows are not in it. */
  rowLocks: Map<string, RowLock>;
  tablePrimaryKeys: string[];
  editFeatureEnabled: boolean;
  changes: ChangesByDatabase;
}

/** A table and the database it is in. The name alone does not say which table it is. */
interface Place {
  dbIndex: number;
  table: string;
}

/**
 * Every action about a pending change names its table. Most come from the table on screen,
 * but the last three also end a write, and by then another table, or another database, may
 * have been opened.
 */
type GridAction =
  | { type: "received"; from: RowSource }
  | { type: "editFeatureSet"; enabled: boolean }
  | (Place & ChangeAction);

type ChangeAction =
  /** The row object has already been written to, by `processRowUpdate`. */
  | {
      type: "cellEdited";
      column: string;
      rowId: string;
      primaryKey: Record<string, JsonValue>;
      oldValue: JsonValue | undefined;
      newValue: JsonValue;
    }
  /** `bulk`: the header checkbox or a shift-click, which the grid reports as one change. */
  | {
      type: "selectionChanged";
      model: GridRowSelectionModel;
      bulk: boolean;
    }
  /** `restored`: old values were written back into the rows, so the grid has to look. */
  | { type: "tableChangesRemoved"; restored: boolean }
  | {
      type: "changeRemoved";
      column: string;
      rowId: string;
      restored: boolean;
    }
  | { type: "rowDeleted"; rowId: string }
  /** The server said no. The change stays, marked, so that `EditCard` can show why. */
  | {
      type: "changeRejected";
      column: string;
      rowId: string;
      errorResp: PostgrestErrorBody | null;
      errorText: string | null;
    };

/** What a change does to the grid, before `gridReducer` files it under its database. */
type ChangeResult = Partial<Pick<GridState, "rows">> & {
  changes: ChangesByTable;
};

function rowsFrom({
  data,
  dbIndex,
  dbPkInfo,
  table,
}: RowSource): RowSource &
  Pick<GridState, "rows" | "rowIds" | "rowLocks" | "tablePrimaryKeys"> {
  // Always a new array, even when `data` is not: the grid looks at the rows again only when
  // it is handed one. Logging in brings primary keys for rows that are already on screen,
  // and they have to be keyed again. The row *objects* are the parent's own, on purpose: an
  // edit is written into them, so it is still there when the same rows are sent again.
  const rows = [...(data ?? [])];
  const tablePrimaryKeys = primaryKeysFor(dbPkInfo, table);
  return {
    data,
    dbIndex,
    dbPkInfo,
    table,
    rows,
    ...keyRows(rows, tablePrimaryKeys),
    tablePrimaryKeys,
  };
}

/** Shared, so that a database with nothing staged is not a new object on every render. */
const NO_CHANGES: ChangesByTable = {};

function initialGridState(props: DataTableProps): GridState {
  return { ...rowsFrom(props), editFeatureEnabled: false, changes: {} };
}

/**
 * Marks and unmarks rows for deletion.
 *
 * The grid's checkbox column is the selection; the selection is the delete set. That is
 * what makes the checkbox work at all: `react-table@6`'s selection HOC called its
 * handler with the string `` `select-${row._id}` `` while `toggleSelection` opened with
 * `primaryKey.join("")`, so every click died on `TypeError: e.join is not a function`
 * before reaching any of the marking logic, and `deleteRows` was unreachable from the
 * UI. See batch 4a, Finding 3a.
 *
 * The one deliberate asymmetry is inherited: the header checkbox clears the selection
 * but never fills it. `toggleAll`'s comment -- "Intentionally removed the functionality
 * to select all, can only unselect all" -- is a sensible restraint in a tool pointed at
 * a database you do not own, so a bulk add is treated as a request to clear.
 */
function withSelection(
  state: GridState,
  pending: ChangesByTable,
  table: string,
  model: GridRowSelectionModel,
  bulk: boolean
): ChangesByTable {
  const current = new Set(Object.keys(pending[table]?.[DELETE_COLUMN] ?? {}));
  const wanted =
    model.type === "exclude"
      ? // "everything except these" -- only the header checkbox produces it.
        null
      : new Set([...model.ids].map(String));

  let changes = pending;

  // `bulk` is the grid saying so itself. With `isRowSelectable` set, its header checkbox
  // lists every row instead of sending "everything except", and when one row is left
  // unmarked that list is the same one a click on that row's own checkbox produces.
  if (
    wanted === null ||
    bulk ||
    [...wanted].filter((id) => !current.has(id)).length > 1
  ) {
    for (const id of current) {
      changes = withoutChange(changes, table, DELETE_COLUMN, id);
    }
    return changes;
  }

  for (const id of current) {
    if (!wanted.has(id)) {
      changes = withoutChange(changes, table, DELETE_COLUMN, id);
    }
  }
  for (const id of wanted) {
    // The grid does not offer a locked row's checkbox. This is for whatever else asks.
    if (!current.has(id) && !state.rowLocks.has(id)) {
      const row = state.rows.find(
        (candidate) => state.rowIds.get(candidate) === id
      );
      if (row !== undefined) {
        changes = withChange(changes, table, DELETE_COLUMN, id, {
          primaryKey: databaseKeyOf(
            row,
            id,
            state.tablePrimaryKeys,
            pending[table]
          ),
          rowId: id,
          delete: true,
        });
      }
    }
  }
  return changes;
}

/** `pending` is what is staged in the action's own database, and so is what this answers. */
function applyChange(
  state: GridState,
  pending: ChangesByTable,
  action: Place & ChangeAction
): ChangeResult {
  const { table } = action;
  switch (action.type) {
    case "cellEdited": {
      const { column, rowId, primaryKey, newValue } = action;
      const existing = changeAt(pending, table, column, rowId);
      // "Original" means the value in the database, so the first edit of a cell wins.
      const oldValue =
        existing === undefined ? action.oldValue : existing.oldValue;

      return {
        rows: [...state.rows],
        changes: sameValue(oldValue, newValue)
          ? // Edited back to where it started -- there is nothing left to submit.
            withoutChange(pending, table, column, rowId)
          : withChange(pending, table, column, rowId, {
              oldValue,
              newValue,
              primaryKey,
              rowId,
            }),
      };
    }

    case "selectionChanged":
      return {
        changes: withSelection(
          state,
          pending,
          table,
          action.model,
          action.bulk
        ),
      };

    case "tableChangesRemoved":
      return {
        ...(action.restored ? { rows: [...state.rows] } : {}),
        changes: omit(pending, table),
      };

    case "changeRemoved":
      return {
        ...(action.restored ? { rows: [...state.rows] } : {}),
        changes: withoutChange(pending, table, action.column, action.rowId),
      };

    case "rowDeleted":
      return {
        // Row ids are unique within a table and no further: `["1"]` exists in most of them.
        ...(state.table === table && state.dbIndex === action.dbIndex
          ? {
              rows: state.rows.filter(
                (row) => state.rowIds.get(row) !== action.rowId
              ),
            }
          : {}),
        changes: withoutChange(pending, table, DELETE_COLUMN, action.rowId),
      };

    case "changeRejected": {
      const { column, rowId, errorResp, errorText } = action;
      const change = changeAt(pending, table, column, rowId);
      return {
        changes:
          change === undefined
            ? pending
            : withChange(pending, table, column, rowId, {
                ...change,
                error: true,
                errorResp,
                errorText,
              }),
      };
    }
  }
}

/** Pure. Anything that writes to a row does it in an event handler, before it dispatches. */
function gridReducer(state: GridState, action: GridAction): GridState {
  switch (action.type) {
    case "received": {
      const { from } = action;
      return {
        ...state,
        ...rowsFrom(from),
        editFeatureEnabled:
          state.table === from.table &&
          state.dbIndex === from.dbIndex &&
          state.editFeatureEnabled,
      };
    }

    case "editFeatureSet":
      return { ...state, editFeatureEnabled: action.enabled };

    default: {
      const pending = state.changes[action.dbIndex] ?? NO_CHANGES;
      const { rows = state.rows, changes } = applyChange(
        state,
        pending,
        action
      );
      return {
        ...state,
        rows,
        changes: { ...state.changes, [action.dbIndex]: changes },
      };
    }
  }
}

/** How the database describes a column, if it has said. */
function fieldOf(
  columnFields: QueryField[] | undefined,
  column: string
): QueryField | undefined {
  return columnFields?.find((field) => field.name === column);
}

/**
 * The grid's own text box, except that a list or a document starts as JSON.
 *
 * Handed the value itself, the box would show `a,b` for a list and `[object Object]` for a
 * document, and neither can be typed into and read back. Once something has been typed,
 * `params.value` is that text, and no longer what is in the row.
 */
function editorFor(field: QueryField | undefined) {
  return function CellEditor(
    params: GridRenderEditCellParams<TableRow, JsonValue>
  ): React.ReactElement {
    const stored = params.row[params.field];
    const kind = kindOfCell(field, stored);
    return (
      <GridEditInputCell
        {...params}
        value={
          params.value === stored && (kind === "list" || kind === "json")
            ? editorText(stored, kind)
            : params.value
        }
      />
    );
  };
}

/**
 * `config.json` decides what a column is called, whether it is shown, whether it can be
 * edited and how wide it is. All four accessors are the ones the original used; what
 * changed is the shape they are poured into.
 *
 * `flex: 1` where no width is configured reproduces `react-table@6`'s behaviour of
 * sharing the container's width between the columns, with the same 100 px floor.
 */
function gridColumnsFor(
  dbIndex: number,
  table: string,
  columns: string[],
  columnFields: QueryField[] | undefined,
  editFeatureEnabled: boolean
): GridColDef<TableRow>[] {
  const defaultWidth = lib.getTableConfig(dbIndex, table, "defaultWidthPx");

  return columns
    .filter(
      (name) => lib.getColumnConfig(dbIndex, table, name, "visible") !== false
    )
    .map((name) => {
      const rename = lib.getColumnConfig(dbIndex, table, name, "rename");
      const editable = lib.getColumnConfig(dbIndex, table, name, "editable");
      const width = lib.getColumnConfig(dbIndex, table, name, "widthPx");
      const minWidth = lib.getColumnConfig(dbIndex, table, name, "minWidthPx");
      const maxWidth = lib.getColumnConfig(dbIndex, table, name, "maxWidthPx");
      const fixedWidth = width ?? defaultWidth;

      const column: GridColDef<TableRow> = {
        field: name,
        headerName: rename ?? name,
        minWidth: minWidth ?? 100,
        editable: editFeatureEnabled && editable !== false,
        cellClassName:
          editFeatureEnabled && editable !== false
            ? "postgui-cell--editable"
            : "",
        valueFormatter: displayValue,
        renderEditCell: editorFor(fieldOf(columnFields, name)),
      };
      if (fixedWidth !== null) {
        column.width = fixedWidth;
      } else {
        column.flex = 1;
      }
      if (maxWidth !== null) {
        column.maxWidth = maxWidth;
      }
      return column;
    });
}

/** Shared, so that an absent `columns` prop is not a new array on every render. */
const NO_COLUMNS: string[] = [];

const NO_MESSAGE = { visible: false, message: "" };

/**
 * The grid, the edit card, the download card, and the edits that have not been sent.
 *
 * A class until batch 16. Three things about the state are load-bearing:
 *
 * - **The rows are derived while rendering**, by the guarded dispatch below, whenever
 *   `data`, `dbIndex`, `dbPkInfo` or `table` is a new value. An effect would commit one frame of the
 *   new table over the old one's rows, in which several rows share an id. The guard is what
 *   keeps pending edits: `getDerivedStateFromProps` had one for the component's own renders
 *   and derived again on every render by the parent, which put a row back that a DELETE had
 *   just removed. `DataTable.races.test.tsx` pins the difference.
 * - **A write remembers where it was made.** `table` and `dbIndex` in the functions below
 *   are the ones on screen when Submit was pressed, and stay those until the response has
 *   been dealt with.
 * - **Three things are read when a write ends**, not when it begins. They are in `latest`.
 */
export default function DataTable(props: DataTableProps): React.ReactElement {
  const {
    columnFields,
    columns = NO_COLUMNS,
    data,
    dbIndex,
    dbPkInfo,
    insertNewRow,
    isLoggedIn,
    noDataText,
    refreshRows,
    table,
    token,
    url,
    userName,
  } = props;

  const [state, dispatch] = useReducer(gridReducer, props, initialGridState);
  if (
    data !== state.data ||
    dbIndex !== state.dbIndex ||
    dbPkInfo !== state.dbPkInfo ||
    table !== state.table
  ) {
    dispatch({ type: "received", from: { data, dbIndex, dbPkInfo, table } });
  }
  const { rows, rowIds, rowLocks, tablePrimaryKeys, editFeatureEnabled } =
    state;
  /** What is staged in the database on screen, in all of its tables. */
  const changes = state.changes[dbIndex] ?? NO_CHANGES;

  /** The JWT to send with a write, or null for the anonymous role. */
  const writeToken = isLoggedIn === true && token ? token : null;

  /**
   * The newest props that a write reads when it *ends*, which can be many renders after the
   * one it began in. The refresh has to re-read the address that is on screen by then, and
   * the audit row goes out as whoever is logged in by then, in the same database.
   */
  const latest = useRef({ dbIndex, refreshRows, userName, writeToken });
  useLayoutEffect(() => {
    latest.current = { dbIndex, refreshRows, userName, writeToken };
  });

  const [snackBar, setSnackBar] = useState(NO_MESSAGE);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(
    () => () => {
      clearTimeout(timer.current);
    },
    []
  );

  /** Hides the message. Also for the Snackbar's close button. */
  const handleRequestClose = (): void => {
    setSnackBar((current) => ({ ...current, visible: false }));
  };

  /**
   * Shows a message for `ms`, then hides it.
   *
   * The text is left as it was, because it can still be read while the snackbar fades out.
   * An earlier message's timer is stopped, or it would take this one away early.
   */
  const flash = (message: string, ms = 5000): void => {
    clearTimeout(timer.current);
    setSnackBar({ visible: true, message });
    timer.current = setTimeout(handleRequestClose, ms);
  };

  /** The grid's row id. See `keyRows`. */
  const getRowId = (row: TableRow): string =>
    // The fallback is unreachable: `rowIds` is built from the same array that is handed to
    // the grid, and the only other write to `rows` removes entries. Keyed the same way
    // regardless.
    rowIds.get(row) ?? primaryKeyId(row, tablePrimaryKeys);

  /** Allows `EditCard` to change the state here. */
  const changeEditFeatureEnabled = (enabled: boolean): void => {
    dispatch({ type: "editFeatureSet", enabled });
  };

  /** Deletes every change in the current table -- EditCard's "Remove All". */
  const deleteTableChanges = (): void => {
    const tableChanges = changes[table];
    if (tableChanges === undefined) {
      return;
    }
    let restored = false;
    for (const [column, rowChanges] of Object.entries(tableChanges)) {
      for (const [rowId, change] of Object.entries(rowChanges)) {
        restored =
          restoreValue(rows, rowIds, rowId, column, change) || restored;
      }
    }
    dispatch({ type: "tableChangesRemoved", dbIndex, table, restored });
  };

  /**
   * Removes one change -- the button beside each entry in `EditCard`.
   *
   * `noRestore` false puts the cell's original value back. `EditCard` passes true for a row
   * that was marked for deletion, whose values never changed.
   */
  const deleteChange = (
    column: string,
    rowId: string,
    noRestore: boolean
  ): void => {
    const change = changeAt(changes, table, column, rowId);
    const restored =
      !noRestore &&
      change !== undefined &&
      restoreValue(rows, rowIds, rowId, column, change);
    dispatch({
      type: "changeRemoved",
      dbIndex,
      table,
      column,
      rowId,
      restored,
    });
  };

  const postReqToChangeLog = (
    changedDbIndex: number,
    changeTimeStamp: string,
    tableChanged: string,
    primaryKey: Record<string, JsonValue>,
    columnChanged: string,
    oldValue: JsonValue | undefined,
    /**
     * Written down as `asText(newValue)`. `NewRow` hands it a whole inserted row.
     */
    newValue: JsonValue | undefined,
    notes: string
  ): Promise<void> => {
    /**
     * The user name is read here rather than passed in, and that is a fix.
     *
     * It used to be the ninth parameter, supplied by each of the three call sites. Two of
     * them passed the user's name; `NewRow` passed the string literal `"public"`,
     * so **every row inserted through the New Row dialog was audited as `public`** no
     * matter who was logged in. Found by `e2e/edit.spec.ts`, which read the audit row back
     * out of PostgreSQL and got `public` where it expected `admin@postgui.local`.
     *
     * A change log that records the wrong user is worse than no change log, and a
     * parameter every caller is supposed to fill in with the same value is a parameter
     * waiting to be filled in with something else. There is one source of the user's name
     * and this is now the only place that reads it.
     */
    const session =
      latest.current.dbIndex === changedDbIndex
        ? latest.current
        : // Another database was opened meanwhile, and a session is for one of them.
          { userName, writeToken };
    const changeLogURL = `${String(lib.getDbConfig(changedDbIndex, "url"))}/change_log`;

    // These columns are hardcoded ... the db schema for the change-log table is provided
    // separately, in scripts/CREATE TABLE change_log.sql.
    return insertRows(
      changeLogURL,
      {
        change_timestamp: changeTimeStamp,
        table_changed: tableChanged,
        primary_key_of_changed_row: JSON.stringify(primaryKey),
        column_changed: columnChanged,
        old_value: asText(oldValue) || "error",
        new_value: asText(newValue) || "error",
        notes,
        user_name: session.userName ?? "Unknown Username",
      },
      { token: session.writeToken }
    ).then(
      () => undefined,
      () => {
        flash("Error committing CHANGE LOG!");
      }
    );
  };

  /**
   * A write that was sent and did not do what was asked. The change stays in the card,
   * marked, with the reason beside it.
   */
  const writeFailed = (
    column: string,
    rowId: string,
    message: string,
    errorResp: PostgrestErrorBody | null,
    errorText: string | null
  ): void => {
    dispatch({
      type: "changeRejected",
      dbIndex,
      table,
      column,
      rowId,
      errorResp,
      errorText,
    });
    flash(message);
  };

  /**
   * A write that the server refused or that never reached it.
   *
   * `PGRST124` is the refusal `patchRow` and `deleteRow` ask for: the filter matched more
   * than one row, and nothing was written.
   */
  const writeRefused = (
    action: "change" | "delete",
    column: string,
    rowId: string,
    primaryKey: Record<string, JsonValue>,
    error: unknown
  ): void => {
    const failure = failureOf(error);
    if (reachedSeveralRows(failure)) {
      const message = describeWriteMiss(action, keyText(primaryKey), {
        kind: "refused",
      });
      writeFailed(column, rowId, message, null, message);
      return;
    }
    writeFailed(
      column,
      rowId,
      failure !== null
        ? describeFailure(failure, "rows")
        : action === "delete"
          ? "Row delete request failed."
          : "Database update failed.",
      failure === null ? null : errorBodyOf(failure),
      null
    );
  };

  /**
   * Records the rows a write really changed, when they are not the one row it was meant for.
   *
   * They did change, so the log says so, under their own keys. `note` is empty for the row
   * that was picked, and a row counts as that only when it is the one answered row carrying
   * the key the write was addressed to. Two that carry it cannot be told apart: it happens
   * when the key the database reports is not unique and the server could not refuse. The
   * value any other row held before is not known, because the answer carries the row as it
   * is now.
   */
  const auditOthers = (
    answered: TableRow[],
    primaryKey: Record<string, JsonValue>,
    edited: string | null,
    entry: (row: TableRow, note: string) => Promise<void>
  ): Promise<unknown> => {
    const where = keyText(primaryKey);
    const carrying = answered.filter((row) => hasKey(row, primaryKey, edited));
    return Promise.all(
      answered.map((row) => {
        if (!carrying.includes(row)) {
          return entry(
            row,
            `Not the row picked, which was the one where ${where}.`
          );
        }
        return entry(
          row,
          carrying.length === 1
            ? ""
            : `One of ${String(carrying.length)} rows found where ${where}: which of them was the one picked cannot be told.`
        );
      })
    );
  };

  /**
   * Sends one edit to the row `primaryKey` names, which is where the row is by now and not
   * always where the change was filed. Resolves with the row the database answered with, or
   * `null` when the edit was not made.
   */
  const submitPatch = (
    databaseUrl: string,
    { column: columnChanged, change }: PendingEdit,
    keyChanged: string,
    primaryKey: Record<string, JsonValue>
  ): Promise<TableRow | null> => {
    const { oldValue, newValue } = change;
    if (sameValue(oldValue, newValue)) {
      // Tell user that the change was not actually detected... and that they should
      // submit a bug.
      console.error(
        "Tell user that the change was not actually detected... and that they should submit a bug"
      );
      flash("Change was not detected.", 2500);
      return Promise.resolve(null);
    }

    const where = keyText(primaryKey);
    const edited = columnChanged in primaryKey ? columnChanged : null;

    return patchRow(
      rowUrl(databaseUrl, table, primaryKey),
      { [columnChanged]: newValue },
      { token: writeToken }
    )
      .then((answered) => {
        const miss = missOf(answered, primaryKey, edited);
        const changeTimeStamp = new Date(Date.now()).toISOString();
        if (miss !== null) {
          const message = describeWriteMiss("change", where, miss);
          writeFailed(columnChanged, keyChanged, message, null, message);
          return auditOthers(answered, primaryKey, edited, (row, note) =>
            postReqToChangeLog(
              dbIndex,
              changeTimeStamp,
              table,
              primaryKeyOf(row, Object.keys(primaryKey)),
              columnChanged,
              note === "" ? oldValue : "unknown",
              row[columnChanged],
              note
            )
          ).then(() => null);
        }
        // Nothing to restore: the new value is the truth now.
        dispatch({
          type: "changeRemoved",
          dbIndex,
          table,
          column: columnChanged,
          rowId: keyChanged,
          restored: false,
        });
        return postReqToChangeLog(
          dbIndex,
          changeTimeStamp,
          table,
          primaryKey,
          columnChanged,
          oldValue,
          newValue,
          ""
        ).then(() => answered[0] ?? null);
      })
      .catch((error: unknown) => {
        console.error(`PATCH ERROR RESP:${String(error)}`);
        writeRefused("change", columnChanged, keyChanged, primaryKey, error);
        return null;
      });
  };

  /** Deletes the row `primaryKey` names. See `submitPatch`. */
  const submitDelete = (
    databaseUrl: string,
    keyChanged: string,
    primaryKey: Record<string, JsonValue>
  ): Promise<unknown> => {
    const deletedRow = rows.find((row) => rowIds.get(row) === keyChanged);
    const where = keyText(primaryKey);

    return deleteRow(rowUrl(databaseUrl, table, primaryKey), {
      token: writeToken,
    })
      .then((answered) => {
        const miss = missOf(answered, primaryKey, null);
        const changeTimeStamp = new Date(Date.now()).toISOString();
        if (miss !== null) {
          const message = describeWriteMiss("delete", where, miss);
          writeFailed(DELETE_COLUMN, keyChanged, message, null, message);
          return auditOthers(answered, primaryKey, null, (row, note) =>
            postReqToChangeLog(
              dbIndex,
              changeTimeStamp,
              table,
              primaryKeyOf(row, Object.keys(primaryKey)),
              "ROW_DELETE",
              JSON.stringify(row),
              "{}",
              note === "" ? "ROW DELETED." : `ROW DELETED. ${note}`
            )
          );
        }
        return postReqToChangeLog(
          dbIndex,
          changeTimeStamp,
          table,
          primaryKey,
          "ROW_DELETE",
          deletedRow === undefined
            ? "Error finding old row..."
            : JSON.stringify(deletedRow),
          "{}",
          "ROW DELETED."
        ).then(() => {
          dispatch({ type: "rowDeleted", dbIndex, table, rowId: keyChanged });
        });
      })
      .catch((error: unknown) => {
        console.error(`ERROR RESP: ${String(error)}`);
        writeRefused("delete", DELETE_COLUMN, keyChanged, primaryKey, error);
      });
  };

  /**
   * Sends the current table's pending changes and clears each one as it lands.
   *
   * The writes are collected into a promise list so the grid can be refreshed **once**,
   * after all of them settle, rather than N times or not at all; and that refresh is the
   * fix for the stale-rows defect batch 4a found. Before it, a successful PATCH left
   * `props.data` holding the pre-write rows, so the next render by the parent repainted the
   * old value over the new one while PostgreSQL held the new one. `RightPane.refreshRows`
   * invalidates the cached row query and reads it again; see `src/api/queries.ts`.
   *
   * Rows are written side by side. The changes to one row go in the order `sendInOrder`
   * gives them, because one of them may change the key the others are addressed by.
   */
  const submitChanges = (): void => {
    const currentChanges = changes[table];
    if (currentChanges === undefined) {
      return;
    }

    const databaseUrl = String(lib.getDbConfig(dbIndex, "url"));
    const writes = plansFor(currentChanges, tablePrimaryKeys).map((plan) =>
      sendInOrder(plan, {
        patch: (edit, rowId, primaryKey) =>
          submitPatch(databaseUrl, edit, rowId, primaryKey),
        remove: (rowId, primaryKey) =>
          submitDelete(databaseUrl, rowId, primaryKey),
      })
    );

    if (writes.length > 0) {
      void Promise.allSettled(writes).then(() => {
        latest.current.refreshRows?.();
      });
    }
  };

  /**
   * Commits one edited cell.
   *
   * This is what `renderEditableCell`'s `onBlur` used to do, minus the DOM. The grid
   * hands back the row it holds (`previous`, the very object in `state.rows`) and a copy
   * carrying the edit, and takes whatever this returns as the new row. The stored object
   * is mutated in place and returned, deliberately: `rowIds` is keyed by row identity, so
   * swapping in the copy would orphan the row's id -- including when the edited column is
   * part of the primary key.
   */
  const processRowUpdate = (
    updated: TableRow,
    previous: TableRow
  ): TableRow => {
    const column = changedField(updated, previous);
    if (column === null) {
      return previous;
    }

    const oldValue = previous[column];
    const typed = updated[column];
    const reading = readTyped(
      typeof typed === "string" ? typed : editorText(typed, "json"),
      kindOfCell(fieldOf(columnFields, column), oldValue)
    );
    if ("problem" in reading) {
      // The cell goes back to what it was, so this is the only place that says why.
      flash(`Not changed. ${reading.problem}`);
      return previous;
    }
    const newValue = reading.value;
    if (sameValue(oldValue, newValue)) {
      return previous;
    }

    const rowId = getRowId(previous);
    if (rowLocks.has(rowId)) {
      // `isCellEditable` keeps the editor shut. Nothing is staged if it opens anyway.
      return previous;
    }
    const primaryKey = databaseKeyOf(
      previous,
      rowId,
      tablePrimaryKeys,
      changes[table]
    );
    previous[column] = newValue;
    dispatch({
      type: "cellEdited",
      dbIndex,
      table,
      column,
      rowId,
      primaryKey,
      oldValue,
      newValue,
    });
    return previous;
  };

  const markedForDeletion = new Set<GridRowId>(
    Object.keys(changes[table]?.[DELETE_COLUMN] ?? {})
  );

  /**
   * Row editing needs a session, and **logging out did not take it away.**
   *
   * Found by `e2e/login.spec.ts`. Logged out, the edit card does not render at all --
   * not because anything checks the session, but because `DbSchema` does not ask for
   * primary keys without a token, so `dbPkInfo` is empty and `tablePrimaryKeys` is
   * `[]`. Log in and then out again and `dbPkInfo` stays: the card, its Submit button,
   * its New Row dialog and the grid's checkbox column all remained, and the token was
   * quietly `null`, so the next write went out as `anon` -- which holds SELECT only --
   * and came back 401 with no hint that the reason was the session.
   *
   * The card's absence before login was therefore an accident of load order rather than
   * a decision, and the `&& isLoggedIn` makes it the decision it looked like. The
   * checkbox column is gated on the same fact, because the switch that turns it off
   * leaves with the card.
   */
  const canEdit = tablePrimaryKeys.length > 0 && isLoggedIn === true;

  return (
    <>
      <DataGrid<TableRow>
        /*
         * Remounted per table, and not only for tidiness.
         *
         * Selecting a different table replaces `columns`, replaces `rows` and flips
         * `checkboxSelection` off (the edit feature resets) in a single render, and
         * @mui/x-data-grid does not survive all three at once: its header list still
         * holds the `__check__` column after the lookup has dropped it, and React logs
         * `The prop colDef is marked as required in GridHeaderCheckbox, but its value
         * is undefined`. A new key makes it a mount rather than an update, which is
         * also the honest description of what happened -- and it drops the previous
         * table's sort model and page number, which named columns the new table may
         * not have.
         */
        key={table}
        rows={rows}
        columns={gridColumnsFor(
          dbIndex,
          table,
          columns,
          columnFields,
          editFeatureEnabled
        )}
        getRowId={getRowId}
        autoHeight
        density="compact"
        disableColumnMenu
        initialState={{
          pagination: { paginationModel: { pageSize: 10, page: 0 } },
        }}
        pageSizeOptions={[10, 50, 100, 200, 500, 1000]}
        checkboxSelection={editFeatureEnabled && canEdit}
        disableRowSelectionOnClick
        rowSelectionModel={{ type: "include", ids: markedForDeletion }}
        onRowSelectionModelChange={(model, details) => {
          dispatch({
            type: "selectionChanged",
            dbIndex,
            table,
            model,
            bulk: details.reason === "multipleRowsSelection",
          });
        }}
        /*
         * A row whose key cannot be trusted is shown and cannot be touched: no editor, no
         * checkbox. The class takes the editable look off its cells. It is a class on the
         * row and not a `cellClassName` that asks, because that would make the column list
         * depend on the rows and rebuild it, widths and all, whenever they are read again.
         */
        isCellEditable={(params) => !rowLocks.has(String(params.id))}
        isRowSelectable={(params) => !rowLocks.has(String(params.id))}
        onCellDoubleClick={(params) => {
          const lock = rowLocks.get(String(params.id));
          if (editFeatureEnabled && canEdit && lock !== undefined) {
            flash(describeLockedRow(lock));
          }
        }}
        processRowUpdate={processRowUpdate}
        onProcessRowUpdateError={(error: unknown) => {
          console.error(`CELL EDIT ERROR: ${String(error)}`);
        }}
        getRowClassName={(params) =>
          [
            params.indexRelativeToCurrentPage % 2 === 1
              ? "postgui-row--odd"
              : "",
            markedForDeletion.has(String(params.id))
              ? "postgui-row--deleting"
              : "",
            rowLocks.has(String(params.id)) ? "postgui-row--locked" : "",
          ]
            .filter(Boolean)
            .join(" ")
        }
        localeText={{ noRowsLabel: noDataText ?? "No rows found" }}
        sx={styleSheet.grid}
      />

      <div style={styleSheet.cardGroups}>
        <Grid
          container
          spacing={10}
          direction={canEdit ? "row" : "row-reverse"}
        >
          {canEdit && (
            <Grid size={{ sm: 12, md: 6 }}>
              {/*
                Named props rather than `{...props}`. The spread was there
                because `EditCard.js` forwarded its whole prop object on to
                `NewRow.js`, and neither file was typed, so nobody had to say which
                of the fifteen props either actually read. Both are TypeScript now
                and both declare what they need -- `EditCard` reads eight of these
                and passes six down. `columns` and `url` are not among them.
              */}
              <EditCard
                dbIndex={dbIndex}
                table={table}
                dbPkInfo={dbPkInfo}
                columnFields={columnFields}
                isLoggedIn={isLoggedIn}
                token={token}
                insertNewRow={insertNewRow}
                featureEnabled={editFeatureEnabled}
                lockedRows={lockNotices(rowLocks)}
                changesMade={changes}
                submitChanges={submitChanges}
                deleteChange={deleteChange}
                deleteTableChanges={deleteTableChanges}
                postReqToChangeLog={postReqToChangeLog}
                changeEditFeatureEnabled={changeEditFeatureEnabled}
              />
            </Grid>
          )}
          <Grid size={{ sm: 12, md: 6 }}>
            <Downloads
              {...props}
              table={table}
              columns={columns}
              data={rows}
              url={url}
            />
          </Grid>
        </Grid>
      </div>

      <Snackbar
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
        open={snackBar.visible}
        onClose={handleRequestClose}
        message={<span id="message-id">{snackBar.message}</span>}
        action={[
          <IconButton
            key="close"
            aria-label="Close"
            color="secondary"
            style={styleSheet.close}
            onClick={handleRequestClose}
            size="large"
          >
            {" "}
            <CloseIcon />{" "}
          </IconButton>,
        ]}
        slotProps={{ content: { "aria-describedby": "message-id" } }}
      />
    </>
  );
}

const styleSheet = {
  close: {
    width: 16,
    height: 16,
  },
  cardGroups: {
    flexGrow: 1,
  },
  /**
   * The first `sx` in the application. Batch 5 installed emotion and the theme but left
   * every component on inline `style={{...}}`, because there was no JSS to convert and
   * rewriting 117 working inline styles would have been a large, untestable diff. These
   * four rules cannot be inline styles -- they target the grid's internals -- so this is
   * where `sx` earns its place rather than where it was introduced for its own sake.
   *
   * `-odd`, the bold headers and the striped body reproduce `react-table@6`'s
   * `-striped -highlight` classes; `-deleting` reproduces the `getTrProps` that painted a
   * marked row `lightpink` with a line through it; `-editable` reproduces the editable
   * cell's own background and pink underline.
   */
  grid: {
    "& .MuiDataGrid-columnHeaderTitle": { fontWeight: "bold" },
    "& .postgui-row--odd": { backgroundColor: "rgba(0, 0, 0, 0.03)" },
    "& .MuiDataGrid-row:hover": { backgroundColor: "rgba(0, 0, 0, 0.05)" },
    // Specific enough to beat `.Mui-selected`, which the checkbox column also sets on
    // the row and which would otherwise paint it the theme's selection grey.
    ["& .MuiDataGrid-row.postgui-row--deleting," +
      " & .MuiDataGrid-row.postgui-row--deleting.Mui-selected," +
      " & .MuiDataGrid-row.postgui-row--deleting.Mui-selected:hover"]: {
      backgroundColor: "lightpink",
      textDecoration: "line-through",
    },
    "& .postgui-cell--editable": {
      backgroundColor: "#fafafa",
      borderBottom: "1px solid lightpink",
    },
    // A locked row's cells are not editable, so they do not look it.
    "& .postgui-row--locked .postgui-cell--editable": {
      backgroundColor: "transparent",
      borderBottom: "none",
      cursor: "not-allowed",
    },
  },
};
