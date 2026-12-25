import {
  columnRuleSchema,
  config,
  configDatabaseSchema,
  configSchema,
  tableRuleSchema,
  type IColumnRule,
  type IConfig,
  type IConfigDatabase,
  type ITableRule,
} from "../data/models/configModel";

import type { Field, ValueEditorType } from "react-querybuilder";

import type { OpenApiDefinitions } from "../api/schemas";
import { operatorOptions } from "./queryRules";

////////////////////////////////////////////////////////////////////////////////////////////////////
// Config Methods
////////////////////////////////////////////////////////////////////////////////////////////////////
//
// These five functions used to be the single largest source of `any` in the repository.
// `getValueFromConfig` returned `JSON.parse(JSON.stringify(configFile))` -- `any` by
// construction -- and the four accessors below inherited it, so every `lib.getDbConfig(
// ..., "url")` in the tree was an `any` that happened to be a string.
//
// They are now generic over the *declared* keys of the config schema in
// `data/models/configModel.ts`, so `getDbConfig(0, "url")` is `string | null` and
// `getDbConfig(0, "foreignKeySearch")` is `boolean | null`, decided by the compiler
// rather than by hope. Reading a key that is not in the schema is a compile error in
// TypeScript, and behaves exactly as before in the `.js` files that are not yet checked.

/** `undefined` and `null` mean the same thing to every caller here: "not configured". */
type Defined<T> = NonNullable<T>;

// `.shape` is the schema's *declared* keys. The schemas are `looseObject`s, so unknown
// keys survive validation at runtime, but `keyof IConfig` on a loose object widens to
// `string` -- reading `.shape` instead keeps the accessors' key unions precise.
export type ConfigKey = keyof typeof configSchema.shape;
export type DatabaseConfigKey = keyof typeof configDatabaseSchema.shape;
export type TableConfigKey = keyof typeof tableRuleSchema.shape;
export type ColumnConfigKey = keyof typeof columnRuleSchema.shape;

// Returns value of KEY from config file
export function getValueFromConfig<K extends ConfigKey>(
  key: K
): Defined<IConfig[K]> | null {
  return config[key] ?? null;
}

/** The configured databases. Always an array -- an unreadable config yields `[]`. */
export function getDatabases(): Array<IConfigDatabase> {
  return config.databases;
}

// Returns value of OPTION for specific DBINDEX
// NOTE: check for null value when this function is used
export function getDbConfig<K extends DatabaseConfigKey>(
  dbIndex: number,
  option: K
): Defined<IConfigDatabase[K]> | null {
  const database = config.databases[dbIndex];
  if (database === undefined) {
    return null;
  }
  return database[option] ?? null;
}

// Returns value of OPTION for specific TABLE and DBINDEX
// NOTE: check for null value when this function is used
export function getTableConfig<K extends TableConfigKey>(
  dbIndex: number,
  table: string,
  option: K
): Defined<ITableRule[K]> | null {
  const rule = getDbConfig(dbIndex, "tableRules")?.[table];
  if (rule === undefined) {
    return null;
  }
  return rule[option] ?? null;
}

// Returns value of OPTION for specific COLUMN and DBINDEX .. from the defined global configs
// NOTE: do not use this function, it is called automatically from the getColumnConfig() function
export function getColumnConfigGlobal<K extends ColumnConfigKey>(
  dbIndex: number,
  column: string,
  option: K
): Defined<IColumnRule[K]> | null {
  const rule = getDbConfig(dbIndex, "columnRulesGlobal")?.[column];
  if (rule === undefined) {
    return null;
  }
  return rule[option] ?? null;
}

