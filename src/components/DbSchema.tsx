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
import React, { Component } from "react";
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
 * What the class below renders from, once the three hooks in `DbSchema` (bottom of this
 * file) have run. Splitting the component in two is what lets a 950-line React 16 class
 * consume `useQuery` without being rewritten as a function component: the hooks live in
 * a small wrapper, and the class receives their results as ordinary props.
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

interface IDbSchemaState {
  table: string;
  hoverTable: string;
  dbSchema: Nullable<OpenApiDocument>;
  dbFkSchema: Nullable<Array<ForeignKey>>;
  dbPkInfo: Nullable<Array<PrimaryKeyEntry>>;
  primaryKeysAvailable: boolean;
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
  /** `${table}${column}` -> hidden. Replaces the `...Visibility: "hide"` keys. */
  hiddenColumns: Record<string, boolean>;
  searchResults: SearchResults;
  snackBarVisibility: boolean;
  snackBarMessage: string;
}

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

class DbSchemaView extends Component<IDbSchemaViewProps, IDbSchemaState> {
  // The `mounted` flag that used to live here -- set in componentDidMount, cleared in
  // componentWillUnmount, checked before every setState so a late response could not
  // write to an unmounted component -- is gone. `useQuery` owns that now; see
  // src/api/hooks.ts.
  timer: Nullable<ReturnType<typeof setTimeout>> = null;

  constructor(props: IDbSchemaViewProps) {
    super(props);
    this.state = {
      table: props.table,
      hoverTable: "",
      dbSchema: null,
      dbFkSchema: null,
      dbPkInfo: null,
      primaryKeysAvailable: false,
      tables: [],
      columnsByTable: {},
      hiddenColumns: {},
      searchResults: {},
      snackBarVisibility: false,
      snackBarMessage: "Unknown error occured",
    };
  }

  componentDidMount(): void {
    // A cached answer can already be present on the very first render -- RightPane asks
    // for the same OpenAPI document, and TanStack Query hands the second caller the
    // first one's result -- so the reads have to be consumed here as well as in
    // componentDidUpdate, or a warm cache would paint nothing.
    this.consumeReads(null);
  }

  componentWillUnmount(): void {
    // `cancelDatabaseQueries(url)` used to live here (and `axios.cancelAll()` before
    // that, which only worked because RightPane.js installed axios-cancel onto the
    // global axios instance at module scope). Neither is needed now: TanStack Query
    // aborts a fetching query's signal when its last observer unmounts.
    if (this.timer !== null) {
      clearTimeout(this.timer);
    }
  }

