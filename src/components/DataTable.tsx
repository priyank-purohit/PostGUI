import CloseIcon from "@mui/icons-material/Close";
import Grid from "@mui/material/Grid";
import IconButton from "@mui/material/IconButton";
import Snackbar from "@mui/material/Snackbar";
import {
  DataGrid,
  type GridColDef,
  type GridRowId,
  type GridRowSelectionModel,
} from "@mui/x-data-grid";
import React, { Component } from "react";

import {
  deleteRows,
  insertRows,
  type JsonInput,
  patchRows,
} from "../api/client";
import {
  type ApiFailure,
  failureOf,
  type PostgrestErrorBody,
} from "../api/errors";
import { describeFailure } from "../api/messages";
import type { JsonValue, PrimaryKeyEntry, TableRow } from "../api/schemas";
import * as lib from "../utils/library";
import type { QueryField } from "../utils/library";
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
  /**
   * `JsonInput`, not `JsonValue`: this is the value that goes into the PATCH body, and
   * the cell editor can only ever produce a scalar. A column holding an array or an
   * object is displayed and can be read back, but a hand-typed replacement for one is
   * not something this component can construct.
   */
  newValue?: JsonInput;
  /** The row's primary key as `{ column: value }`, which is what builds the PostgREST filter. */
  primaryKey: Record<string, JsonValue>;
  rowId?: GridRowId;
  /** True when this entry marks the row for deletion rather than editing a cell. */
  delete?: boolean;
  error?: boolean;
  errorResp?: PostgrestErrorBody | null;
}

/** column -> row id -> change. `DELETE_COLUMN` holds the row deletions. */
export type ColumnChanges = Record<string, Record<string, PendingChange>>;
/** table -> the above. */
export type ChangesByTable = Record<string, ColumnChanges>;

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
   * The four props below are not read here -- they are forwarded to `EditCard`,
   * `Downloads` and `NewRow` through the `{...this.props}` spreads at the bottom of
   * `render`. They are declared because `RightPane` became TypeScript in batch 7 and
   * passes them by name, which is excess-property-checked; before that it was `.js` and
   * nothing looked.
   */
  allColumns?: string[];
  totalRows?: Nullable<number>;
  /** The columns the query builder describes. `NewRow` renders one input per entry. */
  columnFields?: QueryField[];
  insertNewRow?: (rows: TableRow[]) => void;
}