// Returns value of OPTION for specific TABLE and COLUMN and DBINDEX
// NOTE: check for null value when this function is used
export function getColumnConfig<K extends ColumnConfigKey>(
  dbIndex: number,
  table: string,
  column: string,
  option: K
): Defined<IColumnRule[K]> | null {
  const rule = getTableConfig(dbIndex, table, "columnRules")?.[column];
  const value = rule?.[option];
  // A table-level rule that does not mention this option falls through to the
  // database-wide `columnRulesGlobal`, exactly as the original did via its `catch`.
  return value ?? getColumnConfigGlobal(dbIndex, column, option);
}

// Returns true iff COLUMN is part of the default columns defined for TABLE and DBINDEX
export function isColumnInDefaultView(
  dbIndex: number,
  table: string,
  column: string
): Nullable<boolean> {
  const defaultColumns = getTableConfig(dbIndex, table, "defaultViewColumns");
  if (defaultColumns === null) {
    return null;
  }
  return inArray(column, defaultColumns);
}

////////////////////////////////////////////////////////////////////////////////////////////////////
// Query Builder Methods
////////////////////////////////////////////////////////////////////////////////////////////////////
//
// This block used to hand jQuery-QueryBuilder its four configuration objects --
// `getQBRules`, `getQBLang`, `getQBOperators` and `getQBFilters`. Batch 7 replaced the
// builder with `react-querybuilder`, so three of them are gone (an empty query is
// `EMPTY_QUERY` in `utils/queryRules.ts`, the operator table and its labels are there
// too) and the fourth became `getQueryFields` below.

/** The data types PostGUI recognises. Everything else is treated as text. */
export type ColumnDatatype =
  "string" | "integer" | "double" | "boolean" | "array";

/**
 * One column, as the query builder sees it.
 *
 * A react-querybuilder `Field` plus `datatype`. The extra property is not decoration:
 * `NewRow` needs to know whether to `Number()` a typed-in value before POSTing it, and
 * react-querybuilder's `Field` has nowhere to say so -- it describes how to *edit* a
 * value, not what the column holds.
 *
 * `holdsJson` is beside `datatype` and not one of its values because it changes nothing about
 * filtering: a `json` or `jsonb` column is offered the text operators, as it always was.
 */
export type QueryField = Field & {
  datatype: ColumnDatatype;
  holdsJson?: boolean;
};

/**
 * PostgREST's OpenAPI `type` (or a `config.json` override) -> a `ColumnDatatype`.
 *
 * **This function is why the landing route renders.** The old code did this:
 *
 * ```ts
 * type = pgRestType === "number" || pgRestType === "numeric" ? "double" : pgRestType;
 * ```
 *
 * -- i.e. it passed every other OpenAPI type through untouched, straight into
 * jQuery-QueryBuilder's `filters` option, which validates it against a closed list and
 * throws `ConfigError: Invalid type "array"` on anything else. The throw was unhandled,
 * so React unmounted the whole tree and `http://127.0.0.1:8771/` was a white screen
 * whenever the first table in the OpenAPI `definitions` had an array column. On a freshly
 * reset pagila that is `film`, whose `special_features` is `text[]`, which PostgREST types
 * as `"array"` -- so the landing route was blank and every batch since 4a navigated around
 * it.
 *
 * The mapping is now total: an unrecognised type -- including one that does not exist yet,
 * and including a column PostgREST gives no `type` at all (pagila's `actor_info.film_info`
 * is `jsonb`, which arrives with a `format` and no `type`) -- reads as text and gets the
 * text operators. A query builder that cannot filter a column perfectly is useful; one
 * that unmounts the application is not.
 */
function datatypeOf(openApiType: Nullable<string>): ColumnDatatype {
  switch (openApiType) {
    case "integer":
      return "integer";
    case "number":
    case "numeric":
    case "double":
      return "double";
    case "boolean":
      return "boolean";
    case "array":
      return "array";
    default:
      return "string";
  }
}

