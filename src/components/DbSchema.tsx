import Chip from "@mui/material/Chip";
import Collapse from "@mui/material/Collapse";
import IconButton from "@mui/material/IconButton";
import List from "@mui/material/List";
import ListItemIcon from "@mui/material/ListItemIcon";
import ListItemText from "@mui/material/ListItemText";
import ListSubheader from "@mui/material/ListSubheader";
import Snackbar from "@mui/material/Snackbar";
import ClearIcon from "@mui/icons-material/Clear";
import CloseIcon from "@mui/icons-material/Close";
import FolderIcon from "@mui/icons-material/Folder";
import FolderIconOpen from "@mui/icons-material/FolderOpen";
import KeyboardArrowDownIcon from "@mui/icons-material/KeyboardArrowDown";
import VisibilityIcon from "@mui/icons-material/Visibility";
import VisibilityOffIcon from "@mui/icons-material/VisibilityOff";
import type React from "react";
import { useEffect, useEffectEvent, useLayoutEffect, useReducer } from "react";
import { failureOf, type ApiFailure } from "../api/errors";
import {
  dataOf,
  isSettled,
  useForeignKeys,
  useOpenApiDocument,
  usePrimaryKeys,
  type Read,
} from "../api/hooks";

import { describeEmpty, describeFailure, type Endpoint } from "../api/messages";
import { isCancellation } from "../api/queries";
import type {
  ForeignKey,
  OpenApiDefinitions,
  OpenApiDocument,
  PrimaryKeyEntry,
} from "../api/schemas";
import * as lib from "../utils/library";
import { indigo } from "@mui/material/colors";
import ListItem from "@mui/material/ListItem";
import ListItemButton from "@mui/material/ListItemButton";

export interface IDbSchemaProps {
  dbIndex: number;
  table: string;
  searchTerm: string;
  token: Nullable<string>;
  changeTable: (table: string) => void;
  changeColumns: (columns: Array<string>) => void;
  changeVisibleColumns: (columns: Array<string>) => void;
  changeSearchTerm: (term: string) => void;
  changeDbSchemaDefinitions: (definitions: OpenApiDefinitions) => void;
  changeDbPkInfo: (pkInfo: Array<PrimaryKeyEntry>) => void;
}

/**
 * What the tree below renders from, once the three hooks in `DbSchema` (bottom of this
 * file) have run. Batch 4 split the component in two so that a class could consume
 * `useQuery`. The class is gone and the split stays: the wrapper decides what to ask the
 * database, and the view decides what the answers mean.
 */
interface IDbSchemaViewProps extends IDbSchemaProps {
  schema: Read<OpenApiDocument>;
  foreignKeys: Read<Array<ForeignKey>>;
  primaryKeys: Read<Array<PrimaryKeyEntry>>;
}

interface ISearchResult {
  columns?: Array<string>;
  foreign_keys?: Record<
    string,
    { foreign_table: string; foreign_column: string }
  >;
}

type SearchResults = Record<string, ISearchResult>;

/**
 * One thing that went wrong (or came back empty) while reading a database.
 *
 * `null` means "nothing to say". Crucially, `kind: "empty"` is *not* a failure -- it is
 * a successful, well-formed, zero-length answer, which is a different sentence and used
 * to be reported as a missing function.
 */
type Outcome = Nullable<{
  kind: ApiFailure["kind"] | "empty";
  message: string;
}>;

/** The part of the tree's state that searching reads. */
interface SearchableSchema {
  dbIndex: number;
  tables: Array<string>;
  /**
   * Table name -> its column names.
   *
   * This used to live directly on `this.state` under the table's own name
   * (`this.setState({ [table]: columns })`), alongside one
   * `this.state[table + column + "Visibility"]` entry per column. That is untypeable --
   * the state object's keys were the contents of someone else's database -- and it is
   * why `DbSchema` could not be converted to TypeScript without this restructure.
   */
  columnsByTable: Record<string, Array<string>>;
  dbFkSchema: Nullable<Array<ForeignKey>>;
}

/** Something the parent has to be told about. See `SchemaState.news`. */
type News =
  | "database"
  | "definitions"
  | "firstSelection"
  | "primaryKeys"
  | "selection"
  | "visibleColumns";

interface SchemaState extends SearchableSchema {
  // The inputs this state was last reconciled with; `dbIndex` above is one more. A
  // difference between one of these and the prop it mirrors is what `prevProps` was for.
  tableProp: string;
  schemaDocument: OpenApiDocument | undefined;
  foreignKeys: Array<ForeignKey> | undefined;
  primaryKeys: Array<PrimaryKeyEntry> | undefined;
  settled: boolean;

  /** The open table. It leads the `table` prop, which only changes once a navigation has. */
  table: string;
  hoverTable: string;
  /**
   * What the last document parsed to. These stay when a new token makes the reads start
   * again, so the tree does not blink out while they are pending.
   */
  definitions: OpenApiDefinitions;
  dbPkInfo: Array<PrimaryKeyEntry>;
  /** `${table}${column}` -> hidden. Replaces the `...Visibility: "hide"` keys. */
  hiddenColumns: Record<string, boolean>;