  /**
   * Was `componentWillReceiveProps`, and it is shorter by two branches.
   *
   * The database-changed branch no longer re-issues the three requests, and the
   * token-changed branch is gone outright: both the base URL and the JWT are part of
   * the TanStack cache key, so changing either produces a new query and the wrapper at
   * the bottom of this file hands down the new result. What is left here is the local
   * state that has to be cleared when the user switches database, plus the two branches
   * that were never about fetching at all.
   *
   * The work is side-effecting -- it calls three of the parent's callbacks -- so
   * `componentDidUpdate` is the right lifecycle, not `getDerivedStateFromProps`.
   * `prevProps` is the old `this.props` and `this.props` is the old `newProps`.
   */
  componentDidUpdate(prevProps: IDbSchemaViewProps): void {
    this.consumeReads(prevProps);

    /**
     * The guard the other conversions in this batch carry, and the one place where
     * leaving it out did visible damage rather than wasted work.
     *
     * `componentWillReceiveProps` fired only when the parent re-rendered.
     * `componentDidUpdate` also fires after this component's own `setState` -- and
     * `handleTableClick` sets `state.table` and *then*, from the `setState` callback,
     * tells the parent via `changeTable`. Between those two there is one render with the
     * new state and the old props, and the branch below reads exactly that pair. The
     * first version of this conversion oscillated forever on it:
     *
     *     click(actor) state.table=""      props.table=""
     *     click("")    state.table="actor" props.table=""      <- this render
     *     click(actor) state.table=""      props.table="actor"
     *     click("")    state.table="actor" props.table=""      ...
     *
     * React never caught it, because each turn of the loop went through a `setState`
     * callback rather than a render, so the "Maximum update depth exceeded" guard never
     * tripped -- it simply pegged a CPU. `src/App.test.tsx` hung, which is how it was
     * found. React reuses the same props object for a self-inflicted re-render, so
     * identity is the exact test for "did the parent send this?".
     */
    if (prevProps === this.props) {
      return;
    }

    // If the database was changed, re do the whole view and update parent components too
    if (prevProps.dbIndex !== this.props.dbIndex) {
      this.setState(
        {
          table: "",
          dbSchema: null,
          dbFkSchema: null,
          dbPkInfo: null,
          primaryKeysAvailable: false,
          tables: [],
          columnsByTable: {},
        },
        () => {
          this.props.changeTable("");
          this.props.changeColumns([]);
          this.updateVisibleColumns();
          this.handleSearchClose();
        }
      );
      /*
       * `prevProps.table !== this.props.table` is batch 9's addition, and without it
       * the application oscillates on load.
       *
       * The branch has always meant "somebody else selected a table" -- a history item,
       * a shared link -- and it used to test for that with `state.table !==
       * props.table`, which was close enough while `changeTable` was a `setState` in
       * the parent: `handleTableClick` called `changeTable` and `changeColumns` from the
       * same callback, so both landed in one React batch and the next props object this
       * component saw already carried the new table.
       *
       * `changeTable` navigates now, and a navigation resolves in a microtask while
       * `changeColumns` is still a synchronous `setState`. So there is a render in
       * between with the *new* columns and the *old* table -- a genuinely new props
       * object, so the `prevProps === this.props` guard above does not catch it -- in
       * which `state.table` is "film" and `props.table` is still "". The old condition
       * read that as "somebody selected no table", called `handleTableClick("")`, and
       * navigated to `/db/0`; the schema tree then selected the first table again, and
       * so on. Landing on `/` left the address at `/db/0` with nothing selected.
       *
       * Comparing the two *props* asks the question the branch actually means. It can
       * only fire less often, and only in the case that was wrong.
       */
    } else if (
      prevProps.table !== this.props.table &&
      this.state.table !== this.props.table
    ) {
      this.setState({ table: this.props.table });
      this.handleTableClick(this.props.table);
    } else if (prevProps.searchTerm !== this.props.searchTerm) {
      this.setState({
        searchResults: this.searchTablesColumnsFK(this.props.searchTerm),
      });
    }
  }

  // Returns the foreign key for a table + column, if there is one
  hasForeignKey(table: string, column: string): ForeignKey | undefined {
    return this.state.dbFkSchema?.find(
      (fk) => fk.table_name === table && fk.column_name === column
    );
  }

  // Returns a printable list of the foreign keys referencing this table + column
  isForeignKey(table: string, column: string): string {
    const referencing = (this.state.dbFkSchema ?? []).filter(
      (fk) => fk.foreign_table === table && fk.foreign_column === column
    );
    return referencing
      .map((fk) => `${fk.table_name}.${fk.column_name}`)
      .join(", ");
  }

  ////////////////////////////////////////////////////////////////////////////////////////////////////
  // Search Methods
  ////////////////////////////////////////////////////////////////////////////////////////////////////

  // Combines results of this.searchColumns() and this.searchTables() into a dict/JSON object
  searchTablesColumnsFK(rawTerm: string): SearchResults {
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
      for (const table of this.searchTables(
        tablesColumnsSearchTerm + tablesSearchTerm
      )) {
        dict[table] = {};
      }
    }

    // Search columns
    if (tablesColumnsSearchTerm !== "" || columnsSearchTerm !== "") {
      for (const [table, columns] of this.searchColumns(
        tablesColumnsSearchTerm + columnsSearchTerm
      )) {
        dict[table] = { ...dict[table], columns };
      }
    }