/**
 * The operators each datatype offers, in the order they appear in the dropdown.
 *
 * Text, numeric and boolean are the 2019 sets renamed into react-querybuilder's
 * vocabulary -- same operators, same order, same omissions. (`between`, `beginsWith`,
 * `endsWith` and the negated string operators are react-querybuilder defaults that
 * PostGUI does not offer, because `translateOperatorToPostgrest` never had an entry for
 * them. PostgREST can express all of them; adding them is a small, separate change.)
 *
 * **`array` is new**, and is the substantive decision in this batch's type mapping. A
 * PostgreSQL array column is a legitimate thing to filter on, and PostgREST gives it
 * three operators of its own -- `cs` (`@>`, contains), `cd` (`<@`, is contained by) and
 * `ov` (`&&`, overlaps) -- each taking an array literal. Those three plus the two null
 * tests are the set, and the two omissions are deliberate:
 *
 * - **No `=` / `!=`.** Equality against a whole array is a comparison the user almost
 *   never wants (order and duplicates count) and it is the one place where getting the
 *   `{a,b}` literal's quoting wrong silently changes the answer rather than erroring.
 *   `arrayContains` with every element is the same query, spelled safely.
 * - **No `contains` in the string sense.** `ilike` on a `text[]` is a type error at the
 *   database, and offering an operator that always 500s is worse than not offering it.
 *
 * The three array operators take the same comma-separated list `in` already takes --
 * `Trailers,Commentaries` -- so no new input affordance is needed; `buildFilterParam`
 * wraps it in `{}`.
 */
function defaultOperatorsFor(datatype: ColumnDatatype): Array<string> {
  switch (datatype) {
    case "integer":
    case "double":
      return ["=", "!=", ">", "<", ">=", "<=", "notNull", "null", "in"];
    case "boolean":
      return ["=", "!=", "notNull", "null", "in"];
    case "array":
      return [
        "arrayContains",
        "arrayContainedBy",
        "arrayOverlaps",
        "notNull",
        "null",
      ];
    case "string":
      return ["=", "!=", "notNull", "null", "in", "contains"];
  }
}

/**
 * `config.json`'s `input` -> react-querybuilder's `valueEditorType`.
 *
 * The two vocabularies overlap almost exactly; `radio` is the one jQuery-QueryBuilder
 * name react-querybuilder does not have, and it becomes a select. Anything unrecognised
 * becomes a text box rather than an error -- same principle as `datatypeOf`.
 */
function valueEditorFor(input: Nullable<string>): ValueEditorType {
  switch (input) {
    case "select":
    case "radio":
      return "select";
    case "checkbox":
      return "checkbox";
    case "textarea":
      return "textarea";
    default:
      return "text";
  }
}

/**
 * The columns of `table`, described for the query builder.
 *
 * Was `getQBFilters`. Same three sources in the same order of precedence -- an explicit
 * `config.json` column rule wins, PostgREST's OpenAPI `definitions` fill in what the
 * config does not say, and the defaults above fill in the rest.
 */
