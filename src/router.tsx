/**
 * PostGUI's routes.
 *
 * Everything a link needs to say lives here: which database, which table, which query.
 * `App.parseURL` -- five regular expressions run over `window.location.href` inside a
 * constructor -- is gone, and so is the reason it existed.
 *
 * ## Why the shell hangs off the *root* route
 *
 * There are four addresses and one screen. If each address carried its own `component`,
 * moving from `/db/0` to `/db/0/table/actor` would unmount one component and mount
 * another -- and the shell is where the schema, the login session, the column
 * visibility and the pane toggles live, all of which would be thrown away by selecting
 * a table. So the root route renders `Screen`, the four child routes render nothing,
 * and the shell reads the matched path parameters with `useParams({ strict: false })`.
 * The root route never unmounts, which is the property that makes navigation feel like
 * a selection rather than a page load.
 *
 * ## The addresses
 *
 * ```
 * /                                            the configured database, no table
 * /db/$dbIndex                                 a database, no table
 * /db/$dbIndex/table/$table                    a table, plus ?query= &rowLimit= &exactCount=
 * /queryBuilder/db/$dbIndex/table/$table       2019's spelling; redirected to the above
 * $                                            anything else
 * ```
 *
 * `/queryBuilder/...` is what `HistoryPane`'s share button produced before this batch,
 * so it is every link anyone has ever been sent. It redirects rather than duplicating
 * the route, which means an old link *upgrades* itself in the address bar: paste one,
 * and what you can copy back out is the new form.
 *
 * The splat route is deliberate. Without it, an address this application does not have
 * renders TanStack's default "Not Found" card in place of PostGUI, which is a worse
 * answer than the database: the shell renders as normal and `Screen` says what happened
 * in a snackbar.
 */
import {
  createRootRoute,
  createRoute,
  createRouter,
  redirect,
  useNavigate,
  useParams,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import { useCallback, useMemo } from "react";

import { Screen } from "./components/Screen";
import * as lib from "./utils/library";
import {
  parseDbIndex,
  searchFor,
  validateAppSearch,
  type AppSearch,
} from "./utils/appSearch";
import type { HistoryEntry } from "./utils/queryHistory";
import type { Query } from "./utils/queryRules";

/** The canonical path of a table view. Every navigation and every link uses it. */
export const TABLE_PATH = "/db/$dbIndex/table/$table";
/** The canonical path of a database with no table selected. */
export const DB_PATH = "/db/$dbIndex";

const rootRoute = createRootRoute({
  validateSearch: validateAppSearch,
  component: RouteScreen,
});

const indexRoute = createRoute({ getParentRoute: () => rootRoute, path: "/" });

const dbRoute = createRoute({ getParentRoute: () => rootRoute, path: DB_PATH });

const tableRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: TABLE_PATH,
});

/**
 * 2019's share links, redirected.
 *
 * `beforeLoad` rather than a second component: a redirect replaces the entry rather
 * than adding one, so pressing Back from a table reached through an old link goes where
 * the user came from rather than bouncing through `/queryBuilder/...` again.
 */
const legacyTableRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: `/queryBuilder${TABLE_PATH}`,
  beforeLoad: ({ params, search }) => {
    throw redirect({ to: TABLE_PATH, params, search, replace: true });
  },
});

const legacyDbRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: `/queryBuilder${DB_PATH}`,
  beforeLoad: ({ params, search }) => {
    throw redirect({ to: DB_PATH, params, search, replace: true });
  },
});

const legacyRootRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/queryBuilder",
  beforeLoad: ({ search }) => {
    throw redirect({ to: "/", search, replace: true });
  },
});

/** Everything else. `Screen` reports it; see the module comment. */
const catchAllRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "$",
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  dbRoute,
  tableRoute,
  legacyTableRoute,
  legacyDbRoute,
  legacyRootRoute,
  catchAllRoute,
]);

/**
 * A router for this application.
 *
 * Built per mount rather than once at module scope, because the test suite renders
 * `<App/>` several times in one file and a shared router would carry one test's location
 * into the next.
 *
 * `trailingSlash: "preserve"` because `/db/0/table/actor/` is a URL this application has
 * been handing out since 2019 -- every screenshot in batches 5 and 6 is of one -- and
 * rewriting it on load would push a history entry before the user has done anything.
 */
function buildRouter() {
  return createRouter({
    routeTree,
    trailingSlash: "preserve",
  });
}

/** This application's router, as a type. */
export type AppRouter = ReturnType<typeof buildRouter>;

