/**
 * The query builder, the row-limit controls, and the results.
 *
 * This is `RightPane.js`, rewritten. The old file was 892 lines of untyped JavaScript
 * built around a jQuery plugin: sixteen reads of a `createRef()` pointing at a `<div>`
 * that jQuery-QueryBuilder owned, a `componentDidUpdate` that destroyed and rebuilt the
 * plugin on every parent render, and a mirror of five props in `this.state` so that
 * lifecycle could tell what had changed. Three quarters of it existed because the
 * builder's state lived outside React.
 *
 * ## What replaced the guard
 *
 * `componentDidUpdate` carried `if (prevProps === this.props) return;`. That test was
 * load-bearing rather than tidy: `componentWillReceiveProps`, which it replaced in batch
 * 4, fired only when the *parent* re-rendered, while `componentDidUpdate` also fires
 * after this component's own `setState` -- and this component called `setState` on every
 * row-limit keystroke, every checkbox and every query submission. Without the guard,
 * submitting a query rebuilt the builder underneath the user and fired a second request,
 * and the two would then chase each other.
 *
 * A function component does not need the identity test, because it has the thing the
 * identity test was approximating: a dependency array. `useEffect` runs when a named
 * value changes, not when *something* changed, so a `setState` that does not touch that
 * value cannot re-trigger it. The two effects below carry the same guarantee the guard
 * did -- `[dbIndex, table]` for the one that resets the builder and reads a preview, and
 * `[rulesFromHistoryPane, columns]` for the one that loads a saved query -- and
 * `react-hooks/exhaustive-deps` checks them, which nothing checked about the guard.
 *
 * `RightPane.test.tsx` pins it. The old guard was pinned by nothing: the only test that
 * fails with `expected 50 to be less than or equal to 4` is `DbSchema.test.tsx`'s, and it
 * renders `DbSchema`, not this component.
 *
 * ## Rows are a mutation
 *
 * `queryRows` used to be called imperatively out of `fetchOutput`, with four pieces of
 * hand-rolled status in state (`submitLoading`, `submitError`, `submitSuccess`, plus a
 * `setTimeout` to clear them). It is a `useMutation` now, which is the same state machine
 * with a name, and the four fields are `status`.
 *
 * A mutation rather than a `useQuery`, deliberately, and batch 6's note here was wrong:
 * it expected `useQuery` to make `invalidateRowQueries()` sufficient on its own and let
 * `refreshRows` be deleted. Rows cannot be a query, because pressing Submit twice against
 * an unchanged URL must ask the server twice -- the whole point of the tool is to see
 * what is in the database *now* -- and a `useQuery` keyed on that URL would be asked to
 * refetch a key it already holds. So `refreshRows` survives; what it does is invalidate
 * and then re-run the mutation.
 *
 * The mutation function still goes through `queryRows`, which means the request still
 * lands in TanStack's cache with an `AbortSignal` TanStack owns -- so `cancelRowQueries()`
 * still aborts it and the Cancel affordance is unchanged.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import Box from "@mui/material/Box";
import type { Theme } from "@mui/material/styles";
import CardHeader from "@mui/material/CardHeader";
import Checkbox from "@mui/material/Checkbox";
import FormControlLabel from "@mui/material/FormControlLabel";
import Grid from "@mui/material/Grid";
import IconButton from "@mui/material/IconButton";
import Paper from "@mui/material/Paper";
import Snackbar from "@mui/material/Snackbar";
import TextField from "@mui/material/TextField";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import CloseIcon from "@mui/icons-material/Close";

import { useMutation } from "@tanstack/react-query";
import { QueryBuilderMaterial } from "@react-querybuilder/material";
import {
  QueryBuilder,
  type FullCombinator,
  type FullField,
  type FullOperator,
} from "react-querybuilder";

/**
 * react-querybuilder's stylesheet, replacing `src/styles/QueryBuilder.css` -- 469 lines
 * of hand-written overrides for jQuery-QueryBuilder's Bootstrap 3 markup, which the
 * project carried because the plugin assumed a Bootstrap stylesheet that was never
 * loaded.
 *
 * The full file rather than the `query-builder-layout.css` it also ships, which was the
 * first choice on the assumption that the full one would fight the Material controls.
 * It does not: diffed against the layout file, everything it adds is a border and a
 * background on `.ruleGroup`, the drag-and-drop indicators, and the *colour* of the
 * branch lines -- whose geometry the layout file draws but whose `border-style` and
 * `border-color` it leaves unset, so on the layout file alone the lines are invisible.
 * It touches no form control, because every one of those is a MUI component here.
 *
 * Its palette is overridden below, in `styleSheet.queryBuilder`.
 */
