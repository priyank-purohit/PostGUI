/**
 * Captures React's legacy-lifecycle deprecation warnings instead of printing them, and
 * keeps the component names so a test can assert on them.
 *
 * `src/setupTests.js` used to just drop these on the floor with the note "the migration
 * off them is tracked separately; the warnings are noise here". Batch 4 did that
 * migration, so they stopped being noise and became the thing to check: the finish line
 * for the batch is a console that names `ReactTable2` and `ReactTablePagination2` and
 * nothing else, because those two live inside `react-table@6` and cannot be fixed from
 * this repository. `src/App.test.js` asserts exactly that.
 *
 * The message React emits is
 *
 *     componentWillReceiveProps has been renamed, and is not recommended for use. ...
 *     Please update the following components: %s
 *
 * with the comma-separated component list as the second argument, which is what
 * `offendingComponents()` returns.
 */
const PHRASES = [
  "componentWillReceiveProps has been renamed",
  "componentWillMount has been renamed",
  "componentWillUpdate has been renamed",
];

const captured: Array<string> = [];

/** Every component React has named in a legacy-lifecycle warning so far, sorted. */
export function offendingComponents(): Array<string> {
  const names = new Set<string>();
  for (const list of captured) {
    for (const name of list.split(",")) {
      const trimmed = name.trim();
      if (trimmed !== "") {
        names.add(trimmed);
      }
    }
  }
  return Array.from(names).sort();
}

/** True if React has emitted any legacy-lifecycle warning at all. */
export function sawLifecycleWarning(): boolean {
  return captured.length > 0;
}

/** Swaps `console.warn` for one that records these warnings rather than printing. */
export function captureLifecycleWarnings(): void {
  const realWarn = console.warn;
  console.warn = (...args: Array<unknown>) => {
    const first = typeof args[0] === "string" ? args[0] : "";
    if (PHRASES.some((phrase) => first.includes(phrase))) {
      captured.push(typeof args[1] === "string" ? args[1] : "");
      return;
    }
    realWarn(...args);
  };
}
