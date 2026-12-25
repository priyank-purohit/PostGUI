/**
 * The application's route search parameters: what a shared link is allowed to say, and
 * what happens when it says something else.
 *
 * Until this batch there was no router and no schema. `App.parseURL` ran five regular
 * expressions over `window.location.href` in the constructor:
 *
 * ```ts
 * let databaseRx   = /\/db\/\d\//g;
 * let tableRx      = /\/table\/\w+\/?/g;
 * let queryRx      = /query=.*\/g;
 * let rowLimitRx   = /rowLimit=\d+/g;
 * let exactCountRx = /exactCount=True|exactCount=False/g;
 * ```
 *
 * Each of them is wrong in a way that only shows up on a link somebody else wrote.
 * `/\/db\/\d\//` matches one digit, so database 10 read as database 1 and then failed
 * the bounds check back to 0. `query=.*` is greedy to the end of the *whole URL*, so
 * `?query=...&rowLimit=100` folded `&rowLimit=100` into the JSON and the query silently
 * vanished. `exactCount` was matched by two literal spellings and nothing else, so
 * `exactCount=true` -- the spelling every other tool in the world writes -- read as
 * false. And none of them cared where in the URL they matched: `/table/actor` inside a
 * `?query=` value was a table selection.
 *
 * This module is the replacement, and it is a boundary in the same sense
 * `src/api/schemas.ts` and `src/utils/queryRules.ts` are: a link is a string somebody
 * else typed. Three rules follow from that.
 *
 * 1. **It never throws.** TanStack Router lets `validateSearch` reject a location, which
 *    renders an error page instead of the application. A truncated `?query=` is not a
 *    reason to show a stranger an error page; it is a reason to open the table they
 *    asked for with an empty builder and *say so*. Every parameter is read
 *    independently, and one that cannot be read is dropped rather than fatal.
 * 2. **What could not be read is remembered, not swallowed.** `ReadSearch.unreadable`
 *    names the parameters that were present and unusable, so `Screen` can tell the
 *    difference between a link that said nothing about the row limit and a link that
 *    said `rowLimit=lots`. That is batch 3's thesis -- a well-formed-but-wrong input
 *    must be distinguishable from a missing one -- applied to the address bar.
 * 3. **Validation does not happen in `validateSearch`.** What that function returns is
 *    what TanStack Router writes back into the address bar, so anything it adds ends up
 *    in the link the user copies. It therefore only says which parameters exist;
 *    `readAppSearch` reads them. See the comment on `AppSearch`.
 *
 * ## Round-tripping the 2019 spellings
 *
 * TanStack Router parses each search value with `JSON.parse` and keeps the raw string
 * when that fails, so `exactCount=true` arrives as the boolean `true` and the 2019
 * `exactCount=True` arrives as the string `"True"`. Both are accepted, and so are
 * `rowLimit=100` (number) and `rowLimit="100"` (string). Links shared before this batch
 * keep working; links written after it are spelled the way the rest of the world spells
 * them.
 */
import { z } from "zod";

/**
 * The most rows a link may ask the grid for.
 *
 * The same ceiling `RightPane` enforces on the row-limit field. It is here as well
 * because a link is not typed into that field: `?rowLimit=99999999` would otherwise
 * reach `queryRows` directly.
 */
export const MAX_ROW_LIMIT = 250000;

/**
 * What a PostGUI link may carry after the `?`, **exactly as the link wrote it**.
 *
 * Every field is `unknown`, and that is a correction rather than laziness. The first
 * version of this module validated here -- `rowLimit?: number`, plus an `unreadable:
 * string[]` naming what could not be read -- and TanStack Router **re-stringifies the
 * validated search into the address bar**. Navigating to
 * `/db/0/table/actor?rowLimit=lots` produced
 * `/db/0/table/actor?rowLimit=lots&exactCount=perhaps&unreadable=%5B%22rowLimit%22%2C%22exactCount%22%5D`
 * in the address bar, which is a diagnostic escaping into the thing being diagnosed --
 * and into the link the user then copies.
 *
 * So `validateSearch` does exactly one thing: it says which three parameters exist.
 * Reading them is `readAppSearch`, which is pure, returns the diagnosis alongside the
 * values, and is called by `Screen` -- where a diagnosis belongs, because that is the
 * component that can say it out loud.
 *
 * ## Why sort order and page number are not in here
 *
 * They are the one piece of screen state this batch deliberately left out. Three
 * reasons, in increasing order of weight: `DataTable` renders `<DataGrid key={table}>`,
 * so a table change remounts the grid and discards uncontrolled grid state by design
 * (batch 6); making sort and page survive that would mean controlling them, which undoes
 * the reset-on-table-change the remount is there to produce; and route history is the
 * query history now, so every sort click and page step would become an entry in it. A
 * link here is for the query.
 */
export interface AppSearch {
  /**
   * The saved query, exactly as the link carried it.
   *
   * `parseSavedQuery` (`utils/queryRules.ts`) is the only thing allowed to decide
   * whether it is one, and it already reads both the current format and
   * jQuery-QueryBuilder's. Validating it here as well is how the two would drift.
   */
  query?: unknown;
  rowLimit?: unknown;
  exactCount?: unknown;
}

