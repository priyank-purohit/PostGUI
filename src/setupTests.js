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
// turned them into real imports (src/vendor/queryBuilder.js and `downloadjs`), so the
// components now pull in the same libraries the browser does and the stubs are gone.
//
// Batch 4 removed an `ensureRootElement()` call that used to run first. It existed only
// because `components/App.tsx` called `ReactDOM.render(..., #root)` at module scope, so
// merely *importing* the module needed a DOM node to exist. The entry point is now
// src/index.tsx and importing App renders nothing.
installPostgrestMock();

// react-table@6 still uses the legacy lifecycle names, and cannot be fixed from this
// repository -- it leaves with the dependency in batch 6. Its warnings are captured
// rather than printed, and src/App.test.js asserts that `ReactTable2` and
// `ReactTablePagination2` are the *only* components React names. Before batch 4 there
// were ten.
captureLifecycleWarnings();
