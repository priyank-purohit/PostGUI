/**
 * The query builder's rules: the type, the schema that validates them, the operators
 * they may use, and the PostgREST filter they compose into.
 *
 * Three separate jobs used to live in three places and share no definition of what a
 * rule *is*:
 *
 * - `jQuery-QueryBuilder` owned the shape at runtime, in a DOM tree React did not
 *   control. Nothing in `src/` described it.
 * - `RightPane.recursiveRulesExtraction` walked that shape with bracket access
 *   (`rules[i]["operator"]`) to build a PostgREST URL, on 5,800 lines of untyped
 *   JavaScript.
 * - `App.parseURL` read one straight out of the URL bar with `JSON.parse` and handed it
 *   to the builder unvalidated -- the last unguarded `JSON.parse` in the application
 *   after batch 3 typed the PostgREST boundary.
 *
 * A saved query is a *boundary* in exactly the sense ADR 0001 decisions 4-6 mean: it
 * arrives from `localStorage` or from the URL bar, both of which anyone can edit, and
 * `JSON.parse` returns `any`. So it gets the same treatment a PostgREST response gets --
 * one Zod schema, one named type, and one place where malformed input becomes `null`
 * instead of a `TypeError` five frames later.
 *
 * ## The saved format was migrated, not adapted
 *
 * PostGUI stored jQuery-QueryBuilder's own JSON, in `localStorage` under `localHistory`
 * and in the `?query=` parameter of every shared link:
 *
 * ```json
 * {"condition":"AND","not":false,"valid":true,
 *  "rules":[{"id":"first_name","field":"first_name","type":"string",
 *            "input":"text","operator":"contains","value":"PE"}]}
 * ```
 *
 * What is stored now is react-querybuilder's `RuleGroupType`, which is the same
 * information with none of the redundancy -- `combinator` instead of `condition`, no
 * duplicated `id`/`field`, no `type`/`input` (the *field* knows those, not the rule), and
 * no `valid` flag (validity is computed, not remembered):
 *
 * ```json
 * {"combinator":"and","not":false,
 *  "rules":[{"field":"first_name","operator":"contains","value":"PE"}]}
 * ```
 *
 * Migrating rather than adapting is the decision, and the reason is batch 9: a query that
 * is going into the URL as a route search param should be the query builder's native
 * type, not a translation of a dead library's serialization that every reader would have
 * to learn. **Every query saved before this batch still loads**, because
 * `parseSavedQuery` tries the modern schema first and the legacy schema second, and
 * converts. Nothing rewrites `localStorage` in place: an old entry stays as it was
 * written and is converted on read, so downgrading the app does not lose history.
 *
 * ## Operators
 *
 * The operator *vocabulary* moved with the format: `equal` is `=`, `is_null` is `null`,
 * and so on, which are react-querybuilder's own names and its own labels. The table below
 * is the single source of truth for the set -- what it is called, what it reads as, which
 * PostgREST operator it becomes, and how its value is spelled. `library.getQueryFields`
 * decides which subset each column offers; this file decides what each one *means*.
 */
import { z } from "zod";

import type { RuleGroupType, RuleType } from "react-querybuilder";

// ---------------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------------

/**
 * What a rule's value may be.
 *
 * react-querybuilder types `RuleType["value"]` as `any`, because a value editor can be
 * anything a host application wires up. PostGUI's are text inputs and selects, so the
 * value is a string; `number`/`boolean` are here because a *saved* query may carry one
 * (a hand-edited URL, or a future editor), and `null` because the two null-test
 * operators store it. Narrowing it here is what keeps `no-unsafe-member-access` quiet
 * across the whole builder without a single assertion.
 */
export type RuleValue = string | number | boolean | null;

/** One rule: a column, an operator, and a value. */
export type QueryRule = RuleType<string, string, RuleValue>;

/** `AND` or `OR`, in react-querybuilder's spelling. */
export type QueryCombinator = "and" | "or";