interface DataTableState {
  /** The props object `getDerivedStateFromProps` last derived from. */
  lastProps: DataTableProps;
  table: string;
  columns: string[];
  url: string;
  rows: TableRow[];
  /** Row object -> grid row id, built with `rows` so the two cannot disagree. */
  rowIds: Map<TableRow, string>;
  tablePrimaryKeys: string[];
  editFeatureEnabled: boolean;
  editFeatureChangesMade: ChangesByTable;
  snackBarVisibility: boolean;
  snackBarMessage: string;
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
 * The grid's row ids.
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
 */
function rowIdsFor(
  rows: TableRow[],
  primaryKeys: string[]
): Map<TableRow, string> {
  const ids = new Map<TableRow, string>();
  rows.forEach((row, index) => {
    ids.set(
      row,
      primaryKeys.length === 0
        ? `#${String(index)}`
        : primaryKeyId(row, primaryKeys)
    );
  });
  return ids;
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

/**
 * Re-types an edited cell against the value it replaced.
 *
 * The grid's editor always hands back a string, exactly as `contentEditable` did, and
 * PostgREST rejects `"12"` for an integer column. The original inferred the target type
 * from `typeof oldValue`, which is the only type information this component has -- there
 * is no per-column schema here -- so the inference is kept verbatim.
 */
function coerceToOldType(
  raw: JsonValue | undefined,
  oldValue: JsonValue | undefined
): Exclude<JsonInput, undefined> {
  const text = raw === null || raw === undefined ? "" : asText(raw);
  if (text === "") {
    return null;
  }
  if (typeof oldValue === "number") {
    return Number(text);
  }
  if (typeof oldValue === "boolean") {
    return Boolean(text);
  }
  return text;
}

export default class DataTable extends Component<
  DataTableProps,
  DataTableState
> {
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(props: DataTableProps) {
    super(props);
    const rows = [...(props.data ?? [])];
    const tablePrimaryKeys = primaryKeysFor(props.dbPkInfo, props.table);
    this.state = {
      // The props object `getDerivedStateFromProps` last derived from. Seeded so the
      // first render keeps the values set here rather than re-deriving them.
      lastProps: props,
      table: props.table,
      columns: props.columns ?? [],
      url: props.url,
      rows,
      rowIds: rowIdsFor(rows, tablePrimaryKeys),
      tablePrimaryKeys,
      editFeatureEnabled: false,
      editFeatureChangesMade: {},
      snackBarVisibility: false,
      snackBarMessage: "Unknown error",
    };
  }

  /**
   * Was `componentWillReceiveProps` until batch 4, and carried that lifecycle's ordering
   * bug verbatim until this one.
   *
   * Batch 4 preserved it deliberately rather than change behaviour during a React
   * upgrade: `addPkAsId(props.data, state.tablePrimaryKeys)` keyed the incoming rows with
   * the **pre-update** primary keys, and `state.table` -- not `props.table` -- decided
   * which table's keys to look up next. See `rowIdsFor` for what that produced. Both
   * reads are `props` now, so the rows, their ids and the key list are all derived from
   * the same props object in the same pass.
   *
   * The `props === state.lastProps` guard is unchanged and still load-bearing.
   * `componentWillReceiveProps` ran only when the parent re-rendered;
   * `getDerivedStateFromProps` runs before every render, and this component calls
   * `setState` while the user edits cells -- without the guard, each commit would throw
   * away `state.rows`, including the pending edits, and replace it with `props.data`.
   */
  static getDerivedStateFromProps(
    props: DataTableProps,
    state: DataTableState
  ): Partial<DataTableState> | null {
    if (props === state.lastProps) {
      return null;
    }

    // Copied, not aliased. `RightPane.insertNewRow` splices the new row into its own
    // `state.rawData` **in place** and re-renders with the same array object, so a
    // component that stored the reference would hand `@mui/x-data-grid` a prop whose
    // identity had not changed and the grid would not re-sync -- the inserted row simply
    // would not appear. The old `addPkAsId` copied as a side effect of mapping; this says
    // so on purpose.
    const rows = [...(props.data ?? [])];
    const tablePrimaryKeys = primaryKeysFor(props.dbPkInfo, props.table);

    return {
      lastProps: props,
      table: props.table,
      columns: props.columns ?? [],
      url: props.url,
      rows,
      rowIds: rowIdsFor(rows, tablePrimaryKeys),
      tablePrimaryKeys,
      editFeatureEnabled:
        state.table !== props.table ? false : state.editFeatureEnabled,
    };
  }

  componentWillUnmount(): void {
    clearTimeout(this.timer);
  }

  /** Shows a message for `ms`, then puts the snackbar back to its resting state. */
  private flash(message: string, ms = 5000): void {
    this.setState(
      { snackBarVisibility: true, snackBarMessage: message },
      () => {
        this.timer = setTimeout(() => {
          this.setState({
            snackBarVisibility: false,
            snackBarMessage: "Unknown error",
          });
        }, ms);
      }
    );
  }

  /** The JWT to send with a write, or null for the anonymous role. */
  private token(): string | null {
    return this.props.isLoggedIn === true && this.props.token
      ? this.props.token
      : null;
  }

  /** The grid's row id. See `rowIdsFor`. */
  private getRowId = (row: TableRow): GridRowId => {
    const id = this.state.rowIds.get(row);
    // Unreachable: `rowIds` is built from the same array that is handed to the grid, and
    // the only other write to `rows` removes entries. Keyed the same way regardless.
    return id ?? primaryKeyId(row, this.state.tablePrimaryKeys);
  };

  /** `{ column: value }` for the row's primary key -- the shape `EditCard` renders. */
  private primaryKeyOf(row: TableRow): Record<string, JsonValue> {
    const primaryKey: Record<string, JsonValue> = {};
    for (const key of this.state.tablePrimaryKeys) {
      primaryKey[key] = row[key] ?? null;
    }
    return primaryKey;
  }

  /** `col.eq.value,col2.eq.value2` -- the inside of PostgREST's `and=(...)`. */
  private primaryKeyAsUrlParam(primaryKey: Record<string, JsonValue>): string {
    return Object.entries(primaryKey)
      .map(([column, value]) => `${column}.eq.${asText(value)}`)
      .join(",");
  }

  /** Allows `EditCard` to change the state here. */
  changeEditFeatureEnabled = (featureEnabled: boolean): void => {
    this.setState({ editFeatureEnabled: featureEnabled });
  };

  /** Deletes every change in the current table -- EditCard's "Remove All". */
  deleteTableChanges = (): void => {
    this.setState((prev) => {
      const columns = prev.editFeatureChangesMade[prev.table];
      if (columns === undefined) {
        return null;
      }
      let rows = prev.rows;
      for (const [column, changes] of Object.entries(columns)) {
        for (const [rowId, change] of Object.entries(changes)) {
          rows = restoreValue(rows, prev.rowIds, rowId, column, change);
        }
      }
      return {
        rows,
        editFeatureChangesMade: omit(prev.editFeatureChangesMade, prev.table),
      };
    });
  };

  /**
   * Removes one change.
   *
   * `noRestore` carries three meanings, all of them from the original: `false` puts the
   * cell's original value back, `true` leaves the new value alone (used after a
   * successful PATCH, where the new value is now the truth), and the string `"delete"`
   * drops the row out of the grid after a successful DELETE.
   */
  deleteChange = (
    column: string,
    key: string,
    noRestore: boolean | "delete"
  ): void => {
    this.setState((prev) => {
      let rows = prev.rows;

      if (noRestore === false) {
        const change = changeAt(
          prev.editFeatureChangesMade,
          prev.table,
          column,
          key
        );
        if (change !== undefined) {
          rows = restoreValue(rows, prev.rowIds, key, column, change);
        }
      }

      if (column === DELETE_COLUMN && key !== "" && noRestore === "delete") {
        rows = rows.filter((row) => prev.rowIds.get(row) !== key);
      }

      return {
        rows,
        editFeatureChangesMade: withoutChange(
          prev.editFeatureChangesMade,
          prev.table,
          column,
          key
        ),
      };
    });
  };

  /** Marks a change as rejected by the server, so EditCard can show why. */
  private setChangeError(
    column: string,
    key: string,
    errorResp: PostgrestErrorBody | null
  ): void {
    this.setState((prev) => {
      const change = changeAt(
        prev.editFeatureChangesMade,
        prev.table,
        column,
        key
      );
      if (change === undefined) {
        return null;
      }
      return {
        editFeatureChangesMade: withChange(
          prev.editFeatureChangesMade,
          prev.table,
          column,
          key,
          { ...change, error: true, errorResp }
        ),
      };
    });
  }

  postReqToChangeLog = (
    dbIndex: number,
    changeTimeStamp: string,
    tableChanged: string,
    primaryKey: Record<string, JsonValue>,
    columnChanged: string,
    oldValue: JsonValue | undefined,
    /**
     * `JsonValue`, not `JsonInput`. This is the only consumer of a change's new value
     * that does not put it in a PATCH body -- it writes `asText(newValue)` into the
     * change log -- and `NewRow` hands it a whole inserted row, which is an object.
     * The old signature said `JsonInput` and `NewRow.js` passed the object anyway; it
     * was untyped, so nothing looked.
     */
    newValue: JsonValue | undefined,
    notes: string
  ): Promise<void> => {
    /**
     * The user name is read here rather than passed in, and that is a fix.
     *
     * It used to be the ninth parameter, supplied by each of the three call sites. Two of
     * them passed `this.props.userName`; `NewRow` passed the string literal `"public"`,
     * so **every row inserted through the New Row dialog was audited as `public`** no
     * matter who was logged in. Found by `e2e/edit.spec.ts`, which read the audit row back
     * out of PostgreSQL and got `public` where it expected `admin@postgui.local`.
     *
     * A change log that records the wrong user is worse than no change log, and a
     * parameter every caller is supposed to fill in with the same value is a parameter
     * waiting to be filled in with something else. There is one source of the user's name
     * and this is now the only place that reads it.
     */
    const userName = this.props.userName ?? "Unknown Username";
    const changeLogURL = `${String(lib.getDbConfig(dbIndex, "url"))}/change_log`;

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
        user_name: userName,
      },
      { token: this.token() }
    ).then(
      () => undefined,
      () => {
        this.flash("Error committing CHANGE LOG!");
      }
    );
  };

