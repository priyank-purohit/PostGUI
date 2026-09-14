/**
 * The query history: what the user has looked at, as routes rather than as URLs.
 *
 * ## What this replaces
 *
 * `HistoryPane` used to maintain the history itself. `RightPane` called
 * `props.addToHistory(url, rules)` on every Submit; `App` put that pair in
 * `state.newHistoryItem`; `HistoryPane.componentDidUpdate` compared the incoming prop
 * with a copy of it in its own state, pushed it onto `state.historyArray`, and wrote
 * the array to `localStorage` from a `setState` callback. Three components and two
 * copies of the same list, to record that somebody pressed a button.
 *
 * What was recorded was the *PostgREST* URL --
 * `http://localhost:3001/actor?and=(first_name.eq.PENELOPE)&limit=25000` -- because in
 * 2019 that was the only address the application had. Everything the pane wanted to
 * show then had to be recovered from it by regular expression: the table name by
 * stripping the configured database URL and taking what was left up to the first `?`,
 * the database by testing whether the configured URL was a substring. Clicking an entry
 * could not *navigate*, because there was nowhere to navigate to; it called
 * `changeTable` and `changeRules` and hoped the two landed in the right order.
 *
 * PostGUI has routes now, so a history entry is a route: which database, which table,
 * and which query. The pane reads the list, the browser's own back and forward buttons
 * read the same history, and a shared link is just `origin + href`.
 *
 * ## Two formats, one of them read-only
 *
 * Entries written from this batch onwards live under `queryHistory`. Entries written
 * before it live under `localHistory` as `[url, rules]` pairs, and they are **read and
 * never written**: an old entry is converted each time it is read, exactly as batch 7
 * left `parseSavedQuery` converting jQuery-QueryBuilder's rule format on read. A
 * downgrade to the pre-router build finds `localHistory` as it left it.
 *
 * Converting a legacy pair means answering "which database is this?", which the stored
 * URL does say: it begins with that database's configured base URL. A pair whose URL
 * matches no configured database is dropped, which is what the old pane did too -- it
 * rendered only the entries whose URL contained the *current* database's URL.
 */
import { z } from "zod";

import * as lib from "./library";
import {
  operatorLabel,
  parseSavedQuery,
  querySchema,
  type Query,
  type RuleValue,
} from "./queryRules";

/** Where entries written by this build live. */
const STORAGE_KEY = "queryHistory";

/** Where entries written before batch 9 live. Read, never written. */
const LEGACY_STORAGE_KEY = "localHistory";

/**
 * How many entries are kept.
 *
 * The 2019 list was unbounded, and its only protection was the `try/catch` around
 * `localStorage.setItem` that swallowed the quota error -- so a long-lived install
 * stopped recording history and never said so. Newest entries are kept.
 */
export const HISTORY_LIMIT = 200;

/** One visited route. */
export interface HistoryEntry {
  /** Index into `config.json`'s `databases`. */
  dbIndex: number;
  table: string;
  /** The query that was submitted, or `null` for a plain look at the table. */
  query: Nullable<Query>;
}

const entrySchema = z.object({
  dbIndex: z.number().int().min(0),
  table: z.string().min(1),
  query: z.union([querySchema, z.null()]).default(null),
});

/**
 * A legacy `[url, rules]` pair.
 *
 * `rules` is `unknown` because `parseSavedQuery` is what decides whether it is a query,
 * and because what is in there was written by two different query builders.
 */
const legacyEntrySchema = z.tuple([z.string(), z.unknown()]);

/** The base URL of each configured database, longest first so a prefix test is greedy. */
function databaseUrls(): Array<{ dbIndex: number; url: string }> {
  return lib
    .getDatabases()
    .map((database, dbIndex) => ({ dbIndex, url: database.url }))
    .filter((database) => database.url !== "")
    .sort((a, b) => b.url.length - a.url.length);
}

/**
 * A legacy pair as a route, or `null` if it does not name one.
 *
 * The table is the first path segment after the database's base URL, which is how
 * `HistoryPane.extractTableNameFromURL` read it -- minus the four chained `.replace`
 * calls, one of which (`.replace("/", "")`) removed only the *first* slash and so left a
 * leading segment on any URL whose table was nested.
 */
export function fromLegacyEntry(value: unknown): Nullable<HistoryEntry> {
  const pair = legacyEntrySchema.safeParse(value);
  if (!pair.success) {
    return null;
  }
  const [url, rules] = pair.data;
  const database = databaseUrls().find((candidate) =>
    url.startsWith(candidate.url)
  );
  if (database === undefined) {
    return null;
  }
  const table = url
    .slice(database.url.length)
    .replace(/\?.*$/, "")
    .replace(/^\/+/, "")
    .trim();
  if (table === "") {
    return null;
  }
  return { dbIndex: database.dbIndex, table, query: parseSavedQuery(rules) };
}

/** Two entries are the same visit when they name the same database, table and query. */
export function sameEntry(a: HistoryEntry, b: HistoryEntry): boolean {
  return (
    a.dbIndex === b.dbIndex &&
    a.table === b.table &&
    JSON.stringify(a.query) === JSON.stringify(b.query)
  );
}