/** A group of rules and sub-groups. The whole query is one of these. */
export type Query = RuleGroupType<QueryRule, QueryCombinator>;

/** The query a fresh builder starts with: one empty AND group. */
export const EMPTY_QUERY: Query = { combinator: "and", not: false, rules: [] };

// ---------------------------------------------------------------------------------
// Operators
// ---------------------------------------------------------------------------------

/**
 * How a rule's value is spelled in a PostgREST filter.
 *
 * - `none` -- the operator takes no value; the filter ends in the literal `null`.
 * - `plain` -- the value goes in as typed, and is wrapped in `"` only when PostgREST would
 *   otherwise stop reading before the end of it.
 * - `quoted` -- as typed, wrapped in `"` when it contains a non-word character, which is
 *   how PostgREST is told that a comma or a parenthesis is data rather than syntax.
 * - `wildcards` -- `ilike`'s `*value*`, unless the user has placed a `*` themselves.
 *   Also quoted.
 * - `list` -- `in`'s parenthesised list: `(a,b,c)`. The user does any quoting.
 * - `set` -- a PostgreSQL array literal: `{a,b,c}`. The array operators take one, and
 *   the user does any quoting here too.
 */
type ValueShape = "none" | "plain" | "quoted" | "wildcards" | "list" | "set";

interface OperatorSpec {
  /** The operator's name in a saved query. react-querybuilder's spelling. */
  readonly name: string;
  /** What the operator dropdown shows. */
  readonly label: string;
  /** The PostgREST operator it composes into. */
  readonly postgrest: string;
  readonly value: ValueShape;
}

/**
 * Every operator PostGUI can turn into a PostgREST filter.
 *
 * Two entries are not simply the old table renamed:
 *
 * - **`matchesRegex` is `match`, not `rx`.** `library.translateOperatorToPostgrest`
 *   mapped the old `regex` operator to `rx`, which is not a PostgREST operator and never
 *   has been -- a live v16.3 server answers `PGRST100 … unexpected "r" expecting "not" or
 *   operator (eq, gt, ...)`. The operator is only offered when a database sets
 *   `regexSupport` in `config.json`, which no shipped configuration does, so the broken
 *   mapping was unreachable and stayed unnoticed. `match` is PostgreSQL's `~`.
 * - **The three array operators are new**, and are the reason the landing route renders
 *   at all. See `getQueryFields` in `library.ts`.
 */
const OPERATORS = [
  { name: "=", label: "=", postgrest: "eq", value: "quoted" },
  { name: "!=", label: "!=", postgrest: "neq", value: "quoted" },
  { name: "<", label: "<", postgrest: "lt", value: "plain" },
  { name: ">", label: ">", postgrest: "gt", value: "plain" },
  { name: "<=", label: "<=", postgrest: "lte", value: "plain" },
  { name: ">=", label: ">=", postgrest: "gte", value: "plain" },
  {
    name: "contains",
    label: "contains",
    postgrest: "ilike",
    value: "wildcards",
  },
  { name: "in", label: "in", postgrest: "in", value: "list" },
  { name: "null", label: "is null", postgrest: "is", value: "none" },
  { name: "notNull", label: "is not null", postgrest: "not.is", value: "none" },
  {
    name: "matchesRegex",
    label: "matches regex",
    postgrest: "match",
    value: "plain",
  },
  // PostgreSQL array columns. `@>`, `<@` and `&&` respectively.
  {
    name: "arrayContains",
    label: "contains all of",
    postgrest: "cs",
    value: "set",
  },
  {
    name: "arrayContainedBy",
    label: "is contained by",
    postgrest: "cd",
    value: "set",
  },
  { name: "arrayOverlaps", label: "overlaps", postgrest: "ov", value: "set" },
] as const satisfies ReadonlyArray<OperatorSpec>;

/** Every operator name this application understands. */
export type OperatorName = (typeof OPERATORS)[number]["name"];

const OPERATORS_BY_NAME = new Map<string, OperatorSpec>(
  OPERATORS.map((operator) => [operator.name, operator])
);

