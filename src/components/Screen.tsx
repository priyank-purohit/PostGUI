/**
 * The three-pane shell: navigation bar, schema tree, query builder and results.
 *
 * This is `App.tsx`'s `Layout` class with the routing taken out of it. What is left is
 * the state that genuinely belongs to the screen rather than to the address -- the
 * database schema, the login session, which columns are visible, whether the panes are
 * open -- and the wiring that hands it to the four components below.
 *
 * ## What moved to the URL, and what did not
 *
 * `dbIndex`, `table`, the submitted query, the row limit and the exact-count flag are
 * route state now: they arrive as props from `src/router.tsx` and they change by
 * navigating. Everything else is `useState` here, because it is not worth a link.
 *
 * **Sort and page are deliberately not in the URL**, and the reason is not that they
 * would be hard. `DataTable` renders `<DataGrid key={table}>`, which batch 6 added for
 * two reasons -- selecting a table replaces `columns`, replaces `rows` and flips
 * `checkboxSelection` in one render, which makes the grid log about a missing `colDef`;
 * and a sort model naming the previous table's columns has to be dropped. A remount
 * discards uncontrolled grid state by design. Putting sort and page in the search
 * params would mean either fighting that (controlled `sortModel`/`paginationModel` that
 * survive the remount, which undoes batch 6's reset-on-table-change) or leaving them to
 * be silently discarded by it, which is the failure the brief warns about. Neither is
 * worth it, and there is a third reason that settles it: route history *is* the query
 * history now, and every sort click and page step would become an entry in it. What a
 * link is for here is the query. Nothing this batch puts in the URL is owned by the
 * grid, so the remount discards none of it.
 */
import { useCallback, useEffect, useMemo, useState } from "react";

import Snackbar from "@mui/material/Snackbar";

import type { OpenApiDefinitions, PrimaryKeyEntry } from "../api/schemas";
import { INITIAL_ROW_LIMIT } from "../data/constants";
import type { AppNavigation } from "../router";
import { readAppSearch, type AppSearch } from "../utils/appSearch";
import * as lib from "../utils/library";
import type { HistoryEntry } from "../utils/queryHistory";
import {
  fieldNamesIn,
  parseSavedQueryJson,
  type Query,
} from "../utils/queryRules";
import Auth, { type UserDetails } from "./Auth";
import HistoryPane from "./HistoryPane";
import { LeftPane } from "./LeftPane";
import Navigation from "./Navigation";
import { RightPane } from "./RightPane";

export interface ScreenProps {
  /** The database the address names, or `null` if it names one that is not configured. */
  dbIndex: Nullable<number>;
  /** What the address actually said, so a wrong one can be quoted back. */
  dbSegment: string | undefined;
  table: string;
  /** The unmatched path, when the address is one this application does not have. */
  unknownAddress: boolean;
  search: AppSearch;
  navigation: AppNavigation;
}

/** The session, as four fields that always change together. */
interface Session {
  userName: string;
  token: Nullable<string>;
  isLoggedIn: boolean;
  loginError: Nullable<string>;
}

/**
 * Module constants, not fresh literals.
 *
 * Every one of these is passed to a `useState` setter from an effect that also runs on
 * mount. React bails out of a re-render when the next state is `Object.is`-equal to the
 * current one, so a shared constant makes "reset this on a database change" free on the
 * first render -- and, more importantly, keeps `columns`' identity stable, which is what
 * `RightPane`'s dependency arrays are keyed on.
 */
const LOGGED_OUT: Session = {
  userName: "Unknown username",
  token: null,
  isLoggedIn: false,
  loginError: null,
};
const NO_COLUMNS: Array<string> = [];

function sessionFrom(details: UserDetails): Session {
  return details.isLoggedIn
    ? {
        userName: details.name,
        token: details.jwtToken,
        isLoggedIn: true,
        loginError: null,
      }
    : { ...LOGGED_OUT, loginError: details.error };
}