export function getQueryFields(
  dbIndex: number,
  table: string,
  columns: Array<string>,
  definitions: Nullable<OpenApiDefinitions> = null
): Array<QueryField> {
  if (columns.length <= 0) {
    // No table is selected yet. The pane that renders the builder is hidden in that
    // state, so this is what the builder shows for the one frame between a table being
    // clicked and its columns arriving.
    return [
      {
        name: "error",
        label: "ERROR: select a view...",
        datatype: "string",
        operators: operatorOptions(defaultOperatorsFor("string")),
      },
    ];
  }

  const fields: Array<QueryField> = [];
  for (const column of columns) {
    const configuredType = getColumnConfig(dbIndex, table, column, "type");
    const described = definitions?.[table]?.properties[column];
    const openApiType = described?.type ?? null;
    const datatype = datatypeOf(configuredType ?? openApiType);

    const configuredOperators = getColumnConfig(
      dbIndex,
      table,
      column,
      "operators"
    );
    const operatorNames = configuredOperators ?? defaultOperatorsFor(datatype);

    const values = getColumnConfig(dbIndex, table, column, "values");
    const defaultValue = getColumnConfig(
      dbIndex,
      table,
      column,
      "defaultValue"
    );
    const regexAllowed = getDbConfig(dbIndex, "regexSupport") === true;

    fields.push({
      name: column,
      label: getColumnConfig(dbIndex, table, column, "rename") ?? column,
      datatype,
      ...(described?.format === "json" || described?.format === "jsonb"
        ? { holdsJson: true }
        : {}),
      // `regex` was pushed onto the string operator list when the database declared
      // `regexSupport`; same rule, one place instead of two.
      operators: operatorOptions(
        regexAllowed && datatype === "string"
          ? [...operatorNames, "matchesRegex"]
          : operatorNames
      ),
      valueEditorType: valueEditorFor(
        getColumnConfig(dbIndex, table, column, "input")
      ),
      // `text`, not `number`, for the numeric types. That is what the old code forced
      // (`input: type === "integer" || type === "double" ? "text" : ...`), and it is what
      // makes `in` usable: a number input cannot hold `1,2,3`. Under jQuery-QueryBuilder
      // it could not be submitted either -- the integer validator rejected the list and
      // `getRules()` returned null, so numeric `in` has never worked until now.
      inputType: "text",
      ...(values === null
        ? {}
        : { values: values.map((value) => ({ name: value, label: value })) }),
      ...(defaultValue === null ? {} : { defaultValue }),
    });
  }

  return fields;
}

////////////////////////////////////////////////////////////////////////////////////////////////////
// Other Methods
////////////////////////////////////////////////////////////////////////////////////////////////////
//
export function isJsonString(str: string): boolean {
  try {
    JSON.parse(str);
  } catch {
    return false;
  }
  return true;
}

// searches for an array element in an array of arrays (2D only)
export function searchForArrayInArray(
  element: ReadonlyArray<unknown>,
  array: ReadonlyArray<unknown>
): number {
  for (let i = 0; i < array.length; i++) {
    const candidate = array[i];
    if (!Array.isArray(candidate)) {
      continue;
    }
    // Only search if lengths match
    if (element.length === candidate.length) {
      for (let j = 0; j < element.length; j++) {
        if (JSON.stringify(element[j]) !== JSON.stringify(candidate[j])) {
          break;
        }
        // Match FOUND, return the position of element in array .. which is index i
        if (j === element.length - 1) {
          return i;
        }
      }
    }
  }
  return -1;
}

// returns true if ELEMENT is in ARRAY
export function inArray(
  element: unknown,
  array: Maybe<ReadonlyArray<unknown>>
): boolean {
  if (array && element) {
    if (Array.isArray(element)) {
      return searchForArrayInArray(element, array) > -1;
    }
    return array.indexOf(element) > -1;
  }
  return false;
}

/*
 * `elementPositionInArray` and `moveArrayElementFromTo` were here.
 *
 * Both existed for `HistoryPane`, which used them to find a `[url, rules]` pair inside
 * its history array by deep equality and then shuffle it to the end. Batch 9 replaced
 * that array with `utils/queryHistory.ts`, where an entry is a route and "the same
 * visit" is a comparison of three named fields rather than a search for one array inside
 * another. `searchForArrayInArray` above is what `elementPositionInArray` fell back to
 * for an array element; it stays because `inArray` (still used by `Downloads`) calls it.
 */

// Opens the specified URL in a different tab
export function visitPage(url = "https://www.google.ca"): void {
  window.open(url, "_blank");
}

// Extracts the keys from a JSON string DATA
export function getKeysFromJSON(
  data: Record<string, Record<string, unknown>>
): Array<string> {
  const keys: Array<string> = [];
  for (const value of Object.values(data)) {
    keys.push(...Object.keys(value));
  }
  return keys;
}

// Extracts unique values from an array ARR
export function arrNoDup(arr: ReadonlyArray<string>): Array<string> {
  return Array.from(new Set(arr));
}