  /**
   * Sends the current table's pending changes and clears each one as it lands.
   *
   * Two things changed here, and only two. The writes are collected into a promise list
   * so the grid can be refreshed **once**, after all of them settle, rather than N times
   * or not at all; and that refresh is the fix for the stale-rows defect batch 4a found.
   * Before it, a successful PATCH left `props.data` holding the pre-write rows, so the
   * next render by the parent repainted the old value over the new one while PostgreSQL
   * held the new one. `RightPane.refreshRows` invalidates the cached row query and reads
   * it again; see `src/api/queries.ts`.
   */
  submitChanges = (): void => {
    const { table, editFeatureChangesMade } = this.state;
    const currentChanges = editFeatureChangesMade[table];
    if (currentChanges === undefined) {
      return;
    }

    const baseUrl = `${String(lib.getDbConfig(this.props.dbIndex, "url"))}/${table}`;
    const writes: Promise<unknown>[] = [];

    for (const [columnChanged, rowChanges] of Object.entries(currentChanges)) {
      for (const [keyChanged, change] of Object.entries(rowChanges)) {
        const { primaryKey, oldValue, newValue } = change;
        const url = `${baseUrl}?and=(${this.primaryKeyAsUrlParam(primaryKey)})`;

        if (change.delete === true) {
          writes.push(this.submitDelete(url, keyChanged, change));
        } else if (asText(oldValue) !== asText(newValue)) {
          writes.push(
            this.submitPatch(
              url,
              columnChanged,
              keyChanged,
              primaryKey,
              oldValue,
              newValue
            )
          );
        } else {
          // Tell user that the change was not actually detected... and that they should
          // submit a bug.
          console.error(
            "Tell user that the change was not actually detected... and that they should submit a bug"
          );
          this.flash("Change was not detected.", 2500);
        }
      }
    }

    if (writes.length > 0) {
      void Promise.allSettled(writes).then(() => {
        this.props.refreshRows?.();
      });
    }
  };