/** The `=` spec, which is what an unrecognised operator falls back to. */
const DEFAULT_OPERATOR: OperatorSpec = OPERATORS[0];

/**
 * The operator, or `=` if the name is not one of ours.
 *
 * The fallback is unreachable through the UI -- react-querybuilder only ever writes an
 * operator drawn from the field's own list, and `parseSavedQuery` rejects a stored rule
 * whose operator is not in the table above. It exists so that composing a filter is a
 * total function rather than one that can throw halfway through building a URL.
 */
function specOf(name: string): OperatorSpec {
  return OPERATORS_BY_NAME.get(name) ?? DEFAULT_OPERATOR;
}

/**
 * `{ name, label }` for react-querybuilder's `operators` prop.
 *
 * In the *caller's* order, not the table's, and that is load-bearing rather than tidy:
 * react-querybuilder picks the first entry as a new rule's default operator. Filtering
 * the table instead would make `is null` the default for an array column, because the
 * null tests are declared above the array operators here.
 *
 * A name that is not in the table is dropped, which is the honest answer for a
 * `config.json` that lists an operator this build cannot compose.
 */
export function operatorOptions(
  names: ReadonlyArray<string>
): Array<{ name: string; label: string }> {
  const options: Array<{ name: string; label: string }> = [];
  for (const name of names) {
    const spec = OPERATORS_BY_NAME.get(name);
    if (spec !== undefined) {
      options.push({ name: spec.name, label: spec.label });
    }
  }
  return options;
}

/** True when the operator takes no value input -- the two null tests. */
export function takesNoValue(name: string): boolean {
  return specOf(name).value === "none";
}

/**
 * The human spelling of an operator, for the history pane's one-line summaries.
 *
 * Legacy names are accepted as well as current ones, because the history pane renders
 * entries that were written before this batch straight out of `localStorage`.
 */
export function operatorLabel(name: string): string {
  const current = OPERATORS_BY_NAME.get(name);
  if (current !== undefined) {
    return current.label;
  }
  const legacy = LEGACY_OPERATOR_NAMES[name];
  return legacy === undefined ? name : specOf(legacy).label;
}

// ---------------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------------

const ruleValueSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.null(),
]);

/**
 * One rule, in the current format.
 *
 * `operator` is checked against the table above rather than accepted as any string. A
 * saved query naming an operator this build does not have is a query it cannot honour,
 * and saying so is better than silently composing `eq` -- which is what
 * `translateOperatorToPostgrest`'s `return "eq"` fallback did to every typo.
 */
export const ruleSchema = z.object({
  field: z.string().min(1),
  operator: z.string().refine((name) => OPERATORS_BY_NAME.has(name), {
    error: "unknown operator",
  }),
  value: ruleValueSchema.default(""),
});

/**
 * A whole query, in the current format.
 *
 * Recursive, so the annotation is written by hand -- Zod cannot infer a cycle. Same
 * reason and same shape as `jsonValueSchema` in `api/schemas.ts`.
 */
export const querySchema: z.ZodType<Query> = z.lazy(() =>
  z.object({
    combinator: z.union([z.literal("and"), z.literal("or")]),
    not: z.boolean().optional(),
    rules: z.array(z.union([ruleSchema, querySchema])),
  })
);

/** jQuery-QueryBuilder operator name -> this application's name. */
const LEGACY_OPERATOR_NAMES: Record<string, OperatorName | undefined> = {
  equal: "=",
  not_equal: "!=",
  greater: ">",
  less: "<",
  greater_or_equal: ">=",
  less_or_equal: "<=",
  in: "in",
  contains: "contains",
  is_null: "null",
  is_not_null: "notNull",
  regex: "matchesRegex",
};

