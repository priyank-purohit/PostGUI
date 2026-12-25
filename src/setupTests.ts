/**
 * Global test setup, named by `test.setupFiles` in vite.config.ts. It runs before any
 * test module is evaluated.
 */
import { captureLifecycleWarnings } from "./testUtils/lifecycleWarnings";
import { installPostgrestMock } from "./testUtils/postgrest";

// Batch 2 needed an `axiosCancel(axios)` call here, because DbSchema.js called
// axios.cancelAll() on unmount while the only place axios-cancel was ever installed was
// RightPane.js's module scope -- so rendering DbSchema on its own threw. Batch 3 removed
// axios and axios-cancel entirely (src/api/client.ts uses fetch + AbortController), and
// that load-order coupling went with them.
//
// Batch 1 also had to stub `window.$` and `window.download` here, because
// public/index.html supplied them as <script> globals that no module declared. Batch 2
// turned them into real imports (a `src/vendor/` shim around jQuery-QueryBuilder, and
// `downloadjs`), so the components pulled in the same libraries the browser did and the
// stubs went away. Batch 7 deleted the query builder and jQuery with it, so `window.$`
// is not a thing this application has at all any more.
//
// Batch 4 removed an `ensureRootElement()` call that used to run first. It existed only
// because `components/App.tsx` called `ReactDOM.render(..., #root)` at module scope, so
// merely *importing* the module needed a DOM node to exist. The entry point is now
// src/index.tsx and importing App renders nothing.
installPostgrestMock();

// jsdom implements no scrolling at all: `window.scrollTo` throws
// `Error: Not implemented: window.scrollTo` through jsdom's virtual console. Batch 9's
// router calls it once, on the initial render, before any navigation has happened --
// every navigation this application makes passes `resetScroll: false`, because a submit
// that yanks the page to the top takes the results the user just asked for off screen.
// This is a gap in the test environment rather than anything about the application, so
// it is stubbed here rather than worked around in `src/router.tsx`.
window.scrollTo = () => undefined;

// React's legacy-lifecycle warnings are captured rather than printed, and
// src/App.test.tsx asserts that React names *no* component in them. Before batch 4 it
// named ten; batch 4 converted the eight application components and batch 6 removed
// react-table@6, which owned the last two (`ReactTable2` and `ReactTablePagination2`)
// and could not be fixed from this repository. The capture stays because an empty list
// is only meaningful if something is still watching for a non-empty one.
captureLifecycleWarnings();