  private submitPatch(
    url: string,
    columnChanged: string,
    keyChanged: string,
    primaryKey: Record<string, JsonValue>,
    oldValue: JsonValue | undefined,
    newValue: JsonInput
  ): Promise<unknown> {
    return patchRows(
      url,
      { [columnChanged]: newValue },
      { token: this.token() }
    )
      .then(() => {
        // true => do not restore the original value; the new one is the truth now.
        this.deleteChange(columnChanged, keyChanged, true);
        return this.postReqToChangeLog(
          this.props.dbIndex,
          new Date(Date.now()).toISOString(),
          this.state.table,
          primaryKey,
          columnChanged,
          oldValue,
          newValue,
          ""
        );
      })
      .catch((error: unknown) => {
        const failure = failureOf(error);
        console.error(`PATCH ERROR RESP:${String(error)}`);
        this.setChangeError(
          columnChanged,
          keyChanged,
          failure === null ? null : errorBodyOf(failure)
        );
        this.flash(
          failure !== null
            ? describeFailure(failure, "rows")
            : "Database update failed."
        );
      });
  }

  private submitDelete(
    url: string,
    keyChanged: string,
    change: PendingChange
  ): Promise<unknown> {
    const deletedRow = this.state.rows.find(
      (row) => this.state.rowIds.get(row) === keyChanged
    );

    return deleteRows(url, { token: this.token() })
      .then(() =>
        this.postReqToChangeLog(
          this.props.dbIndex,
          new Date(Date.now()).toISOString(),
          this.state.table,
          change.primaryKey,
          "ROW_DELETE",
          deletedRow === undefined
            ? "Error finding old row..."
            : JSON.stringify(deletedRow),
          "{}",
          "ROW DELETED."
        ).then(() => {
          this.deleteChange(DELETE_COLUMN, keyChanged, "delete");
        })
      )
      .catch((error: unknown) => {
        const failure = failureOf(error);
        console.error(`ERROR RESP: ${String(error)}`);
        this.setChangeError(
          DELETE_COLUMN,
          keyChanged,
          failure === null ? null : errorBodyOf(failure)
        );
        this.flash(
          failure !== null
            ? describeFailure(failure, "rows")
            : "Row delete request failed."
        );
      });
  }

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
  private processRowUpdate = (
    updated: TableRow,
    previous: TableRow
  ): TableRow => {
    const field = changedField(updated, previous);
    if (field === null) {
      return previous;
    }

    const oldCellValue = previous[field];
    const newCellValue = coerceToOldType(updated[field], oldCellValue);

    // When the original value is NULL and the user does not change it, the editor still
    // reports "", which would otherwise be logged as NULL -> NULL.
    if (
      asText(oldCellValue) === asText(newCellValue) ||
      (asText(oldCellValue) === "null" && asText(newCellValue) === "")
    ) {
      return previous;
    }

    const rowId = String(this.getRowId(previous));
    const primaryKey = this.primaryKeyOf(previous);
    previous[field] = newCellValue;

    this.setState((prev) => {
      const existing = changeAt(
        prev.editFeatureChangesMade,
        prev.table,
        field,
        rowId
      );
      // "Original" means the value in the database, so the first edit of a cell wins.
      const originalValue =
        existing === undefined ? oldCellValue : existing.oldValue;

      const changes =
        asText(originalValue) === asText(newCellValue)
          ? // Edited back to where it started -- there is nothing left to submit.
            withoutChange(prev.editFeatureChangesMade, prev.table, field, rowId)
          : withChange(prev.editFeatureChangesMade, prev.table, field, rowId, {
              oldValue: originalValue,
              newValue: newCellValue,
              primaryKey,
              rowId,
            });

      return { rows: [...prev.rows], editFeatureChangesMade: changes };
    });

    return previous;
  };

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
  private handleSelectionChange = (model: GridRowSelectionModel): void => {
    this.setState((prev) => {
      const current = new Set(
        Object.keys(
          prev.editFeatureChangesMade[prev.table]?.[DELETE_COLUMN] ?? {}
        )
      );
      const wanted =
        model.type === "exclude"
          ? // "everything except these" -- only the header checkbox produces it.
            null
          : new Set([...model.ids].map(String));

      let changes = prev.editFeatureChangesMade;

      if (
        wanted === null ||
        [...wanted].filter((id) => !current.has(id)).length > 1
      ) {
        for (const id of current) {
          changes = withoutChange(changes, prev.table, DELETE_COLUMN, id);
        }
        return { editFeatureChangesMade: changes };
      }

      for (const id of current) {
        if (!wanted.has(id)) {
          changes = withoutChange(changes, prev.table, DELETE_COLUMN, id);
        }
      }
      for (const id of wanted) {
        if (!current.has(id)) {
          const row = prev.rows.find(
            (candidate) => prev.rowIds.get(candidate) === id
          );
          if (row !== undefined) {
            changes = withChange(changes, prev.table, DELETE_COLUMN, id, {
              primaryKey: this.primaryKeyOf(row),
              rowId: id,
              delete: true,
            });
          }
        }
      }
      return { editFeatureChangesMade: changes };
    });
  };