import "react-querybuilder/dist/query-builder.css";

import { failureOf } from "../api/errors";
import { describeFailure } from "../api/messages";
import {
  cancelRowQueries,
  invalidateRowQueries,
  isCancellation,
  queryRows,
} from "../api/queries";
import type { RowsResult } from "../api/client";
import type {
  OpenApiDefinitions,
  PrimaryKeyEntry,
  TableRow,
} from "../api/schemas";
import * as lib from "../utils/library";
import {
  EMPTY_QUERY,
  buildFilterParam,
  fieldNamesIn,
  parseSavedQuery,
  toSavedQuery,
  type Query,
} from "../utils/queryRules";
import DataTable from "./DataTable";
import RightPaneChips from "./RightPaneChips.js";
import { SubmitButton } from "./SubmitButton";

/** How long a finished Submit keeps showing its tick or cross. */
const STATUS_RESET_MS = 2000;

/** The most rows the grid will ask for. Above this, the download card batches. */
const MAX_ROWS_IN_OUTPUT = 250000;

export interface RightPaneProps {
  dbIndex: number;
  table: string;
  columns: Array<string>;
  visibleColumns: Array<string>;
  leftPaneVisibility: boolean;
  dbSchemaDefinitions: Nullable<OpenApiDefinitions>;
  dbPkInfo: Nullable<Array<PrimaryKeyEntry>>;
  /**
   * A query the history pane or the URL bar wants loaded.
   *
   * `unknown`, not `Query`, and that is the honest type rather than a looser one: the
   * history pane hands this straight out of `localStorage.localHistory`, which anyone
   * can edit and which is full of entries written by jQuery-QueryBuilder in a format
   * that is not this one. `parseSavedQuery` is what turns it into a `Query`.
   */
  rulesFromHistoryPane: unknown;
  rowLimit: number;
  exactCount: boolean;
  isLoggedIn: boolean;
  token: Nullable<string>;
  userName: string;
  publicDBStatus: string;
  /** Acknowledges a loaded query by clearing it, so it is not loaded twice. */
  changeRules: (rules: Nullable<Query>) => void;
  addToHistory: (url: string, rules: Nullable<Query>) => void;
}

/** What the grid and the chips are showing. */
interface RowsView {
  /**
   * The table these rows came from.
   *
   * Carried with the rows rather than assumed, because the grid keys every row by the
   * *current* table's primary keys. Clearing the rows from an effect would leave one
   * render in which `table` is the newly selected one and `rows` are still the old
   * table's -- and `@mui/x-data-grid` would then key several rows identically and warn
   * about duplicate keys. That is the same class of defect batch 6 fixed in the grid's
   * own derivation (`report/batches/06-datagrid.md`, defect 3); it belongs here, where
   * the two values are produced, rather than being worked around downstream.
   */
  table: string;
  rows: Array<TableRow>;
  /** How many rows came back, from `Content-Range`. */
  shown: Nullable<number>;
  /** How many rows the query matches in total, from `Content-Range`. */
  total: Nullable<number>;
}

const EMPTY_VIEW: RowsView = { table: "", rows: [], shown: null, total: null };

/** A message and how long to leave it up. */
interface SnackBarMessage {
  text: string;
  durationMs: number;
}

