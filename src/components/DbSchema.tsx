import Chip from "@material-ui/core/Chip";
import Collapse from "@material-ui/core/Collapse";
import indigo from "@material-ui/core/colors/indigo";
import IconButton from "@material-ui/core/IconButton";
import List from "@material-ui/core/List";
import ListItem from "@material-ui/core/ListItem";
import ListItemIcon from "@material-ui/core/ListItemIcon";
import ListItemText from "@material-ui/core/ListItemText";
import ListSubheader from "@material-ui/core/ListSubheader";
import Snackbar from "@material-ui/core/Snackbar";
import ClearIcon from "@material-ui/icons/Clear";
import CloseIcon from "@material-ui/icons/Close";
import FolderIcon from "@material-ui/icons/Folder";
import FolderIconOpen from "@material-ui/icons/FolderOpen";
import KeyboardArrowDownIcon from "@material-ui/icons/KeyboardArrowDown";
import VisibilityIcon from "@material-ui/icons/Visibility";
import VisibilityOffIcon from "@material-ui/icons/VisibilityOff";
import React, { Component } from "react";

import { failureOf, type ApiFailure } from "../api/errors";
import { describeEmpty, describeFailure, type Endpoint } from "../api/messages";
import {
  cancelDatabaseQueries,
  isCancellation,
  queryForeignKeys,
  queryOpenApiDocument,
  queryPrimaryKeys,
} from "../api/queries";
import type {
  ForeignKey,
  OpenApiDefinitions,
  OpenApiDocument,
  PrimaryKeyEntry,
} from "../api/schemas";
import * as lib from "../utils/library";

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