/**
 * One rule, as jQuery-QueryBuilder wrote it.
 *
 * `id` and `field` were always written together and always equal; `field` is preferred
 * and `id` accepted, because that is the order `HistoryPane` read them in. `type` and
 * `input` are dropped rather than rejected -- Zod's default object behaviour strips
 * unknown keys -- because they describe the *column*, which the current table's schema
 * now answers for; carrying a five-year-old copy of it forward would let a saved query
 * disagree with the database. (`z.object` where `api/schemas.ts` uses `z.looseObject`:
 * a PostgREST response's extra keys are the server's and may come to matter, but this
 * format is frozen and nothing will ever add a key to it. It is also what makes
 * `"condition" in node` a usable discriminator below -- a loose object's index signature
 * defeats the narrowing.)
 */
const legacyRuleSchema = z
  .object({
    id: z.string().optional(),
    field: z.string().optional(),
    operator: z.string(),
    value: ruleValueSchema.optional(),
  })
  .refine((rule) => (rule.field ?? rule.id ?? "") !== "", {
    error: "rule has no field",
  })
  .refine((rule) => rule.operator in LEGACY_OPERATOR_NAMES, {
    error: "unknown operator",
  });

type LegacyGroup = {
  condition: string;
  not?: boolean | undefined;
  rules: Array<z.infer<typeof legacyRuleSchema> | LegacyGroup>;
};

export const legacyQuerySchema: z.ZodType<LegacyGroup> = z.lazy(() =>
  z.looseObject({
    condition: z.union([z.literal("AND"), z.literal("OR")]),
    not: z.boolean().optional(),
    rules: z.array(z.union([legacyRuleSchema, legacyQuerySchema])),
  })
);

function fromLegacy(group: LegacyGroup): Query {
  return {
    combinator: group.condition === "OR" ? "or" : "and",
    not: group.not === true,
    rules: group.rules.map((child) =>
      "condition" in child
        ? fromLegacy(child)
        : {
            field: child.field ?? child.id ?? "",
            // `specOf` cannot miss: `legacyRuleSchema` refuses a name that is not a key
            // of LEGACY_OPERATOR_NAMES, and every value there is an OperatorName.
            operator: LEGACY_OPERATOR_NAMES[child.operator] ?? "=",
            value: child.value ?? "",
          }
    ),
  };
}

/**
 * A saved query, from wherever it was saved, or `null` if it is not one.
 *
 * Tries the current format first and jQuery-QueryBuilder's second. `null` is the answer
 * for every kind of wrong: not an object, an array, a group with no combinator, a rule
 * with no field, an operator this build does not have, a `rules` value that is not an
 * array. Callers treat it exactly as they treat "no saved query", which is the behaviour
 * the application already had for a `?query=` parameter that was absent.
 */
export function parseSavedQuery(value: unknown): Nullable<Query> {
  const current = querySchema.safeParse(value);
  if (current.success) {
    return current.data;
  }
  const legacy = legacyQuerySchema.safeParse(value);
  return legacy.success ? fromLegacy(legacy.data) : null;
}

/**
 * The query as it should be written down.
 *
 * react-querybuilder stamps every rule and group it creates with a `id` (a UUID) and a
 * `valueSource`, which it needs to track React keys and which mean nothing outside a
 * running builder. Running the query back through its own schema drops them, because
 * `ruleSchema` is a plain `z.object` and Zod strips what a schema does not declare.
 *
 * That matters for the shared link more than for `localStorage`: a UUID per rule is
 * roughly 55 characters of `encodeURIComponent`d noise in a URL the user is about to
 * paste into a chat window. A three-rule query loses about 165 characters.
 *
 * The fallback is the query as given. `parse` cannot fail on a query the builder
 * produced, but returning the input rather than throwing keeps saving a query off the
 * list of things that can lose one.
 */
export function toSavedQuery(query: Query): Query {
  const stripped = querySchema.safeParse(query);
  return stripped.success ? stripped.data : query;
}

/**
 * A saved query from a JSON string -- the `?query=` parameter's case.
 *
 * `JSON.parse` throws on malformed JSON and returns `any` on valid JSON, so both halves
 * are handled here and nowhere else. This is the call that retires the last unguarded
 * `JSON.parse` in the application (`App.parseURL`, ADR 0001 decision 4).
 */
