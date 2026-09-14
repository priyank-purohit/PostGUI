/**
 * Global test setup. Picked up automatically by react-scripts (jest
 * `setupFilesAfterEnv`); Vitest reads the same file via `setupFiles`.
 *
 * It runs before any test module is evaluated, which matters: `components/App.tsx`
 * renders itself into `#root` at import time, so the element has to exist first.
 */
import axios from "axios";
import axiosCancel from "axios-cancel";

import {
    ensureRootElement, installJQueryStub, installPostgrestMock
} from "./testUtils/postgrest";

// DbSchema.js calls axios.cancelAll() on unmount, but the only place axios-cancel is
// ever installed is RightPane.js module scope -- so DbSchema silently depends on
// RightPane having been imported first. Rendering DbSchema on its own throws without
// this line. (Load-order coupling worth untangling when these components are rewritten.)
axiosCancel(axios, { debug: false });

ensureRootElement();
installJQueryStub();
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