interface ISearchResult {
  columns?: Array<string>;
  foreign_keys?: Record<string, { foreign_table: string; foreign_column: string }>;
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
type Outcome = Nullable<{ kind: ApiFailure["kind"] | "empty"; message: string }>;

export default class DbSchema extends Component<
  IDbSchemaProps,
  IDbSchemaState
> {
  // Set true in DidMount, and false in WillUnmount
  // Used to ensure that getDbSchema does not setState when component is unmounted
  mounted = false;
  timer: Nullable<ReturnType<typeof setTimeout>> = null;

  constructor(props: IDbSchemaProps) {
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
    this.mounted = true;
    // Save the database schema to state for future access
    const url = lib.getDbConfig(this.props.dbIndex, "url");
    if (url !== null) {
      void this.getDbSchema(url, this.props.token);
    }
  }

  componentWillUnmount(): void {
    // Was `axios.cancelAll()`, which only worked because RightPane.js installed
    // axios-cancel onto the global axios instance at module scope -- rendering DbSchema
    // without importing RightPane first threw. Cancellation is now per-query and this
    // component owns it.
    const url = lib.getDbConfig(this.props.dbIndex, "url");
    if (url !== null) {
      void cancelDatabaseQueries(url);
    }
    if (this.timer !== null) {
      clearTimeout(this.timer);
    }
    this.mounted = false;
  }

  // React 16 lifecycle. The migration to getDerivedStateFromProps is batch 4's work,
  // per ADR 0001's Context table; this batch deliberately leaves it alone.
  componentWillReceiveProps(newProps: IDbSchemaProps): void {
    // If the database was changed, re do the whole view and update parent components too
    if (this.props.dbIndex !== newProps.dbIndex) {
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
          const url = lib.getDbConfig(newProps.dbIndex, "url");
          if (url !== null) {
            void this.getDbSchema(url, newProps.token);
          }
          this.updateVisibleColumns();
          this.handleSearchClose();
        },
      );
    } else if (this.state.table !== newProps.table) {
      this.setState({ table: newProps.table });
      this.handleTableClick(newProps.table);
    } else if (this.props.searchTerm !== newProps.searchTerm) {
      this.setState({ searchResults: this.searchTablesColumnsFK(newProps.searchTerm) });
    } else if (this.props.token !== newProps.token) {
      const url = lib.getDbConfig(newProps.dbIndex, "url");
      if (url !== null) {
        void this.getDbSchema(url, newProps.token);
      }
    }
  }

  // Returns the foreign key for a table + column, if there is one
  hasForeignKey(table: string, column: string): ForeignKey | undefined {
    return this.state.dbFkSchema?.find(
      (fk) => fk.table_name === table && fk.column_name === column,
    );
  }

  // Returns a printable list of the foreign keys referencing this table + column
  isForeignKey(table: string, column: string): string {
    const referencing = (this.state.dbFkSchema ?? []).filter(
      (fk) => fk.foreign_table === table && fk.foreign_column === column,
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
        tablesColumnsSearchTerm + tablesSearchTerm,
      )) {
        dict[table] = {};
      }
    }

    // Search columns
    if (tablesColumnsSearchTerm !== "" || columnsSearchTerm !== "") {
      for (const [table, columns] of this.searchColumns(
        tablesColumnsSearchTerm + columnsSearchTerm,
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

    for (const splitTerm of DbSchema.splitTerms(searchTerm)) {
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
          "rename",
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

    for (const splitTerm of DbSchema.splitTerms(searchTerm)) {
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
              "rename",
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
  // HTTP Methods
  ////////////////////////////////////////////////////////////////////////////////////////////////////

  /**
   * Reads everything this component needs from one database.
   *
   * The three requests still go out together -- the schema tree paints as soon as the
   * OpenAPI document lands -- but the *messages* are collected and reported once, after
   * all three settle. That is what makes "the server is down" a single accurate sentence
   * instead of three wrong ones racing each other into the same snackbar.
   */
  async getDbSchema(url: string, token: Nullable<string>): Promise<void> {
    const outcomes = await Promise.all([
      this.loadOpenApiDocument(url, token),
      this.loadForeignKeys(url, token),
      this.loadPrimaryKeys(url, token),
    ]);

    if (!this.mounted) {
      return;
    }

    const reported = outcomes.filter((outcome) => outcome !== null);
    if (reported.length === 0) {
      return;
    }

    // One cause, one sentence: if the server could not be reached, the other two
    // requests failed for exactly the same reason and have nothing to add.
    const unreachable = reported.find(
      (outcome) => outcome.kind === "unreachable",
    );
    this.showMessage(
      unreachable === undefined
        ? Array.from(new Set(reported.map((outcome) => outcome.message))).join(
            " ",
          )
        : unreachable.message,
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

  private async loadOpenApiDocument(
    url: string,
    token: Nullable<string>,
  ): Promise<Outcome> {
    try {
      const document = await queryOpenApiDocument(url, token);
      if (!this.mounted) {
        return null;
      }
      this.setState({ dbSchema: document }, () => {
        this.parseDbSchema(document);
      });
      // A valid document with no `definitions` is a real PostgREST response -- see
      // src/testUtils/fixtures/openapi-postgrest7-anonymous.json. It used to produce a
      // blank left pane and no message at all.
      return Object.keys(document.definitions).length === 0
        ? { kind: "empty", message: describeEmpty("schema") }
        : null;
    } catch (error) {
      return DbSchema.classify(error, "schema");
    }
  }

  private async loadForeignKeys(
    url: string,
    token: Nullable<string>,
  ): Promise<Outcome> {
    // Get FK info IFF enabled in config explicitly
    if (lib.getDbConfig(this.props.dbIndex, "foreignKeySearch") !== true) {
      return null;
    }
    try {
      const foreignKeys = await queryForeignKeys(url, token);
      if (this.mounted) {
        this.setState({ dbFkSchema: foreignKeys });
      }
      // Not worth a snackbar on its own -- no foreign keys simply means no chips.
      return null;
    } catch (error) {
      return DbSchema.classify(error, "foreign_keys");
    }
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
  private async loadPrimaryKeys(
    url: string,
    token: Nullable<string>,
  ): Promise<Outcome> {
    // Get PK info IFF enabled in config explicitly by the primaryKeyFunction boolean
    if (
      lib.getDbConfig(this.props.dbIndex, "primaryKeyFunction") !== true ||
      token === null
    ) {
      return null;
    }
    try {
      const primaryKeys = await queryPrimaryKeys(url, token);
      if (!this.mounted) {
        return null;
      }
      const available = primaryKeys.length > 0;
      this.setState(
        { dbPkInfo: primaryKeys, primaryKeysAvailable: available },
        () => {
          if (available) {
            this.props.changeDbPkInfo(primaryKeys);
          }
        },
      );
      return available
        ? null
        : { kind: "empty", message: describeEmpty("primary_keys") };
    } catch (error) {
      return DbSchema.classify(error, "primary_keys");
    }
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
            "visible",
          ) === false
        ) {
          continue;
        }
        columns.push(columnName);

        // Each COLUMN's visibility stored in state
        if (
          lib.isColumnInDefaultView(this.props.dbIndex, tableName, columnName) ===
          false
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
          firstTable === "change_log" ? (secondTable ?? "") : firstTable,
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
      },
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
      "rename",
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
      <ListItem
        button
        key={String(this.props.dbIndex) + tableName}
        id={tableName}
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
      </ListItem>,
    );

    // Now push each column as hidden until state.table equals table tableName...
    if (tableName !== "phylogenetic_tree") {
      const currentTableColumns = (
        this.state.columnsByTable[tableName] ?? []
      ).map((columnName) => this.createColumnElement(columnName, tableName));
      tableColumnElements.push(
        <Collapse
          in={
            this.state.table === tableName ||
            this.state.hoverTable === tableName
          }
          timeout="auto"
          key={`${String(this.props.dbIndex)}${tableName}collspsibleCols`}
        >
          <List
            component="div"
            key={`${String(this.props.dbIndex)}${tableName}cols`}
          >
            {currentTableColumns}
          </List>
        </Collapse>,
      );
    } else {
      tableColumnElements.push(
        <ListItem
          button
          title="Administrator has hidden the columns ... can work with them in query builder"
          key={`hiddenColsOf${tableName}${String(this.props.dbIndex)}`}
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
        </ListItem>,
      );
    }

    return tableColumnElements;
  }

  createColumnElement(columnName: string, table: string): React.ReactNode {
    const columnRename = lib.getColumnConfig(
      this.props.dbIndex,
      table,
      columnName,
      "rename",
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
        button
        key={columnName + table + String(this.props.dbIndex)}
        id={columnName}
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
        this.timer = setTimeout(() => {
          if (this.mounted) {
            this.setState({ snackBarVisibility: false });
          }
        }, 12000);
      },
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
        (column) => this.state.hiddenColumns[this.state.table + column] !== true,
      ),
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
          ContentProps={{ "aria-describedby": "message-id" }}
          message={<span id="message-id">{this.state.snackBarMessage}</span>}
          action={[
            <IconButton
              key="close"
              aria-label="Close"
              color="secondary"
              style={styleSheet.close}
              onClick={this.handleRequestClose}
            >
              {" "}
              <CloseIcon />{" "}
            </IconButton>,
          ]}
        />
        {this.state.tables.length > 0 && (
          <List
            subheader={
              <ListSubheader
                component="div"
                style={styleSheet.subheaderBackground}
              >
                Tables and Columns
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
};
