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
 * value cannot re-trigger it, and `react-hooks/exhaustive-deps` checks the list -- which
 * nothing checked about the guard.
 *
 * Batch 9 made those dependencies the *address*. The effect that reads rows is keyed on
 * `[table, dbSchemaDefinitions, urlQuery, props.rowLimit, preview, exactCount, columns
 * .length, databaseUrl]`, all of which change only when the route does; the effect that
 * seeds the builder is keyed on `[urlQuery, columns]`. Typing in the builder or in the
 * row-limit field touches none of them, which is the property batch 7's arrays were
 * bought to get.
 *
 * `RightPane.test.tsx` pins it. The old guard was pinned by nothing: the only test that
 * fails with `expected 50 to be less than or equal to 4` is `DbSchema.test.tsx`'s, and it
 * renders `DbSchema`, not this component.
 *
 * ## Submit navigates
 *
 * This component does not decide what is on screen; the URL does. `handleSubmit` calls
 * `onSubmit`, which navigates, and the address comes back down as `urlQuery`,
 * `rowLimit`, `preview` and `exactCount`. That is what makes the result of pressing the
 * button something a person can send to somebody else, and what makes the browser's Back
 * button step through the queries that were run.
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
 * still aborts it, which is what pressing Submit again does to a query that is running.
 */
import type React from "react";
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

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
  toSavedQuery,
  type Query,
} from "../utils/queryRules";
import { ChunkPlaceholder } from "./ChunkPlaceholder";
import type { DataTableProps } from "./DataTable";
import RightPaneChips from "./RightPaneChips";
import { SubmitButton } from "./SubmitButton";

/**
 * The two split points, and why they are here rather than at a route.
 *
 * Batch 11 found the bundle at 1,474.18 kB in a single chunk, of which the data grid is
 * ~407 kB (`@mui/x-data-grid` plus its virtualizer and internals) and the query builder
 * ~132 kB (`react-querybuilder`, its core, the Material adapter, and the Redux Toolkit /
 * immer / reselect stack it keeps rule state in). Nothing else in the tree comes close.
 *
 * A route-level split would have bought nothing: batch 9's addresses all resolve to the
 * same three-pane shell, and this pane is inside it on every one of them. So the
 * boundaries go where the weight is, at the two leaves.
 *
 * Both are *visible* on the landing route, which is the point worth being honest about:
 * this does not make the grid appear sooner. What it does is let the shell -- the app
 * bar, the schema tree, the card, the row-limit controls and the Submit button -- parse
 * and paint from a 40%-smaller entry chunk while these two fetch in parallel, instead of
 * waiting behind them. `React.lazy` starts the import on the first render, so the
 * requests go out immediately rather than on demand.
 *
 * The fallbacks reserve height deliberately. A zero-height fallback lets the card
 * collapse and then jump when the chunk lands, which is a worse first paint than a
 * slightly later one.
 */
const QueryBuilderPane = lazy(() => import("./QueryBuilderPane"));
const DataTable = lazy<React.ComponentType<DataTableProps>>(
  () => import("./DataTable")
);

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
   * The query the address bar names, already validated.
   *
   * Batch 9 turned this inside out. It used to be `rulesFromHistoryPane: unknown` -- a
   * raw value handed over by the history pane straight out of `localStorage`, which this
   * component ran through `parseSavedQuery` and then *acknowledged* by calling
   * `changeRules(null)` so it would not be loaded twice. The acknowledgement existed
   * because the query was a message passed between two components. It is not a message
   * now: it is where you are. `Screen` reads it from the route, validates it once, and
   * hands down a `Query` or `null`; loading it twice is meaningless, because the second
   * time it is the same value.
   */
  urlQuery: Nullable<Query>;
  /**
   * How many rows this view asks for.
   *
   * `preview` is the state the URL expresses by saying nothing: a table reached with no
   * `?query=` and no `?rowLimit=` shows ten rows and does not pay for an exact count,
   * which is the ten-row look the application has always given a freshly selected table.
   * Submitting anything -- even an empty builder -- puts a `rowLimit` in the address and
   * ends it.
   */
  rowLimit: number;
  preview: boolean;
  exactCount: boolean;
  isLoggedIn: boolean;
  token: Nullable<string>;
  userName: string;
  publicDBStatus: string;
  /** Navigates to this table with the query, row limit and count the user chose. */
  onSubmit: (
    query: Nullable<Query>,
    rowLimit: number,
    exactCount: boolean
  ) => void;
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
   * own derivation; it belongs here, where the two values are produced, rather than being
   * worked around downstream.
   */
  table: string;
  rows: Array<TableRow>;
  /** How many rows came back. Not `rows.length`: a new row is added to `rows` later. */
  shown: Nullable<number>;
  /** How many rows the query matches in total, or `null` when there is no telling. */
  total: Nullable<number>;
  /** Whether `total` is the planner's estimate rather than a count. */
  totalIsEstimate: boolean;
}