/** What `fetchOutput` used to unpack by hand out of the `Content-Range` header. */
function viewOf(table: string, result: RowsResult): RowsView {
  if (result.contentRange === null) {
    return { table, rows: result.rows, shown: null, total: null };
  }
  return {
    table,
    rows: result.rows,
    shown:
      1 +
      Number.parseInt(
        result.contentRange.replace("/*", "").replace("0-", ""),
        10,
      ),
    total: Number.parseInt(result.contentRange.replace(/0-\d*\//, ""), 10),
  };
}

interface RowRequest {
  url: string;
  /** The table the URL addresses. Travels with the rows -- see `RowsView.table`. */
  table: string;
  /**
   * True for the ten-row preview a freshly selected table gets, which must not pay for
   * an exact count even when the checkbox is on.
   */
  skipFullCount: boolean;
}

export function RightPane(props: RightPaneProps): React.ReactElement {
  const {
    addToHistory,
    changeRules,
    columns,
    dbIndex,
    dbSchemaDefinitions,
    exactCount,
    isLoggedIn,
    leftPaneVisibility,
    rulesFromHistoryPane,
    table,
    token,
  } = props;

  const [query, setQuery] = useState<Query>(EMPTY_QUERY);
  const [rowLimit, setRowLimit] = useState<number>(
    Math.min(props.rowLimit, MAX_ROWS_IN_OUTPUT) || 25000,
  );
  const [exactRowCount, setExactRowCount] = useState<boolean>(exactCount);
  const [url, setUrl] = useState<string>("");
  const [view, setView] = useState<RowsView>(EMPTY_VIEW);
  const [snackBar, setSnackBar] = useState<Nullable<SnackBarMessage>>(null);

  const databaseUrl = lib.getDbConfig(dbIndex, "url") ?? "";

  const rowsRequest = useMutation({
    mutationFn: (request: RowRequest): Promise<RowsResult> =>
      queryRows(request.url, {
        exactCount: exactRowCount && !request.skipFullCount,
        token: isLoggedIn ? token : null,
      }),
    onSuccess: (result: RowsResult, request: RowRequest) => {
      setView(viewOf(request.table, result));
    },
    onError: (error: unknown) => {
      // Cancelling is what the Cancel affordance does; it is not a failure.
      if (isCancellation(error)) {
        return;
      }
      setView(EMPTY_VIEW);
      const failure = failureOf(error);
      setSnackBar({
        text:
          failure === null ? String(error) : describeFailure(failure, "rows"),
        durationMs: STATUS_RESET_MS * 4,
      });
    },
  });

  const { mutate: requestRows, reset: resetRowsRequest } = rowsRequest;

  /**
   * Return the Submit button to its resting arrow a couple of seconds after a query
   * finishes. Was a `setTimeout` chain clearing three booleans; the mutation owns the
   * booleans now, so this only has to clear the mutation.
   */
  const requestStatus = rowsRequest.status;
  useEffect(() => {
    if (requestStatus !== "success" && requestStatus !== "error") {
      return;
    }
    const timer = setTimeout(
      () => {
        resetRowsRequest();
      },
      requestStatus === "error" ? STATUS_RESET_MS * 4 : STATUS_RESET_MS,
    );
    return () => {
      clearTimeout(timer);
    };
  }, [requestStatus, resetRowsRequest]);

  /**
   * A new table (or a new database) clears the builder and shows the first ten rows.
   *
   * The old code did this from `componentDidUpdate`'s fourth branch, guarded by four
   * separate `this.state.x !== this.props.x` comparisons against a mirror of the props in
   * state. The dependency array is that comparison, written once.
   *
   * The database case skips the read on purpose, exactly as the old branch did: switching
   * databases left `state.table` empty and its `if (this.state.table !== "")` then
   * declined to fetch, because the table named in props still belongs to the database
   * being left. `DbSchema` selects a table in the new database a moment later and this
   * effect runs again.
   */
  const lastDbIndex = useRef<number>(dbIndex);
  useEffect(() => {
    const databaseChanged = lastDbIndex.current !== dbIndex;
    lastDbIndex.current = dbIndex;

    setQuery(EMPTY_QUERY);
    setView(EMPTY_VIEW);

    if (databaseChanged || table === "") {
      setUrl("");
      return;
    }
    const preview = `${databaseUrl}/${table}?limit=10`;
    setUrl(preview);
    requestRows({ url: preview, table, skipFullCount: true });
  }, [dbIndex, table, databaseUrl, requestRows]);

  /**
   * Load a query the history pane (or a shared link) has sent over.
   *
   * The condition is the 2019 rule, unchanged: load it only if every column it names
   * exists in the table now on screen, and acknowledge it by clearing it. If the columns
   * do not match, leave it set and say nothing -- the user has clicked a history item for
   * a *different* table, `changeTable` is on its way, and this effect runs again when the
   * new table's columns arrive. That is what the 2019 comment meant by "commenting this
   * out ensures the item loads everytime".
   */
  useEffect(() => {
    if (rulesFromHistoryPane === null || rulesFromHistoryPane === undefined) {
      return;
    }
    const saved = parseSavedQuery(rulesFromHistoryPane);
    if (saved === null) {
      // Unparseable: drop it rather than leave it pending forever.
      changeRules(null);
      return;
    }
    if (fieldNamesIn(saved).every((name) => columns.includes(name))) {
      setQuery(saved);
      changeRules(null);
    }
  }, [rulesFromHistoryPane, columns, changeRules]);

  /** Abort anything in flight. The Submit button's surround does this on mousedown. */
  const handleCancel = useCallback(() => {
    void cancelRowQueries();
  }, []);

  const handleSubmit = useCallback(() => {
    const filter = buildFilterParam(query);
    const base = `${databaseUrl}/${table}`;

    // An incomplete query is not an error, it is a query with no filters -- which is
    // what jQuery-QueryBuilder's `getRules()` returning `null` meant, and the URL and
    // the snackbar below are both verbatim from that path.
    const target =
      filter === null
        ? `${base}?limit=${String(rowLimit)}`
        : `${base}?${filter}&limit=${String(rowLimit)}`;
    if (filter === null) {
      setSnackBar({ text: "Incomplete query", durationMs: 2500 });
    }

    addToHistory(target, filter === null ? null : toSavedQuery(query));
    setUrl(target);
    setView(EMPTY_VIEW);
    requestRows({ url: target, table, skipFullCount: false });
  }, [addToHistory, databaseUrl, query, requestRows, rowLimit, table]);

  /**
   * Re-reads the rows on screen. `DataTable` calls it once every write in a Submit has
   * settled -- batch 4a's Finding 3b, which is why invalidating comes first: the cache
   * key is the URL, so without it the re-read could be served the entry the write just
   * made wrong.
   */
  const refreshRows = useCallback(() => {
    if (url === "") {
      return;
    }
    void invalidateRowQueries().then(() => {
      requestRows({ url, table, skipFullCount: false });
    });
  }, [requestRows, table, url]);

  /** Lets `NewRow` put a row it has just POSTed at the top of the grid. */
  const insertNewRow = useCallback((inserted: Array<TableRow>) => {
    const row = inserted[0];
    if (row === undefined) {
      return;
    }
    // A new array, not a splice into the old one. The 2019 version mutated `state.rawData`
    // in place and re-rendered with the same object, which is the bug batch 6 had to work
    // around in the grid's derivation (`report/batches/06-datagrid.md`).
    setView((current) => ({ ...current, rows: [row, ...current.rows] }));
  }, []);

  const handleRowLimitChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const parsed = Number.parseInt(event.target.value, 10);
      if (Number.isNaN(parsed)) {
        return;
      }
      setRowLimit(Math.min(Math.max(parsed, 1), MAX_ROWS_IN_OUTPUT));
    },
    [],
  );

  const increaseRowLimit = useCallback(() => {
    setRowLimit(MAX_ROWS_IN_OUTPUT);
  }, []);

  const fields = useMemo(
    () => lib.getQueryFields(dbIndex, table, columns, dbSchemaDefinitions),
    [dbIndex, table, columns, dbSchemaDefinitions],
  );

  const tableDisplayName =
    lib.getTableConfig(dbIndex, table, "rename") ?? table;
  const tableDescription =
    lib.getTableConfig(dbIndex, table, "description") ?? "";

  const paperStyle = {
    ...(leftPaneVisibility
      ? styleSheet.root
      : { ...styleSheet.root, ...styleSheet.rootInvisibleLeft }),
    ...(table === "" ? styleSheet.hide : {}),
  };

  /**
   * The rows on screen, or none while a newly selected table's rows are still in flight.
   * See `RowsView.table`.
   */
  const shownRows = view.table === table ? view.rows : [];

  const noDataText =
    requestStatus === "pending"
      ? "Loading ..."
      : requestStatus === "error"
        ? "Query error"
        : requestStatus === "success"
          ? "Success!"
          : "No rows found";

  return (
    <div style={styleSheet.middlePaperSection}>
      <Paper style={paperStyle} elevation={5}>
        <CardHeader title={tableDisplayName} subheader={tableDescription} />

        <Typography variant="subtitle1" style={styleSheet.cardMarginLeftTop}>
          Query Builder
        </Typography>
        <Box id="query-builder" sx={styleSheet.queryBuilder}>
          <QueryBuilderMaterial>
            {/*
              The type arguments are spelled out because `QueryBuilderProps` is a union
              of the standard and independent-combinator shapes, and inference from a
              union candidate falls back to the default `RuleGroupType` -- whose
              `combinator` is `string`, which `onQueryChange` then cannot hand back to a
              `useState<Query>` setter. Naming `Query` makes both ends the same type.
            */}
            <QueryBuilder<Query, FullField, FullOperator, FullCombinator>
              fields={fields}
              query={query}
              onQueryChange={setQuery}
              // jQuery-QueryBuilder's `plugins: ["not-group"]`, which is what put the NOT
              // toggle on every group header. `buildFilterParam` still reads `not`.
              showNotToggle
              // `queryBuilder-branches` is what switches on the tree lines that connect
              // a nested group to its parent -- a class rather than a prop, because the
              // drawing is entirely in the stylesheet imported above. Without it the only
              // sign that a group is nested is a few pixels of indentation, where the old
              // builder drew a bordered box around every sub-group; a query whose nesting
              // cannot be read is a query that cannot be checked.
              controlClassnames={{ queryBuilder: "queryBuilder-branches" }}
              // "Add group" made a group with one empty rule in it. Without this the new
              // group is empty, which `isCompleteQuery` reads as an incomplete query.
              addRuleToNewGroups
              translations={{
                addRule: { label: "Add rule" },
                addGroup: { label: "Add group" },
                notToggle: { label: "NOT" },
              }}
            />
          </QueryBuilderMaterial>
        </Box>

        <Typography variant="body1" style={styleSheet.cardMarginLeftTop}>
          Options
        </Typography>

        <Grid container spacing={10} alignItems="center">
          <Grid size={{ sm: 10, md: 5 }}>
            <Tooltip
              title="Max limit is 250,000 rows. Use Batch Download option for more."
              placement="bottom"
            >
              <TextField
                variant="standard"
                required
                id="rowLimit"
                type="number"
                label="Row-limit"
                value={rowLimit.toString()}
                style={styleSheet.rowLimitTextField}
                margin="normal"
                onChange={handleRowLimitChange}
              />
            </Tooltip>
          </Grid>

          <Grid size={{ sm: 10, md: 5 }}>
            <FormControlLabel
              style={styleSheet.cardMarginLeft}
              control={
                <Checkbox
                  color="primary"
                  onChange={() => {
                    setExactRowCount((on) => !on);
                  }}
                  value="getExactRowCount"
                />
              }
              checked={exactRowCount}
              label="Get exact row count"
            />
          </Grid>

          <Grid size={{ sm: 2, md: 2 }}>
            <div title="Run Query" onClick={handleCancel}>
              <SubmitButton
                getRules={handleSubmit}
                loading={requestStatus === "pending"}
                success={requestStatus === "success" || requestStatus === "error"}
                error={requestStatus === "error"}
              />
            </div>
          </Grid>
        </Grid>

        <Typography variant="subtitle1" style={styleSheet.cardMarginLeftTop}>
          Query Results
        </Typography>

        <RightPaneChips
          rows={view.table === table ? view.shown : null}
          totalRows={view.table === table ? view.total : null}
          rowLimit={rowLimit}
          maxRows={MAX_ROWS_IN_OUTPUT}
          increaseRowLimit={increaseRowLimit}
        />

        <div style={styleSheet.cardMarginLeftRightTop}>
          <DataTable
            {...props}
            table={table}
            columns={props.visibleColumns.length > 0 ? props.visibleColumns : columns}
            allColumns={columns}
            data={shownRows}
            columnFields={fields}
            url={url}
            totalRows={view.table === table ? view.total : null}
            insertNewRow={insertNewRow}
            refreshRows={refreshRows}
            noDataText={noDataText}
          />
        </div>
      </Paper>

      <Snackbar
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
        open={snackBar !== null}
        autoHideDuration={snackBar?.durationMs ?? null}
        onClose={() => {
          setSnackBar(null);
        }}
        message={<span id="message-id">{snackBar?.text ?? ""}</span>}
        action={[
          <IconButton
            key="close"
            aria-label="Close"
            color="secondary"
            style={styleSheet.close}
            onClick={() => {
              setSnackBar(null);
            }}
            size="large"
          >
            <CloseIcon />
          </IconButton>,
        ]}
        slotProps={{ content: { "aria-describedby": "message-id" } }}
      />
    </div>
  );
}

