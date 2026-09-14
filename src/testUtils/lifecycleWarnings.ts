/**
 * Captures React's legacy-lifecycle deprecation warnings instead of printing them, and
 * keeps the component names so a test can assert on them.
 *
 * `src/setupTests.ts` used to just drop these on the floor with the note "the migration
 * off them is tracked separately; the warnings are noise here". Batch 4 did that
 * migration, so they stopped being noise and became the thing to check. Its finish line
 * was a console naming `ReactTable2` and `ReactTablePagination2` and nothing else --
 * those two lived inside `react-table@6` and could not be fixed from this repository.
 * Batch 6 removed the dependency, so `src/App.test.tsx` now asserts the empty list.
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

/**
 * Forgets everything captured so far.
 *
 * Batch 6 removed `react-table@6`, so the expected list is now empty -- and an empty
 * list is exactly what a *broken* capture also produces. `src/App.test.tsx` therefore
 * feeds this module React's own message shape as a canary and clears it again with this,
 * so "no component uses a legacy lifecycle" stays a reading rather than an assumption.
 */
export function resetLifecycleWarnings(): void {
  captured.length = 0;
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