export function parseSavedQueryJson(text: string): Nullable<Query> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  return parseSavedQuery(parsed);
}

// ---------------------------------------------------------------------------------
// Reading a query
// ---------------------------------------------------------------------------------

function isGroup(node: QueryRule | Query): node is Query {
  return "combinator" in node;
}

/** Every column named anywhere in the query, including inside nested groups. */
export function fieldNamesIn(query: Query): Array<string> {
  const names: Array<string> = [];
  for (const node of query.rules) {
    if (isGroup(node)) {
      names.push(...fieldNamesIn(node));
    } else {
      names.push(node.field);
    }
  }
  return names;
}

function valueText(value: RuleValue): string {
  return value === null ? "" : String(value);
}

function isCompleteRule(rule: QueryRule): boolean {
  if (rule.field === "") {
    return false;
  }
  const spec = specOf(rule.operator);
  return spec.value === "none" || valueText(rule.value).trim() !== "";
}

/**
 * True when every rule in the query can be turned into a filter.
 *
 * This is what jQuery-QueryBuilder's `valid` flag used to mean, and the `"Incomplete
 * query"` snackbar still depends on it: an empty builder, or a rule whose value has not
 * been typed yet, submits as a plain `?limit=N` and says so. react-querybuilder does not
 * refuse to hand back an incomplete query the way `getRules()` did -- it returns the
 * rules as they stand and leaves validity to the host -- so the test moved here.
 */
export function isCompleteQuery(query: Query): boolean {
  if (query.rules.length === 0) {
    return false;
  }
  return query.rules.every((node) =>
    isGroup(node) ? isCompleteQuery(node) : isCompleteRule(node)
  );
}

// ---------------------------------------------------------------------------------
// Composing a PostgREST filter
// ---------------------------------------------------------------------------------

/** PostgREST reads `,` `(` `)` and `.` as syntax, so a value carrying one is quoted. */
const NON_WORD = /\W/;

/**
 * Inside quotes, PostgREST takes the character after a `\` literally. Without the escape a
 * `"` ends the value early, which makes PostgREST search for the quotes as well, and a `\`
 * disappears. Both are silent: the answer is a 200 with the wrong rows.
 */
function quoted(text: string): string {
  return `"${text.replace(/["\\]/g, "\\$&")}"`;
}

/** A whole value the user has quoted already: `"Smith, John"`. */
const QUOTED_BY_HAND = /^"(?:[^"\\]|\\.)*"$/s;

/**
 * An unquoted value ends at the first `,` or `)`, and one that starts with `{` ends at the
 * `}`. Everything else reads correctly as typed, so it is left as it is.
 */
function plain(text: string): string {
  return /^\{|[,)]/.test(text) && !QUOTED_BY_HAND.test(text)
    ? quoted(text)
    : text;
}

/** The column names PostgREST reads without quotes. Its letters are Unicode's. */
const BARE_NAME = /^[\p{L}\d_$]+(?:[ -][\p{L}\d_$]+)*$/u;

function columnName(name: string): string {
  return BARE_NAME.test(name) ? name : quoted(name);
}

function braced(text: string): string {
  return text.startsWith("{") && text.endsWith("}") ? text : `{${text}}`;
}

function ruleFilter(rule: QueryRule): string {
  const spec = specOf(rule.operator);
  const prefix = `${columnName(rule.field)}.${spec.postgrest}.`;
  const text = valueText(rule.value);

  switch (spec.value) {
    case "none":
      return `${prefix}null`;
    case "list":
      return `${prefix}(${text})`;
    case "set": {
      const literal = braced(text);
      // PostgREST reads `{a,b}` whole, commas included, unless there is a brace inside.
      const nested = /[{}]/.test(literal.slice(1, -1));
      return `${prefix}${nested ? quoted(literal) : literal}`;
    }
    case "wildcards": {
      // One `*` on each side, unless the user has placed one -- verbatim from the 2019
      // code, and the reason `contains` can be used as a full `ilike` pattern.
      const star = text.includes("*") ? "" : "*";
      // `\` is LIKE's own escape character, so finding one takes two.
      const pattern = `${star}${text.replaceAll("\\", "\\\\")}${star}`;
      return `${prefix}${NON_WORD.test(text) ? quoted(pattern) : pattern}`;
    }
    case "quoted":
      return `${prefix}${NON_WORD.test(text) ? quoted(text) : text}`;
    case "plain":
      return `${prefix}${plain(text)}`;
  }
}