  snackBarVisibility: boolean;
  snackBarMessage: string;
  /** Counts messages, so that each one starts its own twelve seconds. */
  snackBarSerial: number;

  /**
   * What has happened that the parent does not know yet, and what it is being told in this
   * commit.
   *
   * Two steps, and the second is not a formality. `Screen` clears its copy of the schema in
   * an effect when the database changes. React runs a commit's remaining effects before it
   * starts the next render, so news told one commit after it happened always lands *after*
   * that. Told in the same commit it lands before, and `Screen` then wipes it: coming back
   * to a database whose schema is still in the query cache showed a table with no columns
   * and no rows. The class had the same delay without saying so, because it told the parent
   * from `setState` callbacks. `src/router.databases.test.tsx` pins it.
   *
   * A schema is news twice: its definitions, and then, once the parent has those, the table
   * that is open in it. That is the class's order, and telling both at once is visible.
   * `RightPane` empties its rows in an effect when the definitions change, and the grid
   * empties itself in another. Each is folded into the next commit from here, so there have
   * to be two. Without them the grid collapses in a task of its own, and a click already on
   * its way to the edit card lands on whatever has moved there. `DbSchema.parent.test.tsx`
   * pins it.
   */
  news: ReadonlyArray<News>;
  telling: ReadonlyArray<News>;
}

type SchemaAction =
  | { type: "databaseChanged"; dbIndex: number; table: string }
  | { type: "tablePropChanged"; table: string }
  | { type: "schemaRead"; schemaDocument: OpenApiDocument | undefined }
  | { type: "foreignKeysRead"; foreignKeys: Array<ForeignKey> | undefined }
  | { type: "primaryKeysRead"; primaryKeys: Array<PrimaryKeyEntry> | undefined }
  | { type: "settledChanged"; settled: boolean; message: Nullable<string> }
  | { type: "newsCommitted" }
  | { type: "definitionsTold" }
  | { type: "tableClicked"; table: string }
  | { type: "tableOpened"; table: string }
  | { type: "columnClicked"; table: string; column: string }
  | { type: "snackBarClosed" };

////////////////////////////////////////////////////////////////////////////////////////////////////
// Search
////////////////////////////////////////////////////////////////////////////////////////////////////