const EMPTY_VIEW: RowsView = {
  table: "",
  rows: [],
  shown: null,
  total: null,
  totalIsEstimate: false,
};

/** A message and how long to leave it up. */
interface SnackBarMessage {
  text: string;
  durationMs: number;
}

/**
 * What the grid and the chips show for an answer.
 *
 * The total is what follows the slash in `Content-Range` (`0-9/200`). It is ignored when
 * nothing came back: PostgREST's estimate is never below 1, so an empty answer arrives as
 * a range of `*` out of 1, which is not worth repeating to anybody.
 */
function viewOf(request: RowRequest, result: RowsResult): RowsView {
  const total = /\/(\d+)$/.exec(result.contentRange ?? "")?.[1];
  return {
    table: request.table,
    rows: result.rows,
    shown: result.rows.length,
    total:
      total === undefined || result.rows.length === 0 ? null : Number(total),
    totalIsEstimate: !request.exactCount,
  };
}

interface RowRequest {
  url: string;
  /** The table the URL addresses. Travels with the rows -- see `RowsView.table`. */
  table: string;
  /**
   * Whether to ask PostgREST for an exact total.
   *
   * Carried on the request rather than read out of component state inside `mutationFn`,
   * which is what it used to be. A ten-row preview must not pay for a count even when
   * the checkbox is on, and that is a property of *this* request, not of the component
   * at the moment the response lands.
   */
  exactCount: boolean;
}