export function Screen(props: ScreenProps): React.ReactElement {
  const { dbIndex, dbSegment, navigation, search, table, unknownAddress } =
    props;

  const databases = lib.getDatabases();
  /** The database actually in use. A link naming an unconfigured one is reported below. */
  const activeDb = dbIndex ?? 0;

  const [columns, setColumns] = useState<Array<string>>(NO_COLUMNS);
  const [visibleColumns, setVisibleColumns] =
    useState<Array<string>>(NO_COLUMNS);
  const [searchTerm, setSearchTerm] = useState<string>("");
  const [dbSchemaDefinitions, setDbSchemaDefinitions] =
    useState<Nullable<OpenApiDefinitions>>(null);
  const [dbPkInfo, setDbPkInfo] =
    useState<Nullable<Array<PrimaryKeyEntry>>>(null);
  const [leftPaneVisibility, setLeftPaneVisibility] = useState<boolean>(true);
  const [historyPaneVisibility, setHistoryPaneVisibility] =
    useState<boolean>(false);
  const [session, setSession] = useState<Session>(LOGGED_OUT);
  /**
   * The last thing this address could not do, latched.
   *
   * Latched rather than derived straight from the address, because some of these
   * notices are about an address that then corrects itself: `/totally/made/up` renders
   * the shell, `DbSchema` opens the first table, and the router replaces the address
   * with `/db/0/table/film` about a second later. A message that disappears when the
   * problem is worked around is a message nobody reads. It clears on dismissal, or on
   * its own after twelve seconds.
   */
  const [shownNotice, setShownNotice] = useState<Nullable<string>>(null);

  /**
   * The credential holder, one per screen.
   *
   * It was a module-level `let auth: Nullable<Auth> = null` assigned from `App`'s
   * constructor, which meant two mounted copies of the application shared one session --
   * invisible in a browser, and exactly what `StrictMode` and the test suite do.
   *
   * Batch 9 made it a lazily-initialised ref (`useRef(null)` plus
   * `authRef.current ??= new Auth(activeDb)`), which is the workaround React's own
   * `useRef` documentation offers for "avoid recreating the ref contents". Batch 10's
   * React Compiler rejects it -- *Cannot access refs during render* -- and it is right:
   * reading `.current` in a render body is the pattern that makes a component not
   * re-render when the thing it read changes. `useState` with a lazy initialiser is the
   * other half of the same page of the docs and has none of that: the value is created
   * once, on the first render, and its identity is stable for the life of the component,
   * which is what the dependency arrays below need. `Auth`'s constructor assigns one
   * field and does nothing else, so StrictMode's double-invoked initialiser costs one
   * discarded object and no behaviour.
   *
   * `activeDb` is read once here, as it was by the ref. The effect below calls
   * `auth.setDb(activeDb)` whenever it changes.
   */
  const [auth] = useState<Auth>(() => new Auth(activeDb));

  const applySession = useCallback((details: UserDetails) => {
    setSession(sessionFrom(details));
  }, []);

  /**
   * A database change resets everything derived from the schema, then tries the stored
   * credentials against the new server.
   *
   * On mount this is a no-op in every branch: `NO_COLUMNS`, `null` and `LOGGED_OUT` are
   * the initial values, so React bails out rather than re-rendering. The one thing it
   * does do on mount is the login attempt, which is where `componentDidMount`'s
   * `auth.getUserDetails()` went.
   */
  useEffect(() => {
    let current = true;
    auth.setDb(activeDb);
    setColumns(NO_COLUMNS);
    setVisibleColumns(NO_COLUMNS);
    setDbSchemaDefinitions(null);
    setDbPkInfo(null);
    setSession(LOGGED_OUT);
    void auth.getUserDetails().then((details) => {
      if (current) {
        applySession(details);
      }
    });
    return () => {
      current = false;
    };
  }, [activeDb, applySession, auth]);

  const setUserEmailPassword = useCallback(
    (email: string, password: string) => {
      auth.setCredentials(email, password);
      void auth.getUserDetails().then(applySession);
    },
    [applySession, auth]
  );

  const handleLogoutClick = useCallback(() => {
    auth.logout();
    setSession(LOGGED_OUT);
  }, [auth]);

  // ---------------------------------------------------------------------------------
  // What the address says
  // ---------------------------------------------------------------------------------

  /**
   * The `?query=` parameter, as a string, so that everything downstream can be keyed on
   * a value React can compare.
   *
   * TanStack Router hands back the parsed JSON, and an object's identity is not
   * something a dependency array can use: the query would look new on every render and
   * the effect that runs it would never stop. Serialising it once here is what makes
   * "the URL's query changed" a real, cheap test.
   */
  const queryJson = useMemo(
    () => (search.query === undefined ? null : JSON.stringify(search.query)),
    [search.query]
  );

  /** The link's query, or `null` if it carried none or carried something that is not one. */
  const linkQuery = useMemo(
    () => (queryJson === null ? null : parseSavedQueryJson(queryJson)),
    [queryJson]
  );

  const publicDBStatus =
    lib.getDbConfig(activeDb, "publicDbAcessType") ?? "read";

  /**
   * The row limit and the count flag, read.
   *
   * Reading happens here rather than in the router's `validateSearch`, because what that
   * function returns is what TanStack Router writes back into the address bar -- see the
   * comment on `AppSearch`. Memoised on the two raw values so `unreadable` has a stable
   * identity for the `notice` below.
   */
  const rawRowLimit = search.rowLimit;
  const rawExactCount = search.exactCount;
  const read = useMemo(
    () => readAppSearch({ rowLimit: rawRowLimit, exactCount: rawExactCount }),
    [rawRowLimit, rawExactCount]
  );
  const rowLimit = read.rowLimit ?? INITIAL_ROW_LIMIT;
  const exactCount = read.exactCount ?? false;

  /**
   * A private database does not run a shared query until somebody has logged in.
   *
   * The 2019 rule, kept: `componentDidMount` loaded `rulesFromURL` only when the
   * database was not private, and `setUserEmailPassword` loaded it after a successful
   * login if it was. Here it falls out of one boolean -- when `isLoggedIn` flips, this
   * recomputes and the query runs.
   */
  const queryAllowed = publicDBStatus !== "private" || session.isLoggedIn;

  /** Columns the link's query filters on that this table does not have. */
  const missingColumns = useMemo(() => {
    if (linkQuery === null || columns.length === 0) {
      return NO_COLUMNS;
    }
    const missing = fieldNamesIn(linkQuery).filter(
      (name) => !columns.includes(name)
    );
    return missing.length === 0 ? NO_COLUMNS : Array.from(new Set(missing));
  }, [linkQuery, columns]);

  /** The query `RightPane` should actually load and run. */
  const urlQuery: Nullable<Query> =
    queryAllowed && missingColumns.length === 0 ? linkQuery : null;

  const tableKnown =
    dbSchemaDefinitions === null ? null : table in dbSchemaDefinitions;

  /**
   * One sentence about everything wrong with this address, or `null`.
   *
   * Batch 3's thesis is that a well-formed-but-wrong answer must be distinguishable
   * from a missing one. The same applies to a link: `?query=` absent and `?query=`
   * unreadable are different situations, and only one of them is worth telling someone
   * about. Every clause below is a thing a link can say that this deployment cannot
   * honour, and each is named rather than silently dropped.
   */
  const currentNotice = useMemo(() => {
    const problems: Array<string> = [];

    if (unknownAddress) {
      problems.push("PostGUI has no page at that address.");
    }
    if (dbIndex === null && dbSegment !== undefined) {
      problems.push(
        `This link names database ${dbSegment}, and this deployment has ${String(
          databases.length
        )}.`
      );
    }
    for (const name of read.unreadable) {
      problems.push(`PostGUI could not read \`${name}\` in this link.`);
    }
    if (search.query !== undefined && linkQuery === null) {
      problems.push(
        "This link's saved query could not be read, so the query builder is empty."
      );
    }
    if (tableKnown === false && table !== "") {
      problems.push(`This database has no table called \`${table}\`.`);
    }
    if (missingColumns.length > 0) {
      problems.push(
        `This link's query filters on ${missingColumns
          .map((name) => `\`${name}\``)
          .join(", ")}, which \`${table}\` does not have.`
      );
    }
    return problems.length === 0 ? null : problems.join(" ");
  }, [
    databases.length,
    dbIndex,
    dbSegment,
    linkQuery,
    missingColumns,
    read.unreadable,
    search.query,
    table,
    tableKnown,
    unknownAddress,
  ]);

  useEffect(() => {
    if (currentNotice !== null) {
      setShownNotice(currentNotice);
    }
  }, [currentNotice]);

  const dismissNotice = useCallback(() => {
    setShownNotice(null);
  }, []);

  const dismissLoginError = useCallback(() => {
    setSession((current) => ({ ...current, loginError: null }));
  }, []);

  // ---------------------------------------------------------------------------------
  // Navigation
  // ---------------------------------------------------------------------------------

  const { selectTable, selectDatabase, submitQuery, openEntry, hrefFor } =
    navigation;

  /**
   * The ten-row look a table gets when the address asks for nothing else.
   *
   * It is the state the URL expresses by *silence*, which is why it is computed here
   * rather than carried as a parameter: `/db/0/table/film` is "show me this table", and
   * `/db/0/table/film?rowLimit=25000` is "show me 25,000 rows of it". A link whose query
   * could not be read falls back to the preview rather than to 25,000 unfiltered rows --
   * a broken link should cost the recipient less than a working one, not more.
   */
  const preview = urlQuery === null && read.rowLimit === null;

  const handleSubmit = useCallback(
    (query: Nullable<Query>, limit: number, exact: boolean) => {
      submitQuery({ query, rowLimit: limit, exactCount: exact });
    },
    [submitQuery]
  );

  /**
   * The route as a history entry, or `null` when there is no table to record.
   *
   * Memoised on the values it is made of, because `HistoryPane` records it from an
   * effect keyed on its identity -- a fresh object per render would append the same
   * visit forever. `urlQuery` can be a dependency because it is either `null` or
   * `linkQuery`, which is itself memoised on the *serialised* query; that is what
   * `queryJson` is for.
   */
  const currentEntry = useMemo<Nullable<HistoryEntry>>(
    () =>
      table === "" || tableKnown !== true
        ? null
        : { dbIndex: activeDb, table, query: urlQuery },
    [activeDb, table, tableKnown, urlQuery]
  );

  const toggleLeftPane = useCallback(() => {
    setLeftPaneVisibility((open) => !open);
  }, []);
  const toggleHistoryPane = useCallback(() => {
    setHistoryPaneVisibility((open) => !open);
  }, []);
  const closeHistoryPane = useCallback(() => {
    setHistoryPaneVisibility(false);
  }, []);

  return (
    <>
      <Navigation
        dbIndex={activeDb}
        table={table}
        isLoggedIn={session.isLoggedIn}
        leftPaneVisibility={leftPaneVisibility}
        searchTerm={searchTerm}
        changeSearchTerm={setSearchTerm}
        toggleLeftPane={toggleLeftPane}
        toggleHistoryPane={toggleHistoryPane}
        setUserEmailPassword={setUserEmailPassword}
        publicDBStatus={publicDBStatus}
        handleLogoutClick={handleLogoutClick}
      />

      <div className="bodyDiv">
        <LeftPane
          dbIndex={activeDb}
          table={table}
          searchTerm={searchTerm}
          token={session.token}
          leftPaneVisibility={leftPaneVisibility}
          changeSearchTerm={setSearchTerm}
          changeDbIndex={selectDatabase}
          changeTable={selectTable}
          changeColumns={setColumns}
          changeDbSchemaDefinitions={setDbSchemaDefinitions}
          changeDbPkInfo={setDbPkInfo}
          changeVisibleColumns={setVisibleColumns}
          publicDBStatus={publicDBStatus}
        />
        <RightPane
          dbIndex={activeDb}
          table={table}
          columns={columns}
          visibleColumns={visibleColumns}
          leftPaneVisibility={leftPaneVisibility}
          dbSchemaDefinitions={dbSchemaDefinitions}
          dbPkInfo={dbPkInfo}
          urlQuery={urlQuery}
          rowLimit={rowLimit}
          preview={preview}
          exactCount={exactCount}
          isLoggedIn={session.isLoggedIn}
          token={session.token}
          userName={session.userName}
          publicDBStatus={publicDBStatus}
          onSubmit={handleSubmit}
        />
        <HistoryPane
          dbIndex={activeDb}
          open={historyPaneVisibility}
          current={currentEntry}
          onClose={closeHistoryPane}
          onOpen={openEntry}
          hrefFor={hrefFor}
        />
      </div>

      {/*
        What this link could not do, said out loud. Before batch 9 the answer to every
        one of these was silence: `parseURL` dropped a malformed `?query=`, bounced an
        out-of-range `/db/9/` to database 0, and read `exactCount=true` as false, and the
        only way to find out was that the results were not the ones the sender saw.
      */}
      <Snackbar
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
        open={shownNotice !== null}
        onClose={dismissNotice}
        autoHideDuration={12000}
        message={<span id="address-notice">{shownNotice}</span>}
        slotProps={{ content: { "aria-describedby": "address-notice" } }}
      />

      {/*
        Bug 1's user-visible half. A failed login says why -- wrong password,
        unreachable server, or a login() whose response carries no usable tokenExpiry --
        instead of leaving the UI looking logged out for no stated reason.
      */}
      <Snackbar
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
        open={session.loginError !== null}
        onClose={dismissLoginError}
        autoHideDuration={12000}
        message={<span id="login-error-message">{session.loginError}</span>}
        slotProps={{ content: { "aria-describedby": "login-error-message" } }}
      />
    </>
  );
}

export default Screen;