/**
 * Registering the router type is what makes `useParams`, `useSearch` and `navigate`
 * typed rather than `any`.
 *
 * Without this augmentation every one of them falls back to `RegisteredRouter`, which
 * has no routes in it, so `params.table` is `any` and `navigate({ to: "/db/$dbIndex" })`
 * accepts any string at all. That is precisely the class of untyped boundary ADR 0001
 * decision 4 is about -- the `any` arrives from a library's inference rather than from a
 * annotation anybody wrote -- and the `no-unsafe-*` family caught it.
 *
 * Re-measured in batch 10, because the number here said fifteen and was never checked
 * after the file settled: deleting these five lines and running `eslint src/router.tsx`
 * gives **twelve** errors -- 8 `no-unsafe-assignment`, 3 `no-unsafe-member-access`, 1
 * `no-unsafe-argument`. Fewer than it said, and all of them errors rather than warnings
 * now that batch 10 has removed the grace lists.
 */
declare module "@tanstack/react-router" {
  interface Register {
    router: AppRouter;
  }
}

export function createAppRouter(): AppRouter {
  return buildRouter();
}

/** The href of a history entry, for the pane's share button and for navigation. */
export function locationFor(entry: HistoryEntry): {
  to: string;
  params: { dbIndex: string; table: string };
  search: AppSearch;
} {
  return {
    to: TABLE_PATH,
    params: { dbIndex: String(entry.dbIndex), table: entry.table },
    search: searchFor({ query: entry.query }),
  };
}

/**
 * What the shell can do to the address bar.
 *
 * Four verbs, and the interesting part is which of them *push* a history entry.
 * Selecting a table from the schema tree is something the user did and should be
 * undoable with Back, so it pushes -- except when no table was selected yet, which is
 * `DbSchema` opening the first table on load rather than the user choosing it, and
 * pushing there would put an empty screen behind the landing view. Submitting a query
 * pushes, which is what makes Back step through the queries you have run. Changing
 * database replaces nothing and pushes, because it is a choice.
 */
export interface AppNavigation {
  selectTable: (table: string) => void;
  selectDatabase: (dbIndex: number) => void;
  submitQuery: (options: {
    query: Nullable<Query>;
    rowLimit: number;
    exactCount: boolean;
  }) => void;
  openEntry: (entry: HistoryEntry) => void;
  hrefFor: (entry: HistoryEntry) => string;
}

function RouteScreen(): React.ReactElement {
  const params = useParams({ strict: false });
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const router = useRouter();

  const databaseCount = lib.getDatabases().length;
  const dbSegment = params.dbIndex;
  const dbIndex = parseDbIndex(dbSegment, databaseCount);
  const table = params.table ?? "";

  const selectTable = useCallback(
    (next: string) => {
      const target = dbIndex ?? 0;
      /*
       * Selecting the table that is already selected is not a navigation.
       *
       * `DbSchema` re-asserts its selection once the schema has loaded --
       * `handleTableClick(this.state.table, true)` from `parseDbSchema`'s callback, the
       * branch for "there is a pre-selected table" -- which was free when `changeTable`
       * was a `setState` with the same value. It is not free now: every navigation here
       * writes `search: {}`, so re-asserting the table stripped the `?query=` off a
       * shared link a moment after it had loaded. The first version of this batch showed
       * the right 119 rows and then quietly rewrote the address to
       * `/db/0/table/film`, which is the one thing a shareable link must never do.
       */
      if (next === table) {
        return;
      }
      if (next === "") {
        void navigate({
          to: DB_PATH,
          params: { dbIndex: String(target) },
          search: {},
          replace: true,
          resetScroll: false,
        });
        return;
      }
      void navigate({
        to: TABLE_PATH,
        params: { dbIndex: String(target), table: next },
        search: {},
        // Opening the first table of a database is `DbSchema` finishing its own load,
        // not a navigation the user made; replacing keeps it out of Back.
        replace: table === "",
        resetScroll: false,
      });
    },
    [dbIndex, navigate, table],
  );

  const selectDatabase = useCallback(
    (next: number) => {
      void navigate({
        to: DB_PATH,
        params: { dbIndex: String(next) },
        search: {},
        resetScroll: false,
      });
    },
    [navigate],
  );

  const submitQuery = useCallback(
    (options: {
      query: Nullable<Query>;
      rowLimit: number;
      exactCount: boolean;
    }) => {
      void navigate({
        to: TABLE_PATH,
        params: { dbIndex: String(dbIndex ?? 0), table },
        search: searchFor(options),
        resetScroll: false,
      });
    },
    [dbIndex, navigate, table],
  );

  const openEntry = useCallback(
    (entry: HistoryEntry) => {
      void navigate({ ...locationFor(entry), resetScroll: false });
    },
    [navigate],
  );

  const hrefFor = useCallback(
    (entry: HistoryEntry) =>
      `${window.location.origin}${router.buildLocation(locationFor(entry)).href}`,
    [router],
  );

  const navigation = useMemo<AppNavigation>(
    () => ({ selectTable, selectDatabase, submitQuery, openEntry, hrefFor }),
    [selectTable, selectDatabase, submitQuery, openEntry, hrefFor],
  );

  return (
    <Screen
      dbIndex={dbIndex}
      dbSegment={dbSegment}
      table={table}
      unknownAddress={params._splat !== undefined}
      search={search}
      navigation={navigation}
    />
  );
}

export default createAppRouter;