/** Splits a search box value into quoted-or-bare terms. */
function splitTerms(searchTerm: string): Array<string> {
  return (searchTerm.toLowerCase().match(/(?:[^\s"]+|"[^"]*")+/g) ?? [])
    .map((term) => term.replace(/"/g, "")) // remove all quotes from the search term
    .filter((term) => term !== "");
}

// Returns a list of tables matching the search term, from the raw and renamed names
function searchTables(
  searchTerm: string,
  schema: SearchableSchema
): Array<string> {
  const matches = new Set<string>();

  for (const splitTerm of splitTerms(searchTerm)) {
    for (const table of schema.tables) {
      // First search the raw table names as returned by API
      if (table.toLowerCase().indexOf(splitTerm) > -1) {
        matches.add(table);
        continue;
      }
      // Next search the config file renames
      const tableRename = lib.getTableConfig(schema.dbIndex, table, "rename");
      const displayName = tableRename ?? table;
      if (displayName.toLowerCase().indexOf(splitTerm) > -1) {
        matches.add(table);
      }
    }
  }
  return Array.from(matches);
}

// Returns [table, matching columns] pairs for tables with columns matching the term
function searchColumns(
  searchTerm: string,
  schema: SearchableSchema
): Array<[string, Array<string>]> {
  const matchesByTable = new Map<string, Set<string>>();

  for (const splitTerm of splitTerms(searchTerm)) {
    for (const table of schema.tables) {
      for (const column of schema.columnsByTable[table] ?? []) {
        // First search raw table column names
        let matched = column.toLowerCase().indexOf(splitTerm) > -1;
        if (!matched) {
          // Next search the column renames from config.json
          const columnRename = lib.getColumnConfig(
            schema.dbIndex,
            table,
            column,
            "rename"
          );
          const displayName = columnRename ?? column;
          matched = displayName.toLowerCase().indexOf(splitTerm) > -1;
        }
        if (matched) {
          const existing = matchesByTable.get(table) ?? new Set<string>();
          existing.add(column);
          matchesByTable.set(table, existing);
        }
      }
    }
  }

  return Array.from(matchesByTable, ([table, columns]) => [
    table,
    Array.from(columns),
  ]);
}

// Returns the foreign key for a table + column, if there is one
function hasForeignKey(
  foreignKeys: Nullable<Array<ForeignKey>>,
  table: string,
  column: string
): ForeignKey | undefined {
  return foreignKeys?.find(
    (fk) => fk.table_name === table && fk.column_name === column
  );
}

// Returns a printable list of the foreign keys referencing this table + column
function isForeignKey(
  foreignKeys: Nullable<Array<ForeignKey>>,
  table: string,
  column: string
): string {
  const referencing = (foreignKeys ?? []).filter(
    (fk) => fk.foreign_table === table && fk.foreign_column === column
  );
  return referencing
    .map((fk) => `${fk.table_name}.${fk.column_name}`)
    .join(", ");
}

/**
 * Adds the foreign keys of matched columns to the search results.
 *
 * Rewritten rather than ported. The original had two bugs that only the type checker
 * made obvious: one branch guarded on `_.find(columnArray, someString) === -1`, which
 * is Lodash's "matches property" shorthand over an array of strings and therefore
 * always `undefined` -- so the branch was dead -- and the branch next to it did
 * `results[t]["columns"] = results[t]["columns"].push(x)` on a value it had just
 * established was `undefined`, which throws. That path is reachable: search for a term
 * that matches a table by name *and* matches a column whose foreign key points at that
 * same table.
 */
function addForeignKeyResults(
  searchResults: SearchResults,
  foreignKeys: Array<ForeignKey>
): SearchResults {
  const updated: SearchResults = searchResults;

  for (const [table, result] of Object.entries(searchResults)) {
    for (const column of result.columns ?? []) {
      const fk = hasForeignKey(foreignKeys, table, column);
      if (fk === undefined) {
        continue;
      }

      const entry = updated[table] ?? {};
      entry.foreign_keys = {
        ...entry.foreign_keys,
        [column]: {
          foreign_table: fk.foreign_table,
          foreign_column: fk.foreign_column,
        },
      };
      updated[table] = entry;

      // Add the FK's own table + column as a normal search result too, so the user can
      // see where the reference points.
      // TODO: Indicate FK result clearly ... so user knows why fk.foreign_table shows
      // up even though there isn't any obvious match (potential)
      const target = updated[fk.foreign_table] ?? {};
      const targetColumns = target.columns ?? [];
      if (!targetColumns.includes(fk.foreign_column)) {
        targetColumns.push(fk.foreign_column);
      }
      target.columns = targetColumns;
      updated[fk.foreign_table] = target;
    }
  }

  return updated;
}

// Combines results of searchColumns() and searchTables() into a dict/JSON object
function searchTablesColumnsFK(
  rawTerm: string,
  schema: SearchableSchema
): SearchResults {
  const dict: SearchResults = {};

  // Separate search terms for the table and column searches
  /*
		annotations
		annotations domain
		domain annotations
		annotations[table] domain[table]
		annotations[table] domain[column]
		annotations[column] domain[column]
		annotations[table] id[column]
		annotations domain[table] description[column]
		annotations domain[tables] description[column]
		"domain annotations"[table]
		"domain annotations"[table] description[column]
		"domain annotations"[table] "go id"[column]

		These get split and separated based on the table or column value supplied in square brackets.
		Ultimately, the ones without a table/column specific tag are combined with table or column search terms and passed to the correct method...
		*/

  let tablesColumnsSearchTerm = "";
  let tablesSearchTerm = "";
  let columnsSearchTerm = "";

  // Splits on all spaces that are not contained within double quotes
  const rawSearchTerm = rawTerm.toLowerCase().match(/(?:[^\s"]+|"[^"]*")+/g);

  for (const term of rawSearchTerm ?? []) {
    if (term.indexOf("[table]") > -1 || term.indexOf("[tables]") > -1) {
      tablesSearchTerm += ` ${term
        .replace("[table]", "")
        .replace("[tables]", "")}`;
    } else if (
      term.indexOf("[column]") > -1 ||
      term.indexOf("[columns]") > -1
    ) {
      columnsSearchTerm += ` ${term
        .replace("[column]", "")
        .replace("[columns]", "")}`;
    } else {
      tablesColumnsSearchTerm += ` ${term}`;
    }
  }

  // Search tables
  if (tablesColumnsSearchTerm !== "" || tablesSearchTerm !== "") {
    for (const table of searchTables(
      tablesColumnsSearchTerm + tablesSearchTerm,
      schema
    )) {
      dict[table] = {};
    }
  }

  // Search columns
  if (tablesColumnsSearchTerm !== "" || columnsSearchTerm !== "") {
    for (const [table, columns] of searchColumns(
      tablesColumnsSearchTerm + columnsSearchTerm,
      schema
    )) {
      dict[table] = { ...dict[table], columns };
    }
  }

  // Search foreign keys IFF enabled in config explicitly
  if (
    lib.getDbConfig(schema.dbIndex, "foreignKeySearch") === true &&
    schema.dbFkSchema !== null
  ) {
    return addForeignKeyResults(dict, schema.dbFkSchema);
  }
  return dict;
}

////////////////////////////////////////////////////////////////////////////////////////////////////
// Reading the database
////////////////////////////////////////////////////////////////////////////////////////////////////

function allSettled(props: IDbSchemaViewProps): boolean {
  return (
    isSettled(props.schema) &&
    isSettled(props.foreignKeys) &&
    isSettled(props.primaryKeys)
  );
}

/** Turns a caught value into an `Outcome`, or rethrows what it does not recognise. */
function classify(error: unknown, endpoint: Endpoint): Outcome {
  // A cancelled request is a user action (unmount, database switch), not a fault.
  if (isCancellation(error)) {
    return null;
  }
  const failure = failureOf(error);
  if (failure === null) {
    throw error;
  }
  return { kind: failure.kind, message: describeFailure(failure, endpoint) };
}

/**
 * A valid document with no `definitions` is a real PostgREST response -- see
 * src/testUtils/fixtures/openapi-postgrest7-anonymous.json. It used to produce a blank
 * left pane and no message at all.
 */
function schemaOutcome(read: Read<OpenApiDocument>): Outcome {
  if (read.status === "failure") {
    return classify(read.error, "schema");
  }
  if (read.status !== "success") {
    return null;
  }
  return Object.keys(read.data.definitions).length === 0
    ? { kind: "empty", message: describeEmpty("schema") }
    : null;
}

/** Not worth a snackbar on its own -- no foreign keys simply means no chips. */
function foreignKeyOutcome(read: Read<Array<ForeignKey>>): Outcome {
  return read.status === "failure"
    ? classify(read.error, "foreign_keys")
    : null;
}

/**
 * Bug 2, in one function.
 *
 * The old code did `JSON.stringify(response.data[0]["primary_keys"]) !== "[]"`. On a
 * database whose `primary_keys()` returned `[]` -- which, before batch 1's SQL fix, was
 * *every* real deployment, because the function read the permission-filtered
 * `information_schema.table_constraints` -- `response.data[0]` is `undefined`, the
 * member access threw a `TypeError`, and the `.catch` announced "Primary keys function
 * does not exist in database".
 *
 * So a correct server, a correctly installed function, and a permissions problem were
 * reported as a missing installation. That message is the reason the real bug went
 * unnoticed from 2017 to 2025.
 */
function primaryKeyOutcome(read: Read<Array<PrimaryKeyEntry>>): Outcome {
  if (read.status === "failure") {
    return classify(read.error, "primary_keys");
  }
  if (read.status !== "success") {
    return null;
  }
  return read.data.length === 0
    ? { kind: "empty", message: describeEmpty("primary_keys") }
    : null;
}

/**
 * At most one sentence about the three reads, once they have all finished.
 *
 * One cause, one sentence -- so nothing is said until all three reads have finished, and
 * then only on the render where the last of them lands. Three requests failing for the
 * same reason used to race three different (and wrong) sentences into the same snackbar;
 * see report/batches/03-boundary.md.
 */
function reportOn(props: IDbSchemaViewProps): Nullable<string> {
  const reported = [
    schemaOutcome(props.schema),
    foreignKeyOutcome(props.foreignKeys),
    primaryKeyOutcome(props.primaryKeys),
  ].filter((outcome) => outcome !== null);

  if (reported.length === 0) {
    return null;
  }

  // One cause, one sentence: if the server could not be reached, the other two
  // requests failed for exactly the same reason and have nothing to add.
  const unreachable = reported.find(
    (outcome) => outcome.kind === "unreachable"
  );
  return unreachable === undefined
    ? Array.from(new Set(reported.map((outcome) => outcome.message))).join(" ")
    : unreachable.message;
}

/** The tables, columns and default-hidden columns of one OpenAPI document. */
function parseSchema(
  { definitions }: OpenApiDocument,
  dbIndex: number,
  hiddenBefore: Record<string, boolean>
): Pick<
  SchemaState,
  "definitions" | "tables" | "columnsByTable" | "hiddenColumns"
> {
  const tables: Array<string> = [];
  const columnsByTable: Record<string, Array<string>> = {};
  const hiddenColumns: Record<string, boolean> = { ...hiddenBefore };

  for (const [tableName, definition] of Object.entries(definitions)) {
    if (lib.getTableConfig(dbIndex, tableName, "visible") === false) {
      continue;
    }
    tables.push(tableName);

    const columns: Array<string> = [];
    for (const columnName of Object.keys(definition.properties)) {
      if (
        lib.getColumnConfig(dbIndex, tableName, columnName, "visible") === false
      ) {
        continue;
      }
      columns.push(columnName);

      if (lib.isColumnInDefaultView(dbIndex, tableName, columnName) === false) {
        hiddenColumns[tableName + columnName] = true;
      }
    }
    columnsByTable[tableName] = columns;
  }

  return { definitions, tables, columnsByTable, hiddenColumns };
}

/** The first table of a database, unless that is the audit log. */
function tableToOpen([first = "", second = ""]: Array<string>): string {
  return first === "change_log" ? second : first;
}

function visibleColumnsOf(state: SchemaState): Array<string> {
  return (state.columnsByTable[state.table] ?? []).filter(
    (column) => state.hiddenColumns[state.table + column] !== true
  );
}

function initialSchemaState(props: IDbSchemaViewProps): SchemaState {
  return {
    dbIndex: props.dbIndex,
    tableProp: props.table,
    schemaDocument: undefined,
    foreignKeys: undefined,
    primaryKeys: undefined,
    settled: false,
    table: props.table,
    hoverTable: "",
    definitions: {},
    dbFkSchema: null,
    dbPkInfo: [],
    tables: [],
    columnsByTable: {},
    hiddenColumns: {},
    snackBarVisibility: false,
    snackBarMessage: "Unknown error occured",
    snackBarSerial: 0,
    news: [],
    telling: [],
  };
}

function schemaReducer(state: SchemaState, action: SchemaAction): SchemaState {
  switch (action.type) {
    // This and the next five are what `componentDidUpdate` did about a change of props.
    // This one is dispatched first, so a schema that arrives in the same render is parsed
    // under the new index.
    case "databaseChanged":
      return {
        ...state,
        dbIndex: action.dbIndex,
        // A database change is not also a table change, even when both props moved. A
        // table the address names in the same step is dropped, as it always has been.
        tableProp: action.table,
        table: "",
        schemaDocument: undefined,
        foreignKeys: undefined,
        primaryKeys: undefined,
        dbFkSchema: null,
        tables: [],
        columnsByTable: {},
        news: [...state.news, "database"],
      };

    /**
     * Somebody else selected a table: a history entry, a shared link, Back.
     *
     * This has to compare the *prop* with the previous prop, which is what `tableProp` is
     * for. Two loops came from comparing it with `state.table` instead. Batch 4's never
     * ended: between a click and the parent's answer there is a render with the new state
     * and the old prop, and reacting to that pair undid the click, which was announced,
     * and so on, without React's update-depth guard noticing. Batch 9 widened the same gap
     * by making the answer a navigation, and the application bounced between `/` and
     * `/db/0`. `DbSchema.test.tsx` and `router.test.tsx` pin the two.
     */
    case "tablePropChanged":
      return state.table === action.table
        ? { ...state, tableProp: action.table }
        : {
            ...state,
            tableProp: action.table,
            table: action.table,
            news: [...state.news, "selection"],
          };

    case "schemaRead": {
      const { schemaDocument } = action;
      if (schemaDocument === undefined) {
        return { ...state, schemaDocument };
      }
      const parsed = parseSchema(
        schemaDocument,
        state.dbIndex,
        state.hiddenColumns
      );
      return {
        ...state,
        ...parsed,
        schemaDocument,
        // A table that is already open -- the address named one, or the reads were
        // repeated for a new token -- is announced again rather than replaced.
        table: state.table === "" ? tableToOpen(parsed.tables) : state.table,
        news: [...state.news, "definitions"],
      };
    }

    case "foreignKeysRead":
      return {
        ...state,
        foreignKeys: action.foreignKeys,
        dbFkSchema: action.foreignKeys ?? state.dbFkSchema,
      };

    case "primaryKeysRead":
      return action.primaryKeys === undefined || action.primaryKeys.length === 0
        ? { ...state, primaryKeys: action.primaryKeys }
        : {
            ...state,
            primaryKeys: action.primaryKeys,
            dbPkInfo: action.primaryKeys,
            news: [...state.news, "primaryKeys"],
          };

    case "settledChanged":
      return action.message === null
        ? { ...state, settled: action.settled }
        : {
            ...state,
            settled: action.settled,
            snackBarVisibility: true,
            snackBarMessage: action.message,
            snackBarSerial: state.snackBarSerial + 1,
          };

    case "newsCommitted":
      return state.news.length === 0
        ? state
        : { ...state, news: [], telling: state.news };

    case "definitionsTold":
      return { ...state, news: [...state.news, "firstSelection"] };

    case "tableClicked":
      return {
        ...state,
        table: state.table === action.table ? "" : action.table,
        news: [...state.news, "selection"],
      };

    case "tableOpened":
      return {
        ...state,
        hoverTable: state.hoverTable === action.table ? "" : action.table,
      };

    case "columnClicked": {
      const key = action.table + action.column;
      return {
        ...state,
        hiddenColumns: {
          ...state.hiddenColumns,
          [key]: state.hiddenColumns[key] !== true,
        },
        news: [...state.news, "visibleColumns"],
      };
    }

    case "snackBarClosed":
      return { ...state, snackBarVisibility: false };
  }
}

const NO_SEARCH_RESULTS: SearchResults = {};

/**
 * The schema tree.
 *
 * A class until batch 16. Its state is one reducer now, and three things about how it is
 * driven matter:
 *
 * - **Props are reconciled while rendering**, by the guarded dispatches at the top. An
 *   effect would commit one frame of the old database's tables under the new one's index.
 *   Each guard compares a prop with the copy of it that was last acted on, so a render the
 *   parent did not cause changes nothing.
 * - **The parent is told from one place**, `tellParent`, one commit after the change. See
 *   `SchemaState.news`.
 * - **The parent's callbacks are read through an effect event**, never listed as a
 *   dependency. `changeTable` is `selectTable`, which is a new function after every
 *   navigation, so an effect that listed it would announce the selection again each time.
 *
 * The functions that build elements are declared before they are called. The React Compiler
 * does not keep the hoisting of a `function` declared inside a component, and calling one
 * early throws at run time while `tsc` and ESLint say nothing.
 */
function DbSchemaView(props: IDbSchemaViewProps): React.ReactElement {
  const [state, dispatch] = useReducer(
    schemaReducer,
    props,
    initialSchemaState
  );

  if (props.dbIndex !== state.dbIndex) {
    dispatch({
      type: "databaseChanged",
      dbIndex: props.dbIndex,
      table: props.table,
    });
  } else if (props.table !== state.tableProp) {
    dispatch({ type: "tablePropChanged", table: props.table });
  }

  const schemaDocument = dataOf(props.schema);
  if (schemaDocument !== state.schemaDocument) {
    dispatch({ type: "schemaRead", schemaDocument });
  }
  const foreignKeys = dataOf(props.foreignKeys);
  if (foreignKeys !== state.foreignKeys) {
    dispatch({ type: "foreignKeysRead", foreignKeys });
  }
  const primaryKeys = dataOf(props.primaryKeys);
  if (primaryKeys !== state.primaryKeys) {
    dispatch({ type: "primaryKeysRead", primaryKeys });
  }
  const settled = allSettled(props);
  if (settled !== state.settled) {
    dispatch({
      type: "settledChanged",
      settled,
      message: settled ? reportOn(props) : null,
    });
  }

  const tellParent = useEffectEvent((telling: ReadonlyArray<News>): void => {
    const tellSelection = (): void => {
      props.changeTable(state.table);
      props.changeColumns(state.columnsByTable[state.table] ?? []);
      props.changeVisibleColumns(visibleColumnsOf(state));
    };
    for (const news of telling) {
      switch (news) {
        case "database":
          props.changeTable("");
          props.changeColumns([]);
          props.changeVisibleColumns([]);
          props.changeSearchTerm("");
          break;
        case "definitions":
          props.changeDbSchemaDefinitions(state.definitions);
          dispatch({ type: "definitionsTold" });
          break;
        case "firstSelection":
          if (state.tables.length === 0) {
            props.changeTable("");
          } else {
            tellSelection();
          }
          break;
        case "primaryKeys":
          props.changeDbPkInfo(state.dbPkInfo);
          break;
        case "selection":
          tellSelection();
          break;
        case "visibleColumns":
          props.changeVisibleColumns(visibleColumnsOf(state));
          break;
      }
    }
  });

  // Layout effects, so that every step finishes before the browser paints: nobody sees a
  // selected table beside the previous table's columns.
  useLayoutEffect(() => {
    tellParent(state.telling);
  }, [state.telling]);
  useLayoutEffect(() => {
    if (state.news.length > 0) {
      dispatch({ type: "newsCommitted" });
    }
  }, [state.news]);

  // Errors stay up longer than the old fixed five seconds.
  useEffect(() => {
    if (state.snackBarSerial === 0) {
      return;
    }
    const timer = setTimeout(() => {
      dispatch({ type: "snackBarClosed" });
    }, 12000);
    return () => {
      clearTimeout(timer);
    };
  }, [state.snackBarSerial]);

  const closeSnackbar = (): void => {
    dispatch({ type: "snackBarClosed" });
  };

  /** Derived, so the results follow the schema as well as the term. */
  const searchResults =
    props.searchTerm === ""
      ? NO_SEARCH_RESULTS
      : searchTablesColumnsFK(props.searchTerm, state);

  function createColumnElement(
    columnName: string,
    table: string
  ): React.ReactNode {
    const columnRename = lib.getColumnConfig(
      props.dbIndex,
      table,
      columnName,
      "rename"
    );
    const displayName = columnRename ?? columnName;
    const visible = state.hiddenColumns[table + columnName] !== true;

    // Specifically hide columns if they do not belong to current search results
    if (props.searchTerm !== "" && searchResults[table] === undefined) {
      return null;
    }

    const referencedResults = isForeignKey(state.dbFkSchema, table, columnName);
    let referencedResultsText = `Ref. by ${referencedResults}`;
    const fkResults = hasForeignKey(state.dbFkSchema, table, columnName);
    let fkText =
      fkResults === undefined
        ? ""
        : `FK to ${fkResults.foreign_table}.${fkResults.foreign_column}`;

    if (fkText.length > 15) {
      fkText = `${fkText.substring(0, 15)}...`;
    }
    if (referencedResultsText.length > 15) {
      referencedResultsText = `${referencedResultsText.substring(0, 15)}...`;
    }

    return (
      <ListItem disablePadding key={columnName + table + String(props.dbIndex)}>
        <ListItemButton
          // Namespaced, and qualified by its table: see the note on the table button above.
          id={`schema-column-${table}-${columnName}`}
          title={displayName}
          style={styleSheet.column}
          onClick={() => {
            dispatch({ type: "columnClicked", column: columnName, table });
          }}
        >
          <ListItemIcon>
            {visible ? (
              <VisibilityIcon style={styleSheet.primaryColoured} />
            ) : (
              <VisibilityOffIcon />
            )}
          </ListItemIcon>
          <ListItemText secondary={displayName} />
          {fkResults === undefined ? null : (
            <Chip
              style={{ maxWidth: 175 }}
              label={fkText}
              title={`Foreign Key to ${fkResults.foreign_table}.${fkResults.foreign_column}`}
            />
          )}
          {referencedResults === "" ? null : (
            <Chip
              style={{ maxWidth: 175 }}
              label={referencedResultsText}
              title={`Referenced by ${referencedResults}`}
            />
          )}
        </ListItemButton>
      </ListItem>
    );
  }

  function createTableElement(tableName: string): Array<React.ReactNode> {
    const truncTextStyle = {
      textOverflow: "clip",
      overflow: "hidden",
      width: "29%",
      height: 20,
    };

    const tableRename = lib.getTableConfig(props.dbIndex, tableName, "rename");
    const displayName = tableRename ?? tableName;

    const tableColumnElements: Array<React.ReactNode> = [];

    // Update visibility of tables according to the search results, if a search term is entered
    let classNames: Maybe<React.CSSProperties> = styleSheet.hide;
    if (props.searchTerm === "" || searchResults[tableName] !== undefined) {
      classNames = undefined;
    }

    // First push the table itself
    tableColumnElements.push(
      /*
        Every direct child of a `<List>` in this file is a real `<li>` as of batch 11: this
        `ListItem` wrapper, the `Collapse` below (`component="li"`), and the `ListSubheader`
        at the bottom of `render`.

        `List` renders a `<ul>` and `ListItemButton` renders a `<div role="button">`, so the
        schema tree used to be a `<ul>` full of `<div>`s -- axe's `list` rule at serious
        impact, the same content-model mistake batch 10 fixed in `EditCard`. Making the
        button itself the `<li>` was the first attempt and it is worse: an
        `<li role="button">` is not a list item any more, so `list` still fails and
        `aria-allowed-role` joins it. A real `<li>` around a real button is the fix, and
        `disablePadding` means nothing moves. The nested column list stays a `<ul>` inside
        its `<li>`, which is how a tree of lists is spelled.
      */
      <ListItem disablePadding key={String(props.dbIndex) + tableName}>
        <ListItemButton
          /**
           * Namespaced, and that is a bug fix rather than tidying.
           *
           * This was `id={tableName}` and the column button below was `id={columnName}`,
           * which puts every table name and every column name of every table into the
           * document's id space -- **36 duplicate ids on pagila**, because a column name
           * like `last_update` or `film_id` occurs in a dozen tables.
           *
           * One of those collisions was load-bearing. `LoginDialog` gives its email field
           * `id="email"`, and pagila has `customer.email` and `staff.email`; the tree
           * renders first, so `<label for="email">` resolved to a schema-tree item instead
           * of the input. HTML only associates a `for` with a *labelable* element, and a
           * list item is not one, so the association was dropped entirely: **the login
           * form's Email Address and Password fields had no accessible name**, and clicking
           * the label focused a row in the left pane. Found while writing
           * `e2e/login.spec.ts`, which could not find the field by its label.
           */
          id={`schema-table-${tableName}`}
          style={
            classNames ??
            (state.table === tableName
              ? styleSheet.primaryBackgroundFill
              : undefined)
          }
          title={displayName}
          onClick={() => {
            dispatch({ type: "tableClicked", table: tableName });
          }}
        >
          <ListItemIcon>
            {state.table === tableName ? (
              <FolderIconOpen style={styleSheet.primaryColoured} />
            ) : (
              <FolderIcon />
            )}
          </ListItemIcon>
          <ListItemText primary={displayName} style={truncTextStyle} />
          <ListItemIcon
            onClick={(event) => {
              event.stopPropagation();
              dispatch({ type: "tableOpened", table: tableName });
            }}
            title="Show columns without loading in Query Builder."
          >
            {state.hoverTable === tableName ? (
              state.table === tableName ? (
                <div />
              ) : (
                <ClearIcon style={styleSheet.primaryColoured} />
              )
            ) : state.table === tableName ? (
              <div />
            ) : (
              <KeyboardArrowDownIcon />
            )}
          </ListItemIcon>
        </ListItemButton>
      </ListItem>
    );

    // Now push each column as hidden until state.table equals table tableName...
    if (tableName !== "phylogenetic_tree") {
      const currentTableColumns = (state.columnsByTable[tableName] ?? []).map(
        (columnName) => createColumnElement(columnName, tableName)
      );
      tableColumnElements.push(
        <Collapse
          component="li"
          in={state.table === tableName || state.hoverTable === tableName}
          timeout="auto"
          key={`${String(props.dbIndex)}${tableName}collspsibleCols`}
        >
          <List key={`${String(props.dbIndex)}${tableName}cols`}>
            {currentTableColumns}
          </List>
        </Collapse>
      );
    } else {
      tableColumnElements.push(
        <ListItem
          disablePadding
          key={`hiddenColsOf${tableName}${String(props.dbIndex)}`}
        >
          <ListItemButton
            title="Administrator has hidden the columns ... can work with them in query builder"
            style={
              state.table !== tableName && state.hoverTable !== tableName
                ? { ...styleSheet.column, ...styleSheet.hide }
                : styleSheet.column
            }
          >
            <ListItemIcon>
              <VisibilityOffIcon />
            </ListItemIcon>
            <ListItemText secondary={"*Too many Columns...*"} />
          </ListItemButton>
        </ListItem>
      );
    }

    return tableColumnElements;
  }

  let searchTermTrucated = props.searchTerm;
  if (searchTermTrucated.length > 34) {
    searchTermTrucated = `${searchTermTrucated.substring(0, 34)} ...`;
  }
  return (
    <>
      {props.searchTerm !== "" ? (
        <Chip
          label={`Searching: ${searchTermTrucated}`}
          style={styleSheet.chipClasses}
          onDelete={() => {
            props.changeSearchTerm("");
          }}
        />
      ) : null}
      <Snackbar
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
        open={state.snackBarVisibility}
        onClose={closeSnackbar}
        message={<span id="message-id">{state.snackBarMessage}</span>}
        action={[
          <IconButton
            key="close"
            aria-label="Close"
            color="secondary"
            style={styleSheet.close}
            onClick={closeSnackbar}
            size="large"
          >
            {" "}
            <CloseIcon />{" "}
          </IconButton>,
        ]}
        slotProps={{
          content: { "aria-describedby": "message-id" },
        }}
      />
      {state.tables.length > 0 && (
        <List
          subheader={
            <ListSubheader
              component="li"
              style={styleSheet.subheaderBackground}
            >
              <h2 style={styleSheet.subheaderHeading}>Tables and Columns</h2>
            </ListSubheader>
          }
        >
          {state.tables.map((table) => createTableElement(table))}
        </List>
      )}
    </>
  );
}

const styleSheet: Record<string, React.CSSProperties> = {
  column: {
    marginLeft: 20,
  },
  hide: {
    display: "none",
  },
  close: {
    width: 5 * 4,
    height: 5 * 4,
  },
  primaryColoured: {
    fill: indigo[400],
  },
  primaryBackgroundFill: {
    background: indigo[100],
    marginLeft: "1%",
    borderRadius: 5,
  },
  chipClasses: {
    margin: 5,
    marginTop: 10,
    marginBottom: 0,
  },
  subheaderBackground: {
    background: "white",
  },
  /**
   * The schema tree's heading, which is an `<h2>` since batch 11 so that the document has
   * an outline rather than a flat run of `<h6>`s. `ListSubheader` already supplies the
   * typography, so the heading element itself must contribute no margin, weight or size
   * of its own -- `all: "unset"` would also drop the inherited font, so the four
   * properties a browser's `h2` stylesheet sets are reset by name.
   */
  subheaderHeading: {
    margin: 0,
    font: "inherit",
    color: "inherit",
    letterSpacing: "inherit",
  },
};

/**
 * The component the application mounts: three `useQuery` calls and the view above.
 *
 * This is the shape batch 3 aimed at when it mounted `QueryClientProvider` in `App.tsx`
 * with nothing consuming it.
 *
 * The two `lib.getDbConfig` reads are the config switches that decide whether an
 * endpoint is asked for at all. They used to be `if` statements at the top of
 * `loadForeignKeys` and `loadPrimaryKeys`; as `enabled` flags they also mean the query
 * never enters the cache, and `Read<T>` reports `skipped` rather than a permanent
 * `pending`.
 */
export default function DbSchema(props: IDbSchemaProps): React.ReactElement {
  const url = lib.getDbConfig(props.dbIndex, "url");

  const schema = useOpenApiDocument(url, props.token);
  const foreignKeys = useForeignKeys(
    url,
    props.token,
    lib.getDbConfig(props.dbIndex, "foreignKeySearch") === true
  );
  const primaryKeys = usePrimaryKeys(
    url,
    props.token,
    // Primary keys are only asked for once there is a token: the function is owned by
    // the authenticated role, and asking anonymously produced the 404 that batch 3's
    // message taxonomy had to tell apart from a genuinely missing function.
    lib.getDbConfig(props.dbIndex, "primaryKeyFunction") === true &&
      props.token !== null
  );

  return (
    <DbSchemaView
      {...props}
      schema={schema}
      foreignKeys={foreignKeys}
      primaryKeys={primaryKeys}
    />
  );
}
