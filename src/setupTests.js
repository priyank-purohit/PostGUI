/**
 * Global test setup, named by `test.setupFiles` in vite.config.ts.
 *
 * It runs before any test module is evaluated, which matters: `components/App.tsx`
 * renders itself into `#root` at import time, so the element has to exist first.
 */
import axios from "axios";
import axiosCancel from "axios-cancel";

import { ensureRootElement, installPostgrestMock } from "./testUtils/postgrest";

// DbSchema.js calls axios.cancelAll() on unmount, but the only place axios-cancel is
// ever installed is RightPane.js module scope -- so DbSchema silently depends on
// RightPane having been imported first. Rendering DbSchema on its own throws without
// this line. (Load-order coupling worth untangling when these components are rewritten.)
axiosCancel(axios, { debug: false });

// Batch 1 also had to stub `window.$` and `window.download` here, because
// public/index.html supplied them as <script> globals that no module declared. Batch 2
// turned them into real imports (src/vendor/queryBuilder.js and `downloadjs`), so the
// components now pull in the same libraries the browser does and the stubs are gone.
ensureRootElement();
installPostgrestMock(axios);

// react-table@6 and the 2019-era class components still use the legacy lifecycle
// names. The migration off them is tracked separately; the warnings are noise here.
const IGNORED_WARNINGS = [
  "componentWillReceiveProps has been renamed",
  "componentWillMount has been renamed",
  "componentWillUpdate has been renamed",
];

const realWarn = console.warn;
console.warn = (...args) => {
  const first = typeof args[0] === "string" ? args[0] : "";
  if (IGNORED_WARNINGS.some((phrase) => first.includes(phrase))) {
    return;
  }
  realWarn(...args);
};