  /** For the Snackbar close button. */
  private handleRequestClose = (): void => {
    this.setState({ snackBarVisibility: false });
  };

  /**
   * `config.json` decides what a column is called, whether it is shown, whether it can be
   * edited and how wide it is. All four accessors are the ones the original used; what
   * changed is the shape they are poured into.
   *
   * `flex: 1` where no width is configured reproduces `react-table@6`'s behaviour of
   * sharing the container's width between the columns, with the same 100 px floor.
   */
  private buildColumns(): GridColDef<TableRow>[] {
    const { dbIndex } = this.props;
    const { table, columns, editFeatureEnabled } = this.state;
    const defaultWidth = lib.getTableConfig(dbIndex, table, "defaultWidthPx");

    return columns
      .filter(
        (name) => lib.getColumnConfig(dbIndex, table, name, "visible") !== false
      )
      .map((name) => {
        const rename = lib.getColumnConfig(dbIndex, table, name, "rename");
        const editable = lib.getColumnConfig(dbIndex, table, name, "editable");
        const width = lib.getColumnConfig(dbIndex, table, name, "widthPx");
        const minWidth = lib.getColumnConfig(
          dbIndex,
          table,
          name,
          "minWidthPx"
        );
        const maxWidth = lib.getColumnConfig(
          dbIndex,
          table,
          name,
          "maxWidthPx"
        );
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

  render(): React.ReactNode {
    const {
      rows,
      tablePrimaryKeys,
      editFeatureEnabled,
      editFeatureChangesMade,
      table,
    } = this.state;
    const markedForDeletion = new Set<GridRowId>(
      Object.keys(editFeatureChangesMade[table]?.[DELETE_COLUMN] ?? {})
    );

    /**
     * Row editing needs a session, and **logging out did not take it away.**
     *
     * Found by `e2e/login.spec.ts`. Logged out, the edit card does not render at all --
     * not because anything checks the session, but because `DbSchema` does not ask for
     * primary keys without a token, so `dbPkInfo` is empty and `tablePrimaryKeys` is
     * `[]`. Log in and then out again and `dbPkInfo` stays: the card, its Submit button,
     * its New Row dialog and the grid's checkbox column all remained, and `token()`
     * quietly returned `null`, so the next write went out as `anon` -- which holds SELECT
     * only -- and came back 401 with no hint that the reason was the session.
     *
     * The card's absence before login was therefore an accident of load order rather than
     * a decision, and the `&& isLoggedIn` makes it the decision it looked like. The
     * checkbox column is gated on the same fact, because the switch that turns it off
     * leaves with the card.
     */
    const canEdit =
      tablePrimaryKeys.length > 0 && this.props.isLoggedIn === true;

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
          columns={this.buildColumns()}
          getRowId={this.getRowId}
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
          onRowSelectionModelChange={this.handleSelectionChange}
          processRowUpdate={this.processRowUpdate}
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
            ]
              .filter(Boolean)
              .join(" ")
          }
          localeText={{ noRowsLabel: this.props.noDataText ?? "No rows found" }}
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
                  Named props rather than `{...this.props}`. The spread was there
                  because `EditCard.js` forwarded its whole prop object on to
                  `NewRow.js`, and neither file was typed, so nobody had to say which
                  of the fifteen props either actually read. Both are TypeScript now
                  and both declare what they need -- `EditCard` reads eight of these
                  and passes six down. `columns` and `url` are not among them.
                */}
                <EditCard
                  dbIndex={this.props.dbIndex}
                  table={this.state.table}
                  dbPkInfo={this.props.dbPkInfo}
                  columnFields={this.props.columnFields}
                  isLoggedIn={this.props.isLoggedIn}
                  token={this.props.token}
                  insertNewRow={this.props.insertNewRow}
                  featureEnabled={editFeatureEnabled}
                  changesMade={editFeatureChangesMade}
                  submitChanges={this.submitChanges}
                  deleteChange={this.deleteChange}
                  deleteTableChanges={this.deleteTableChanges}
                  postReqToChangeLog={this.postReqToChangeLog}
                  changeEditFeatureEnabled={this.changeEditFeatureEnabled}
                />
              </Grid>
            )}
            <Grid size={{ sm: 12, md: 6 }}>
              <Downloads
                {...this.props}
                table={this.state.table}
                columns={this.state.columns}
                data={rows}
                url={this.state.url}
              />
            </Grid>
          </Grid>
        </div>

        <Snackbar
          anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
          open={this.state.snackBarVisibility}
          onClose={this.handleRequestClose}
          message={<span id="message-id">{this.state.snackBarMessage}</span>}
          action={[
            <IconButton
              key="close"
              aria-label="Close"
              color="secondary"
              style={styleSheet.close}
              onClick={this.handleRequestClose}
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
}

/**
 * Puts a change's original value back into the row it came from.
 *
 * `oldValue !== undefined` rather than the original's truthiness test. That test skipped
 * the restore whenever the original value was `0`, `""`, `false` or `null` -- so removing
 * a pending change on such a cell left the *new* value on screen with nothing left to
 * submit it. Not one of this batch's three named defects, but a one-token repair in code
 * that was being rewritten anyway.
 */
function restoreValue(
  rows: TableRow[],
  rowIds: Map<TableRow, string>,
  rowId: string,
  column: string,
  change: PendingChange
): TableRow[] {
  if (change.oldValue === undefined) {
    return rows;
  }
  const row = rows.find((candidate) => rowIds.get(candidate) === rowId);
  if (row === undefined) {
    return rows;
  }
  row[column] = change.oldValue;
  return [...rows];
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
  },
};