function readKey(key: string): unknown {
  let raw: Nullable<string> = null;
  try {
    raw = localStorage.getItem(key);
  } catch {
    // Private mode, or storage disabled. No history is a working application.
    return null;
  }
  if (raw === null) {
    return null;
  }
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * Every entry on this machine, oldest first.
 *
 * Legacy entries come first because they are older than anything this build wrote, and
 * an entry that cannot be read is skipped rather than taking the list with it -- the
 * 2019 reader did `JSON.parse(localStorage.getItem("localHistory") || "[]")` with no
 * schema at all, so a single hand-edited entry threw inside the constructor.
 */
export function readHistory(): Array<HistoryEntry> {
  const entries: Array<HistoryEntry> = [];

  const legacy = readKey(LEGACY_STORAGE_KEY);
  if (Array.isArray(legacy)) {
    for (const item of legacy) {
      const entry = fromLegacyEntry(item);
      if (entry !== null) {
        entries.push(entry);
      }
    }
  }

  const current = readKey(STORAGE_KEY);
  if (Array.isArray(current)) {
    for (const item of current) {
      const parsed = entrySchema.safeParse(item);
      if (parsed.success) {
        entries.push(parsed.data);
      }
    }
  }

  // A route the user reached twice is one entry, at its most recent position.
  const deduped: Array<HistoryEntry> = [];
  for (const entry of entries) {
    const existing = deduped.findIndex((candidate) =>
      sameEntry(candidate, entry)
    );
    if (existing !== -1) {
      deduped.splice(existing, 1);
    }
    deduped.push(entry);
  }
  return deduped.slice(-HISTORY_LIMIT);
}

/** Writes the entries this build owns. Never touches `localHistory`. */
export function writeHistory(entries: ReadonlyArray<HistoryEntry>): void {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(entries.slice(-HISTORY_LIMIT))
    );
  } catch (error) {
    // Quota, or storage disabled. Reported rather than swallowed: the 2019 code caught
    // this and called `console.error`, which is why nobody ever found out that a
    // long-lived install had stopped recording.
    console.error("PostGUI could not save the query history.", error);
  }
}

/**
 * Both stores emptied.
 *
 * `localHistory` is cleared here and nowhere else. Reading it is non-destructive by
 * design; *deleting your history* is the one moment where leaving five-year-old entries
 * behind would be the surprising answer.
 */
export function clearHistory(): void {
  try {
    localStorage.setItem(STORAGE_KEY, "[]");
    localStorage.setItem(LEGACY_STORAGE_KEY, "[]");
  } catch (error) {
    console.error("PostGUI could not clear the query history.", error);
  }
}

/**
 * The list with this visit at the end, moved rather than duplicated if it is already in
 * it.
 *
 * Pure, and it returns a new array: `lib.moveArrayElementFromTo` spliced the caller's
 * array in place and returned it, so the `setState` that followed handed React the same
 * object it already held.
 */
export function recordVisit(
  entries: ReadonlyArray<HistoryEntry>,
  visit: HistoryEntry
): Array<HistoryEntry> {
  const next = entries.filter((entry) => !sameEntry(entry, visit));
  next.push(visit);
  return next.slice(-HISTORY_LIMIT);
}

/** One line of a query summary: how deep it is nested, and what it says. */
export interface QueryLine {
  depth: number;
  text: string;
}

function ruleText(
  field: string,
  operator: string,
  value: RuleValue,
  renameColumn: (column: string) => string
): string {
  const label = operatorLabel(operator);
  const printed = value === null ? "" : String(value);
  return `${renameColumn(field)} ${label} ${printed}`.trimEnd();
}

/**
 * A saved query as lines a person can read, which is what the pane shows under the
 * table name.
 *
 * This is `HistoryPane.recursiveRulesExtraction` plus the display loop that followed it,
 * rewritten as one function that returns structure instead of an array of arrays of
 * strings which the renderer then joined, searched for its own column name, and ran
 * three `String.replace` calls over. Two of those replacements were latent bugs: the
 * rename was applied with `displayStr.replace(columnName, displayName)`, which rewrites
 * the *first* occurrence anywhere in the line -- including inside the value -- and the
 * operator label the same way. A rule reading `first_name contains first_name` renamed
 * both halves.
 *
 * The combinator line is emitted only for a group with more than one child, which is
 * the 2019 rule: a single-rule group reads better without an AND above it.
 */
export function queryLines(
  query: Query,
  renameColumn: (column: string) => string = (column) => column,
  depth = 0
): Array<QueryLine> {
  const lines: Array<QueryLine> = [];
  if (query.rules.length > 1) {
    lines.push({ depth, text: query.combinator.toUpperCase() });
  }
  for (const node of query.rules) {
    if ("combinator" in node) {
      lines.push(...queryLines(node, renameColumn, depth + 1));
    } else {
      lines.push({
        depth,
        text: ruleText(node.field, node.operator, node.value, renameColumn),
      });
    }
  }
  return lines;
}