/**
 * The characters a query string cannot carry as themselves.
 *
 * `&`, `;` and `#` end the parameter -- PostgREST splits on `;` too -- `+` arrives as a
 * space, `%` starts an escape, and `fetch` drops a tab or a line break. `=` would arrive
 * intact; it is here so that the row limit is the only `limit=` in the URL, which is how
 * the batch download finds it.
 *
 * Everything else is left to `fetch`, which encodes spaces, quotes and other alphabets by
 * itself. So an ordinary filter still reads the way it always has, and a long pasted `in`
 * list is not made longer by a `%2C` for every comma.
 */
const UNSAFE_IN_QUERY_STRING = /[%&;#+=\t\n\r]/g;

function encoded(text: string): string {
  return text.replace(UNSAFE_IN_QUERY_STRING, (character) =>
    encodeURIComponent(character)
  );
}

function groupFilter(group: Query, top: boolean): string {
  const head = `${group.not === true ? "not." : ""}${group.combinator}`;
  const parts = group.rules
    .map((node) =>
      isGroup(node) ? groupFilter(node, false) : ruleFilter(node)
    )
    .join(",");
  // The outermost group is a query *parameter* (`and=(...)`); a nested one is a function
  // call inside the parameter's value (`or(...)`). So only the outermost is encoded, which
  // is also what keeps anything from being encoded twice.
  return top ? `${head}=${encoded(`(${parts})`)}` : `${head}(${parts})`;
}

/**
 * The query as a PostgREST filter parameter, or `null` if it is incomplete.
 *
 * ```
 * and=(first_name.ilike.*PE*,or(last_name.eq.GUINESS,actor_id.gt.150))
 * ```
 *
 * This is `RightPane.recursiveRulesExtraction` moved out of the component and given a
 * type. An ordinary filter is still, character for character, the one the old code
 * produced, and the tests pin it. The old code did not encode or escape anything, so a
 * value with one of the characters named above did not reach the database as typed.
 *
 * The result is ready to go into a URL. Do not encode it again. `exportFileName` decodes
 * it, because the URL is where a file's name comes from.
 */
export function buildFilterParam(query: Query): Nullable<string> {
  return isCompleteQuery(query) ? groupFilter(query, true) : null;
}

/**
 * The filter that selects the one row with this primary key, for a PATCH or a DELETE.
 *
 * ```
 * and=(actor_id.eq.1,film_id.eq.23)
 * ```
 *
 * It is a filter like any other, composed by the same functions with the same quoting and
 * the same encoding. Until now `DataTable` wrote this one by hand with neither, so a write to
 * the row `A+B` went to the row `A B`, and one to `("A)", 1)` went to every row of group `A`.
 *
 * Two things differ from a filter out of the builder. A key is never incomplete: the empty
 * string is a value a row can have, and `isCompleteQuery` would refuse it. And it stays
 * inside `and=(...)` even for one column. Written as `column=eq.value`, a column called
 * `limit`, `offset`, `columns` or `on_conflict` is read by PostgREST 16.3 as that parameter
 * and not as a filter, so the write would reach every row in the table.
 */
export function buildKeyFilterParam(
  key: ReadonlyArray<readonly [column: string, value: RuleValue]>
): string {
  return groupFilter(
    {
      combinator: "and",
      rules: key.map(([field, value]) => ({ field, operator: "=", value })),
    },
    true
  );
}
