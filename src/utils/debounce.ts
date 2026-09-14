/**
 * A trailing-edge debounce with a `cancel`, which is the whole of what this application
 * asked `lodash` for.
 *
 * Two call sites used `_.debounce`: `Navigation`'s search field (350 ms) and
 * `HistoryPane`'s hover expansion (300 ms). Both are the default configuration --
 * trailing edge, no `leading`, no `maxWait` -- and both ignore the return value and use
 * `.cancel()` on unmount. `lodash` costs **71.98 kB raw / 26.53 kB gzipped** in the
 * bundle for that, because lodash is CommonJS and Rollup cannot tree-shake a CJS
 * namespace object: importing one function pulls the whole library in. (`lodash-es`
 * would tree-shake, and `lodash/debounce` would pull a smaller subgraph, but both keep a
 * dependency for twenty lines of code.)
 *
 * The semantics reproduced here, deliberately narrow:
 *
 * - the wrapped function runs `waitMs` after the **last** call, with that call's
 *   arguments;
 * - a call inside the window restarts the window rather than queueing a second run;
 * - `cancel()` drops a pending run and is safe to call when nothing is pending.
 *
 * Not reproduced, because nothing here uses them: `leading`, `maxWait`, `flush()`,
 * `pending()`, and the return value of the last invocation. If a call site ever needs
 * one, add it here with a test rather than reaching for the dependency again.
 */
export interface Debounced<A extends unknown[]> {
  (...args: A): void;
  /** Drops a pending run. Idempotent. */
  cancel: () => void;
}

export function debounce<A extends unknown[]>(
  fn: (...args: A) => void,
  waitMs: number,
): Debounced<A> {
  // `ReturnType<typeof setTimeout>` rather than `number`: this module is type-checked
  // with @types/node present, where the DOM's `number` and node's `Timeout` differ.
  let timer: Nullable<ReturnType<typeof setTimeout>> = null;

  const cancel = (): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const debounced = (...args: A): void => {
    cancel();
    timer = setTimeout(() => {
      timer = null;
      fn(...args);
    }, waitMs);
  };

  debounced.cancel = cancel;
  return debounced;
}