/** A link's parameters, read. */
export interface ReadSearch {
  /** How many rows to ask for, or `null` when the link did not usably say. */
  rowLimit: Nullable<number>;
  exactCount: Nullable<boolean>;
  /**
   * The parameters this link carried that could not be read.
   *
   * This is batch 3's thesis applied to the address bar: `?rowLimit=` absent and
   * `?rowLimit=lots` are different situations, and only one of them is worth telling
   * someone about. `query` is not in here -- whether it could be read is
   * `parseSavedQuery`'s answer, not this function's.
   */
  unreadable: Array<string>;
}

/**
 * TanStack Router's `validateSearch` for every route in the application.
 *
 * Declared on the root route, so all the routes share one definition of what a link may
 * say -- and anything else in the query string is dropped, because what this returns is
 * what gets written back.
 */
export function validateAppSearch(raw: Record<string, unknown>): AppSearch {
  const search: AppSearch = {};
  if (raw["query"] !== undefined) {
    search.query = raw["query"];
  }
  if (raw["rowLimit"] !== undefined) {
    search.rowLimit = raw["rowLimit"];
  }
  if (raw["exactCount"] !== undefined) {
    search.exactCount = raw["exactCount"];
  }
  return search;
}

/**
 * A row limit, from a number or from the string a URL actually carries.
 *
 * Clamped rather than rejected at the top end -- `rowLimit=1000000` is a reasonable
 * thing to mean and an unreasonable thing to do, so it becomes 250,000 rather than an
 * error. Rejected at the bottom: zero, negative and non-numeric are not row limits, and
 * pretending `rowLimit=lots` means 25,000 is how a shared link quietly returns a
 * different answer for the person who receives it.
 */
const rowLimitSchema = z
  .union([z.number(), z.string()])
  .transform((value) => (typeof value === "number" ? value : Number(value)))
  .refine((value) => Number.isFinite(value) && value >= 1, {
    error: "not a row count",
  })
  .transform((value) => Math.min(Math.trunc(value), MAX_ROW_LIMIT));

/**
 * A boolean, in any spelling a PostGUI link has ever used.
 *
 * `True`/`False` are jQuery-era PostGUI's own; `true`/`false` are what this build writes
 * and what `JSON.parse` hands back for them. Anything else is unreadable rather than
 * falsy, so `exactCount=yes` is reported instead of silently meaning "no".
 */
const booleanSchema = z
  .union([z.boolean(), z.enum(["true", "false", "True", "False"])])
  .transform((value) =>
    typeof value === "boolean" ? value : value.toLowerCase() === "true"
  );

/** The row limit and the count flag, plus what could not be read. */
export function readAppSearch(search: AppSearch): ReadSearch {
  const unreadable: Array<string> = [];
  let rowLimit: Nullable<number> = null;
  let exactCount: Nullable<boolean> = null;

  if (search.rowLimit !== undefined) {
    const parsed = rowLimitSchema.safeParse(search.rowLimit);
    if (parsed.success) {
      rowLimit = parsed.data;
    } else {
      unreadable.push("rowLimit");
    }
  }

  if (search.exactCount !== undefined) {
    const parsed = booleanSchema.safeParse(search.exactCount);
    if (parsed.success) {
      exactCount = parsed.data;
    } else {
      unreadable.push("exactCount");
    }
  }

  return { rowLimit, exactCount, unreadable };
}

/**
 * The search parameters for a navigation this application makes.
 *
 * Every value it omits disappears from the URL, which is the point: a table selected
 * with no query must not inherit the previous table's `?query=`, and a query that was
 * submitted with the default row limit should not spell it out. Short links are links
 * people paste.
 */
export function searchFor(options: {
  query?: unknown;
  rowLimit?: number;
  exactCount?: boolean;
}): AppSearch {
  const search: AppSearch = {};
  if (options.query !== undefined && options.query !== null) {
    search.query = options.query;
  }
  if (options.rowLimit !== undefined) {
    search.rowLimit = Math.min(
      Math.max(Math.trunc(options.rowLimit), 1),
      MAX_ROW_LIMIT
    );
  }
  if (options.exactCount === true) {
    search.exactCount = true;
  }
  return search;
}

/**
 * The database a `/db/$dbIndex` segment names, or `null` if it does not name one.
 *
 * `Number.parseInt` is not enough on its own: it reads `"1abc"` as 1 and `"1e3"` as 1,
 * both of which are addresses that should be reported rather than guessed at. The
 * bounds check against the configured list is the 2019 behaviour (`if
 * (!databasesMapped[db]) db = 0;`) with the silent fallback taken out -- a link to a
 * database this deployment does not have is worth a sentence, not a redirect to
 * whichever database happens to be first.
 */
export function parseDbIndex(
  segment: string | undefined,
  databaseCount: number
): Nullable<number> {
  if (segment === undefined || !/^\d+$/.test(segment)) {
    return null;
  }
  const index = Number.parseInt(segment, 10);
  return index < databaseCount ? index : null;
}