export default RightPane;

const styleSheet = {
  root: {
    paddingBottom: 50,
    marginLeft: "30%",
    marginBottom: "2%",
    transition: "all 0.25s",
  },
  rootInvisibleLeft: {
    paddingBottom: 50,
    marginLeft: "1%",
  },
  middlePaperSection: {
    width: "99%",
    height: "100%",
    marginTop: 75,
  },
  cardMarginLeft: {
    marginLeft: 32,
  },
  cardMarginLeftRightTop: {
    marginLeft: 16,
    marginTop: 16,
    marginRight: 6,
  },
  cardMarginLeftTop: {
    marginLeft: 16,
    marginTop: 32,
  },
  /**
   * Where `#query-builder` used to get its margins from `QueryBuilder.css`, plus one
   * override of the Material adapter.
   *
   * `MaterialActionElement` hardcodes `variant="contained" color="secondary"` on every
   * action button -- Add rule, Add group, and the per-rule remove -- which in this theme
   * is pink A400, the same saturated pink as the Submit FAB three lines below. Three
   * filled pink blocks per rule row read as three primary actions, and the destructive
   * one reads loudest of all. The adapter takes no prop for this (the values are literals
   * inside the component), so the quietest correct lever is a scoped style: outlined
   * rather than filled, in the theme's primary, which is what the 2019 builder's small
   * bordered buttons looked like and leaves the FAB as the only filled control on the
   * card.
   */
  queryBuilder: {
    marginLeft: 2,
    marginRight: 2,
    marginTop: 1,
    // react-querybuilder's own palette is a blue (#004bb8) that is close enough to this
    // application's indigo to read as a mistake. Its four custom properties are the
    // documented way to repoint it, so a group's box and the lines that connect a
    // nested group to its parent come from the theme, like everything else on this card.
    "--rqb-border-color": (theme: Theme) => theme.palette.divider,
    "--rqb-background-color": (theme: Theme) => theme.palette.action.hover,
    "--rqb-branch-color": (theme: Theme) => theme.palette.divider,
    "& .MuiButton-contained": {
      backgroundColor: "transparent",
      color: "primary.main",
      boxShadow: "none",
      border: 1,
      borderColor: "primary.main",
      "&:hover": { backgroundColor: "action.hover", boxShadow: "none" },
    },
  },
  rowLimitTextField: {
    marginLeft: 32,
    marginRight: 5,
    width: 300,
  },
  close: {},
  hide: {
    opacity: 0.0,
    marginTop: 75,
    visibility: "hidden",
  },
} as const;