    // Search foreign keys IFF enabled in config explicitly
    if (
      lib.getDbConfig(this.props.dbIndex, "foreignKeySearch") === true &&
      this.state.dbFkSchema !== null
    ) {
      return this.addForeignKeyResults(dict);
    }
    return dict;
  }

  /** Splits a search box value into quoted-or-bare terms. */
  private static splitTerms(searchTerm: string): Array<string> {
    return (searchTerm.toLowerCase().match(/(?:[^\s"]+|"[^"]*")+/g) ?? [])
      .map((term) => term.replace(/"/g, "")) // remove all quotes from the search term
      .filter((term) => term !== "");
  }

  // Returns a list of tables matching the search term, from the raw and renamed names
  searchTables(searchTerm: string): Array<string> {
    const matches = new Set<string>();

    for (const splitTerm of DbSchemaView.splitTerms(searchTerm)) {
      for (const table of this.state.tables) {
        // First search the raw table names as returned by API
        if (table.toLowerCase().indexOf(splitTerm) > -1) {
          matches.add(table);
          continue;
        }
        // Next search the config file renames
        const tableRename = lib.getTableConfig(
          this.props.dbIndex,
          table,
          "rename"
        );
        const displayName = tableRename ?? table;
        if (displayName.toLowerCase().indexOf(splitTerm) > -1) {
          matches.add(table);
        }
      }
    }
    return Array.from(matches);
  }

  // Returns [table, matching columns] pairs for tables with columns matching the term
  searchColumns(searchTerm: string): Array<[string, Array<string>]> {
    const matchesByTable = new Map<string, Set<string>>();

    for (const splitTerm of DbSchemaView.splitTerms(searchTerm)) {
      for (const table of this.state.tables) {
        for (const column of this.state.columnsByTable[table] ?? []) {
          // First search raw table column names
          let matched = column.toLowerCase().indexOf(splitTerm) > -1;
          if (!matched) {
            // Next search the column renames from config.json
            const columnRename = lib.getColumnConfig(
              this.props.dbIndex,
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
  addForeignKeyResults(searchResults: SearchResults): SearchResults {
    const updated: SearchResults = searchResults;

    for (const [table, result] of Object.entries(searchResults)) {
      for (const column of result.columns ?? []) {
        const fk = this.hasForeignKey(table, column);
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

  ////////////////////////////////////////////////////////////////////////////////////////////////////
  // Reading the database
  ////////////////////////////////////////////////////////////////////////////////////////////////////

  /**
   * Copies whatever has arrived since the last render into state, and reports once.
   *
   * This replaces `getDbSchema` and the three `loadX` methods it awaited. The requests
   * themselves are gone from this class entirely -- `DbSchema` at the bottom of the file
   * issues them with `useQuery` -- so what is left is the part that was never about HTTP:
   * deciding what changed, and what to say about it.
   *
   * `prev` is `null` on mount, where there is no previous props object but there may
   * already be a cached answer.
   */
  private consumeReads(prev: Nullable<IDbSchemaViewProps>): void {
    const { schema, foreignKeys, primaryKeys } = this.props;

    if (schema.status === "success" && dataOf(prev?.schema) !== schema.data) {
      const document = schema.data;
      this.setState({ dbSchema: document }, () => {
        this.parseDbSchema(document);
      });
    }

    if (
      foreignKeys.status === "success" &&
      dataOf(prev?.foreignKeys) !== foreignKeys.data
    ) {
      this.setState({ dbFkSchema: foreignKeys.data });
    }

    if (
      primaryKeys.status === "success" &&
      dataOf(prev?.primaryKeys) !== primaryKeys.data
    ) {
      const entries = primaryKeys.data;
      const available = entries.length > 0;
      this.setState(
        { dbPkInfo: entries, primaryKeysAvailable: available },
        () => {
          if (available) {
            this.props.changeDbPkInfo(entries);
          }
        }
      );
    }

    // One cause, one sentence -- so nothing is said until all three reads have
    // finished, and then only on the render where the last of them lands. Three
    // requests failing for the same reason used to race three different (and wrong)
    // sentences into the same snackbar; see report/batches/03-boundary.md.
    const settledNow = DbSchemaView.allSettled(this.props);
    const settledBefore = prev !== null && DbSchemaView.allSettled(prev);
    if (settledNow && !settledBefore) {
      this.report();
    }
  }

  private static allSettled(props: IDbSchemaViewProps): boolean {
    return (
      isSettled(props.schema) &&
      isSettled(props.foreignKeys) &&
      isSettled(props.primaryKeys)
    );
  }

  /** Turns a caught value into an `Outcome`, or rethrows what it does not recognise. */
  private static classify(error: unknown, endpoint: Endpoint): Outcome {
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
  private schemaOutcome(): Outcome {
    const read = this.props.schema;
    if (read.status === "failure") {
      return DbSchemaView.classify(read.error, "schema");
    }
    if (read.status !== "success") {
      return null;
    }
    return Object.keys(read.data.definitions).length === 0
      ? { kind: "empty", message: describeEmpty("schema") }
      : null;
  }

  /** Not worth a snackbar on its own -- no foreign keys simply means no chips. */
  private foreignKeyOutcome(): Outcome {
    const read = this.props.foreignKeys;
    return read.status === "failure"
      ? DbSchemaView.classify(read.error, "foreign_keys")
      : null;
  }

  /**
   * Bug 2, in one method.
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
  private primaryKeyOutcome(): Outcome {
    const read = this.props.primaryKeys;
    if (read.status === "failure") {
      return DbSchemaView.classify(read.error, "primary_keys");
    }
    if (read.status !== "success") {
      return null;
    }
    return read.data.length === 0
      ? { kind: "empty", message: describeEmpty("primary_keys") }
      : null;
  }

  /** Says at most one thing about the three reads, once they have all finished. */
  private report(): void {
    const reported = [
      this.schemaOutcome(),
      this.foreignKeyOutcome(),
      this.primaryKeyOutcome(),
    ].filter((outcome) => outcome !== null);

    if (reported.length === 0) {
      return;
    }

    // One cause, one sentence: if the server could not be reached, the other two
    // requests failed for exactly the same reason and have nothing to add.
    const unreachable = reported.find(
      (outcome) => outcome.kind === "unreachable"
    );
    this.showMessage(
      unreachable === undefined
        ? Array.from(new Set(reported.map((outcome) => outcome.message))).join(
            " "
          )
        : unreachable.message
    );
  }

  ////////////////////////////////////////////////////////////////////////////////////////////////////
  // Parsing Methods
  ////////////////////////////////////////////////////////////////////////////////////////////////////

  // From the validated document, extract the names of db TABLES and COLUMNS, update state
  parseDbSchema(data: OpenApiDocument): void {
    // update the db schema in the right panel
    this.props.changeDbSchemaDefinitions(data.definitions);

    const dbTables: Array<string> = [];
    const columnsByTable: Record<string, Array<string>> = {};
    const hiddenColumns: Record<string, boolean> = {
      ...this.state.hiddenColumns,
    };

    for (const [tableName, definition] of Object.entries(data.definitions)) {
      if (
        lib.getTableConfig(this.props.dbIndex, tableName, "visible") === false
      ) {
        continue;
      }
      dbTables.push(tableName);

      const columns: Array<string> = [];
      for (const columnName of Object.keys(definition.properties)) {
        if (
          lib.getColumnConfig(
            this.props.dbIndex,
            tableName,
            columnName,
            "visible"
          ) === false
        ) {
          continue;
        }
        columns.push(columnName);

        // Each COLUMN's visibility stored in state
        if (
          lib.isColumnInDefaultView(
            this.props.dbIndex,
            tableName,
            columnName
          ) === false
        ) {
          hiddenColumns[tableName + columnName] = true;
        }
      }
      columnsByTable[tableName] = columns;
    }

    this.setState({ tables: dbTables, columnsByTable, hiddenColumns }, () => {
      // Load first table if no table is selected AND if there is no info available
      // about a pre-selected table
      const [firstTable, secondTable] = dbTables;
      if (firstTable === undefined) {
        this.props.changeTable("");
      } else if (this.state.table === "") {
        this.handleTableClick(
          firstTable === "change_log" ? (secondTable ?? "") : firstTable
        );
      } else {
        this.handleTableClick(this.state.table, true);
      }
    });
  }

  ////////////////////////////////////////////////////////////////////////////////////////////////////
  // Handle click methods
  ////////////////////////////////////////////////////////////////////////////////////////////////////

  // Show/hide table based on last visibility
  handleTableOpenClick(clickedTable: string, skipCheck = false): void {
    // skipCheck prevents table schema collapse when leftPane toggles
    this.setState({
      hoverTable:
        this.state.hoverTable !== clickedTable || skipCheck ? clickedTable : "",
    });
  }

  // Set CLICKEDTABLE in state as TABLE
  handleTableClick(clickedTable: string, skipCheck = false): void {
    // skipCheck prevents table schema collapse when leftPane toggles
    const nextTable =
      this.state.table !== clickedTable || skipCheck ? clickedTable : "";
    this.setState({ table: nextTable }, () => {
      this.props.changeTable(nextTable);
      this.props.changeColumns(this.state.columnsByTable[nextTable] ?? []);
      this.updateVisibleColumns();
    });
  }

  // Make a column visible or invisible on click
  handleColumnClick(column: string, table: string): void {
    this.setState(
      (previous) => ({
        hiddenColumns: {
          ...previous.hiddenColumns,
          [table + column]: previous.hiddenColumns[table + column] !== true,
        },
      }),
      () => {
        this.updateVisibleColumns();
      }
    );
  }

  ////////////////////////////////////////////////////////////////////////////////////////////////////
  // Create HTML Elements
  ////////////////////////////////////////////////////////////////////////////////////////////////////

  createTableElement(tableName: string): Array<React.ReactNode> {
    const truncTextStyle = {
      textOverflow: "clip",
      overflow: "hidden",
      width: "29%",
      height: 20,
    };

    const tableRename = lib.getTableConfig(
      this.props.dbIndex,
      tableName,
      "rename"
    );
    const displayName = tableRename ?? tableName;

    const tableColumnElements: Array<React.ReactNode> = [];

    // Update visibility of tables according to the search results, if a search term is entered
    let classNames: Maybe<React.CSSProperties> = styleSheet.hide;
    if (
      this.props.searchTerm === "" ||
      this.state.searchResults[tableName] !== undefined
    ) {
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
      <ListItem disablePadding key={String(this.props.dbIndex) + tableName}>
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
            (this.state.table === tableName
              ? styleSheet.primaryBackgroundFill
              : undefined)
          }
          title={displayName}
          onClick={() => {
            this.handleTableClick(tableName);
          }}
        >
          <ListItemIcon>
            {this.state.table === tableName ? (
              <FolderIconOpen style={styleSheet.primaryColoured} />
            ) : (
              <FolderIcon />
            )}
          </ListItemIcon>
          <ListItemText primary={displayName} style={truncTextStyle} />
          <ListItemIcon
            onClick={(event) => {
              event.stopPropagation();
              this.handleTableOpenClick(tableName);
            }}
            title="Show columns without loading in Query Builder."
          >
            {this.state.hoverTable === tableName ? (
              this.state.table === tableName ? (
                <div />
              ) : (
                <ClearIcon style={styleSheet.primaryColoured} />
              )
            ) : this.state.table === tableName ? (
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
      const currentTableColumns = (
        this.state.columnsByTable[tableName] ?? []
      ).map((columnName) => this.createColumnElement(columnName, tableName));
      tableColumnElements.push(
        <Collapse
          component="li"
          in={
            this.state.table === tableName ||
            this.state.hoverTable === tableName
          }
          timeout="auto"
          key={`${String(this.props.dbIndex)}${tableName}collspsibleCols`}
        >
          <List key={`${String(this.props.dbIndex)}${tableName}cols`}>
            {currentTableColumns}
          </List>
        </Collapse>
      );
    } else {
      tableColumnElements.push(
        <ListItem
          disablePadding
          key={`hiddenColsOf${tableName}${String(this.props.dbIndex)}`}
        >
          <ListItemButton
            title="Administrator has hidden the columns ... can work with them in query builder"
            style={
              this.state.table !== tableName &&
              this.state.hoverTable !== tableName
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

  createColumnElement(columnName: string, table: string): React.ReactNode {
    const columnRename = lib.getColumnConfig(
      this.props.dbIndex,
      table,
      columnName,
      "rename"
    );
    const displayName = columnRename ?? columnName;
    const visible = this.state.hiddenColumns[table + columnName] !== true;

    // Specifically hide columns if they do not belong to current search results
    if (
      this.props.searchTerm !== "" &&
      this.state.searchResults[table] === undefined
    ) {
      return null;
    }

    const referencedResults = this.isForeignKey(table, columnName);
    let referencedResultsText = `Ref. by ${referencedResults}`;
    const fkResults = this.hasForeignKey(table, columnName);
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
      <ListItem
        disablePadding
        key={columnName + table + String(this.props.dbIndex)}
      >
        <ListItemButton
          // Namespaced, and qualified by its table: see the note on the table button above.
          id={`schema-column-${table}-${columnName}`}
          title={displayName}
          style={styleSheet.column}
          onClick={() => {
            this.handleColumnClick(columnName, table);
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

  /** Shows one message. Errors stay up longer than the old fixed five seconds. */
  private showMessage(message: string): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
    }
    this.setState(
      { snackBarVisibility: true, snackBarMessage: message },
      () => {
        // `componentWillUnmount` clears this timer, which is what the `this.mounted`
        // check here used to be a second line of defence for. The flag went with the
        // move to useQuery; the clearTimeout is the part that was doing the work.
        this.timer = setTimeout(() => {
          this.setState({ snackBarVisibility: false });
        }, 12000);
      }
    );
  }

  handleRequestClose = (): void => {
    this.setState({ snackBarVisibility: false });
  };

  handleSearchClose = (): void => {
    this.setState({ searchResults: {} });
    this.props.changeSearchTerm("");
  };

  updateVisibleColumns(): void {
    const columns = this.state.columnsByTable[this.state.table] ?? [];
    this.props.changeVisibleColumns(
      columns.filter(
        (column) => this.state.hiddenColumns[this.state.table + column] !== true
      )
    );
  }

  render(): React.ReactNode {
    let searchTermTrucated = this.props.searchTerm;
    if (searchTermTrucated.length > 34) {
      searchTermTrucated = `${searchTermTrucated.substring(0, 34)} ...`;
    }
    return (
      <>
        {this.props.searchTerm !== "" ? (
          <Chip
            label={`Searching: ${searchTermTrucated}`}
            style={styleSheet.chipClasses}
            onDelete={this.handleSearchClose}
          />
        ) : null}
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
          slotProps={{
            content: { "aria-describedby": "message-id" },
          }}
        />
        {this.state.tables.length > 0 && (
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
            {this.state.tables.map((table) => this.createTableElement(table))}
          </List>
        )}
      </>
    );
  }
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
 * with nothing consuming it. The wrapper is a function component, so it may call hooks;
 * `DbSchemaView` stays a class, so its 900 lines of tree rendering did not have to be
 * rewritten in the same batch that moved React versions.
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
