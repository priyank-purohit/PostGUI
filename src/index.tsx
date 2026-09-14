/**
 * The application's one and only entry point.
 *
 * Before batch 4 there were two. `components/App.tsx` called `ReactDOM.render(<Layout/>,
 * #root)` at module scope, and this file called `ReactDOM.render(<App .../>, #root)` a
 * second time from a `window.setState` global. Under the React 16 legacy renderer the
 * second call found the existing root and reconciled into it, so the cost was one wasted
 * full-tree render 25 ms after mount -- which still fired `componentWillReceiveProps` on
 * every child, so `RightPane` destroyed and rebuilt the jQuery query builder on boot for
 * no reason. Under `createRoot` the same two calls create two *independent* roots on the
 * same container: two constructors, two `componentDidMount`s, two sets of in-flight
 * requests, and twice as many feature-discovery portals appended to `document.body`.
 *
 * The `window.setState` machinery it hung off was dead: nothing ever called it after the
 * initial invocation below, and the single prop it passed (`urlLocation`) was never read
 * -- `App` parses `window.location.href` itself.
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import App from "./components/App";

const container = document.getElementById("root");
if (container === null) {
  throw new Error(
    'PostGUI cannot start: index.html has no <div id="root"> to render into.',
  );
}

/**
 * `StrictMode` is on deliberately, and it is *not* the double mount described above.
 *
 * In development React 18's StrictMode double-invokes render and simulates an immediate
 * unmount/remount, so a correct application logs constructor -> render -> didMount ->
 * willUnmount -> constructor -> render -> didMount from **one** root. That is React
 * checking that mounting is idempotent. The bug was two roots doing it independently,
 * with no unmount between them and the first root's DOM silently discarded. Both are
 * visible in the boot log in report/batches/04-react18.md.
 *
 * StrictMode compiles out of the production bundle's behaviour entirely: `pnpm build`
 * mounts once.
 */
createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