export function RightPane(props: RightPaneProps): React.ReactElement {
  const {
    columns,
    dbIndex,
    dbSchemaDefinitions,
    exactCount,
    isLoggedIn,
    leftPaneVisibility,
    onSubmit,
    preview,
    table,
    token,
    urlQuery,
  } = props;

  /**
   * The builder's working copy of the query.
   *
   * It starts empty even when the address carries one, and the effect below fills it in
   * once the table's columns are known. Seeding it from `urlQuery` directly would skip
   * that check, and a rule naming a column the field list does not have makes MUI log
   * "You have provided an out-of-range value" -- on the very first render of a shared
   * link, which is the one render that has to be clean.
   */
  const [query, setQuery] = useState<Query>(EMPTY_QUERY);
  const [rowLimit, setRowLimit] = useState<number>(
    Math.min(props.rowLimit, MAX_ROWS_IN_OUTPUT) || 25000
  );
  const [exactRowCount, setExactRowCount] = useState<boolean>(exactCount);
  const [url, setUrl] = useState<string>("");
  const [view, setView] = useState<RowsView>(EMPTY_VIEW);
  const [snackBar, setSnackBar] = useState<Nullable<SnackBarMessage>>(null);

  const databaseUrl = lib.getDbConfig(dbIndex, "url") ?? "";

  /**
   * The URL of the most recently *issued* row request, so that a response from an older
   * one can be thrown away.
   *
   * **This is a real race and `e2e/edit.spec.ts` found it**, reproducibly about one run in
   * six. Two requests can be in flight for the same table at once, by design: the effect
   * below falls back to a ten-row preview while `columns` is still empty, because
   * composing a filter against columns nothing has verified is worse than showing
   * something. When the columns arrive the effect runs again and issues the real query.
   *
   * A `useMutation` does not cancel its predecessor, and nothing ordered the two. Logging
   * in is what makes it visible: the OpenAPI document is keyed on the token, so a login
   * refetches the schema, the effect re-runs, and a second preview goes out. If that
   * preview lands after the query, its ten unfiltered rows replace the query's results --
   * **while the address bar still says the query**. Right link, wrong rows, which is the
   * mirror image of the bug batch 9's `selectTable` guard fixed.
   *
   * A ref rather than a dependency: this is not something a render reads, it is a fact
   * about which request is current, and it is written in the same statement that issues
   * one. `RowsView.table` already guards the analogous mistake one level up (rows from
   * the table you just left); this guards rows from the request you just replaced.
   */
  const latestRequestUrl = useRef("");

  const rowsRequest = useMutation({
    mutationFn: (request: RowRequest): Promise<RowsResult> =>
      queryRows(request.url, {
        exactCount: request.exactCount,
        token: isLoggedIn ? token : null,
      }),
    onSuccess: (result: RowsResult, request: RowRequest) => {
      if (request.url !== latestRequestUrl.current) {
        return;
      }
      setView(viewOf(request, result));
    },
    onError: (error: unknown, request: RowRequest) => {
      // Given up because Submit was pressed again. That is not a failure.
      if (isCancellation(error)) {
        return;
      }
      // A superseded request's failure is not this view's failure either.
      if (request.url !== latestRequestUrl.current) {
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
      requestStatus === "error" ? STATUS_RESET_MS * 4 : STATUS_RESET_MS
    );
    return () => {
      clearTimeout(timer);
    };
  }, [requestStatus, resetRowsRequest]);

  /**
   * The whole of "what is on screen", derived from the address.
   *
   * This is where the four `this.state.x !== this.props.x` comparisons of the 2019
   * `componentDidUpdate` ended up, and then where batch 7's two effects were merged back
   * into one. It runs when -- and only when -- the address changes: a different table,
   * a different database, a different `?query=`, a different `?rowLimit=`. Typing in the
   * builder or in the row-limit field changes none of those, which is the property batch
   * 7's dependency arrays were bought to get and this keeps.
   *
   * Two gates decide whether a request goes out at all.
   *
   * **The schema has to have arrived.** `dbSchemaDefinitions` is the list of tables this
   * database has, and asking for a table it does not have gets a 404 that PostGUI would
   * then have to explain as something other than "the server is down". Waiting costs
   * nothing -- the OpenAPI document is the same TanStack query `DbSchema` is already
   * reading, so it is usually in the cache before this component renders -- and it
   * turns a link to a table that has been renamed into a sentence (`Screen` says it)
   * rather than a network error.
   *
   * **A query has to be one this table can answer.** `Screen` has already refused a
   * query naming columns this table does not have, and `columns` is the same list it
   * checked against; the check here is for the window before the columns arrive, during
   * which running the query would mean composing a filter whose fields nothing has
   * verified. The preview runs in that window, so the grid is never blank waiting.
   */
  useEffect(() => {
    setView(EMPTY_VIEW);

    if (table === "" || dbSchemaDefinitions === null) {
      setUrl("");
      return;
    }
    if (!(table in dbSchemaDefinitions)) {
      // A table this database does not have. `Screen` says so; there is nothing to ask.
      setUrl("");
      return;
    }

    const filter = urlQuery === null ? null : buildFilterParam(urlQuery);
    const wantsPreview = preview || (urlQuery !== null && columns.length === 0);
    const limit = wantsPreview ? 10 : props.rowLimit;
    // The name is encoded because a `#` in it ends the URL, and a `?` starts the query
    // early: `part#old` was read as `part`, whose rows appeared under the wrong heading.
    const tableUrl = `${databaseUrl}/${encodeURIComponent(table)}`;
    const target =
      filter === null || wantsPreview
        ? `${tableUrl}?limit=${String(limit)}`
        : `${tableUrl}?${filter}&limit=${String(limit)}`;

    setUrl(target);
    latestRequestUrl.current = target;
    requestRows({
      url: target,
      table,
      exactCount: wantsPreview ? false : exactCount,
    });
  }, [
    columns.length,
    databaseUrl,
    dbSchemaDefinitions,
    exactCount,
    preview,
    props.rowLimit,
    requestRows,
    table,
    urlQuery,
  ]);

  /**
   * The builder shows the address's query, once the table's columns are known.
   *
   * Waiting for the columns is the 2019 rule, kept for the 2019 reason plus one this
   * batch adds. `getQueryFields` builds the field list from the columns, and
   * react-querybuilder renders a rule's field as a MUI `Select` whose value must be one
   * of them -- hand it a rule naming a column that is not in the list and MUI logs "You
   * have provided an out-of-range value". The console budget for this project is zero.
   *
   * Comparing before setting keeps Submit from remounting the rule rows underneath the
   * user: submitting navigates, which brings the same query back through the URL, and
   * `toSavedQuery` has stripped the builder's internal UUIDs from it on the way. Setting
   * it unconditionally would give every rule a new React key for no visible reason.
   *
   * **It happens once for each address**, and `shownAddress` is what remembers that. The
   * columns also arrive again when nothing has moved: logging in or out reads the schema
   * again, and until 2.0.1 that emptied the builder of every rule not yet run.
   */
  const shownAddress =
    useRef<Nullable<Pick<RightPaneProps, "dbIndex" | "table" | "urlQuery">>>(
      null
    );
  useEffect(() => {
    const fits = (candidate: Query): boolean =>
      fieldNamesIn(candidate).every((name) => columns.includes(name));

    const shown = shownAddress.current;
    if (
      shown?.dbIndex === dbIndex &&
      shown.table === table &&
      shown.urlQuery === urlQuery
    ) {
      // Only a rule on a column that is gone has to go, because the builder cannot show it.
      if (columns.length > 0) {
        setQuery((current) =>
          fits(current) ? current : (urlQuery ?? EMPTY_QUERY)
        );
      }
      return;
    }

    if (urlQuery !== null && !fits(urlQuery)) {
      return;
    }
    shownAddress.current = { dbIndex, table, urlQuery };
    setQuery((current) =>
      urlQuery === null
        ? EMPTY_QUERY
        : JSON.stringify(toSavedQuery(current)) === JSON.stringify(urlQuery)
          ? current
          : urlQuery
    );
  }, [columns, dbIndex, table, urlQuery]);

  /**
   * The two Option controls follow the address, but only when the address speaks.
   *
   * `preview` is the URL saying nothing about either of them -- a table opened from the
   * schema tree -- and a row limit the user typed should survive that, exactly as it did
   * when it was component state initialised once from `parseURL`. A submitted query, a
   * bookmark, a history item or a press of Back all carry both values, and then they win:
   * that is what makes Back restore the view rather than the query alone.
   */
  useEffect(() => {
    if (!preview) {
      setRowLimit(Math.min(props.rowLimit, MAX_ROWS_IN_OUTPUT));
      setExactRowCount(exactCount);
    }
  }, [preview, props.rowLimit, exactCount]);

  /**
   * Re-reads the rows on screen. `DataTable` calls it once every write in a Submit has
   * settled -- batch 4a's Finding 3b, which is why invalidating comes first: the cache
   * key is the request, so without it the re-read could be served the entry the write just
   * made wrong.
   */
  const refreshRows = useCallback(() => {
    if (url === "") {
      return;
    }
    void invalidateRowQueries().then(() => {
      // Same URL, so this does not supersede anything -- but it re-asserts which request
      // is current, in case a stale one is still in flight. See `latestRequestUrl`.
      latestRequestUrl.current = url;
      requestRows({ url, table, exactCount: exactRowCount });
    });
  }, [exactRowCount, requestRows, table, url]);

  /**
   * Submit navigates. That is the whole batch, in one function.
   *
   * It used to compose a PostgREST URL, stash it in state, push it onto the history
   * pane's list through two parent callbacks, and fire the request itself. Now it puts
   * the query in the address bar and the effect above does the rest -- which is what
   * makes the result of pressing this button something a person can send to somebody
   * else, and what makes the browser's Back button step through the queries you ran.
   *
   * An incomplete query is not an error; it is a query with no filters, exactly as
   * jQuery-QueryBuilder's `getRules()` returning `null` was. The snackbar is verbatim
   * from that path.
   *
   * **A query that is in the address already is read again from here**, because navigating to
   * where you are changes nothing and the effect above would not run. Whatever is still on
   * its way is given up first, or the new request would be handed the old one's answer. That
   * used to happen in a click handler around the button, *after* this one, so a second press
   * stopped the query and nothing took its place.
   */
  const handleSubmit = useCallback(() => {
    const complete = buildFilterParam(query) !== null;
    if (!complete) {
      setSnackBar({ text: "Incomplete query", durationMs: 2500 });
    }
    const chosen = complete ? toSavedQuery(query) : null;
    const alreadyThere =
      !preview &&
      rowLimit === props.rowLimit &&
      exactRowCount === exactCount &&
      JSON.stringify(chosen) === JSON.stringify(urlQuery);

    void cancelRowQueries().then(() => {
      if (alreadyThere) {
        refreshRows();
      }
    });
    onSubmit(chosen, rowLimit, exactRowCount);
  }, [
    exactCount,
    exactRowCount,
    onSubmit,
    preview,
    props.rowLimit,
    query,
    refreshRows,
    rowLimit,
    urlQuery,
  ]);

  /** Lets `NewRow` put a row it has just POSTed at the top of the grid. */
  const insertNewRow = useCallback((inserted: Array<TableRow>) => {
    const row = inserted[0];
    if (row === undefined) {
      return;
    }
    // A new array, not a splice into the old one. The 2019 version mutated `state.rawData`
    // in place and re-rendered with the same object, which is the bug batch 6 had to work
    // around in the grid's derivation.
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
    []
  );

  const increaseRowLimit = useCallback(() => {
    setRowLimit(MAX_ROWS_IN_OUTPUT);
  }, []);

  const fields = useMemo(
    () => lib.getQueryFields(dbIndex, table, columns, dbSchemaDefinitions),
    [dbIndex, table, columns, dbSchemaDefinitions]
  );

  const tableDisplayName =
    lib.getTableConfig(dbIndex, table, "rename") ?? table;
  const tableDescription =
    lib.getTableConfig(dbIndex, table, "description") ?? "";

  /**
   * Whether the table's columns are known, and with them the address of its rows.
   *
   * The page is drawn before the database has said so, and the answer empties the builder
   * and starts the batch window again. What would be lost by that waits for it.
   */
  const ready = url !== "" && columns.length > 0;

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
    // `<main>` rather than `<div>`: see the note in LeftPane.tsx. Block-level either way,
    // so nothing about the layout moves.
    <main style={styleSheet.middlePaperSection}>
      <Paper style={paperStyle} elevation={5}>
        <CardHeader title={tableDisplayName} subheader={tableDescription} />

        {/*
          `component="h2"` on the section titles. MUI maps `subtitle1` to `<h6>`, so
          before batch 11 the document's entire outline was a flat run of h6s under no h1
          at all.
        */}
        <Typography
          variant="subtitle1"
          component="h2"
          style={styleSheet.cardMarginLeftTop}
        >
          Query Builder
        </Typography>
        <Box id="query-builder" sx={styleSheet.queryBuilder}>
          <Suspense
            fallback={<ChunkPlaceholder height={96} label="query builder" />}
          >
            <QueryBuilderPane
              fields={fields}
              query={query}
              onQueryChange={setQuery}
              disabled={!ready}
            />
          </Suspense>
        </Box>

        <Typography
          variant="body1"
          component="h2"
          style={styleSheet.cardMarginLeftTop}
        >
          Options
        </Typography>

        <Grid container spacing={10} sx={{ alignItems: "center" }}>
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
            <div title="Run Query">
              <SubmitButton
                getRules={handleSubmit}
                loading={requestStatus === "pending"}
                success={
                  requestStatus === "success" || requestStatus === "error"
                }
                error={requestStatus === "error"}
              />
            </div>
          </Grid>
        </Grid>

        <Typography
          variant="subtitle1"
          component="h2"
          style={styleSheet.cardMarginLeftTop}
        >
          Query Results
        </Typography>

        <RightPaneChips
          rows={view.table === table ? view.shown : null}
          totalRows={view.table === table ? view.total : null}
          totalIsEstimate={view.totalIsEstimate}
          rowLimit={rowLimit}
          maxRows={MAX_ROWS_IN_OUTPUT}
          increaseRowLimit={increaseRowLimit}
        />

        <div style={styleSheet.cardMarginLeftRightTop}>
          <Suspense
            fallback={<ChunkPlaceholder height={400} label="results table" />}
          >
            <DataTable
              {...props}
              table={table}
              columns={
                props.visibleColumns.length > 0 ? props.visibleColumns : columns
              }
              allColumns={columns}
              data={shownRows}
              columnFields={fields}
              url={url}
              ready={ready}
              rowsLoaded={view.table === table}
              // The batch download counts on these. An empty answer is a count too, of 0.
              totalRows={
                view.table !== table ? null : view.shown === 0 ? 0 : view.total
              }
              totalIsEstimate={view.totalIsEstimate && view.shown !== 0}
              insertNewRow={insertNewRow}
              refreshRows={refreshRows}
              noDataText={noDataText}
            />
          </Suspense>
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
    </main>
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
      // MUI fills a disabled one with grey, which would flash each time a page opens.
      "&.Mui-disabled": {
        backgroundColor: "transparent",
        borderColor: "action.disabled",
      },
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
