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

import type { OpenApiDefinitions } from "../api/schemas";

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
  key: K,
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
  option: K,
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
  option: K,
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
  option: K,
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
  option: K,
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
  column: string,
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

export interface QBRules {
  condition: string;
  rules: Array<{ empty: boolean }>;
}

/** One entry of jQuery-QueryBuilder's `operators` array. */
export interface QBOperator {
  type: string;
  nb_inputs?: number;
  multiple?: boolean;
  apply_to?: Array<string>;
}

/** One entry of jQuery-QueryBuilder's `filters` array. */
export interface QBFilter {
  id: string;
  label?: Nullable<string>;
  type?: Nullable<string>;
  input?: Nullable<string>;
  value_separator?: string;
  values?: Nullable<Array<string>>;
  validation?: Nullable<Record<string, unknown>>;
  default_value?: Nullable<string | number | boolean>;
  operators?: Nullable<Array<string>>;
}

// Returns the initial query (i.e. pre-formatted default query for a table)
// Convert this into a function that loads a default entry for ALL tables
// If no rules are defined, it will return a blank default entry.
export function getQBRules(): QBRules {
  return {
    condition: "AND",
    rules: [
      {
        empty: true,
      },
    ],
  };
}

// Returns operator translations
export function getQBLang(): { operators: Record<string, string> } {
  return {
    operators: {
      regex: "matches regex",
    },
  };
}

// Returns the default operators
export function getQBOperators(): Array<QBOperator> {
  return [
    { type: "equal" },
    { type: "not_equal" },
    { type: "in" },
    { type: "not_in" },
    { type: "less" },
    { type: "less_or_equal" },
    { type: "greater" },
    { type: "greater_or_equal" },
    { type: "between" },
    { type: "not_between" },
    { type: "begins_with" },
    { type: "not_begins_with" },
    { type: "contains" },
    { type: "not_contains" },
    { type: "ends_with" },
    { type: "not_ends_with" },
    { type: "is_empty" },
    { type: "is_not_empty" },
    { type: "is_null" },
    { type: "is_not_null" },
    { type: "regex", nb_inputs: 1, multiple: false, apply_to: ["string"] },
  ];
}

// Returns a list of columns
export function getQBFilters(
  dbIndex: number,
  table: string,
  columns: Array<string>,
  definitions: Nullable<OpenApiDefinitions> = null,
): Array<QBFilter> {
  // allSupportedQBFilters are the ones present in the translateOperatorToPostgrest() method below...
  const allSupportedQBFilters = [
    "equal",
    "not_equal",
    "greater",
    "less",
    "greater_or_equal",
    "less_or_equal",
    "is_not_null",
    "is_null",
    "in",
    "contains",
  ];
  const numericQBFilters = [
    "equal",
    "not_equal",
    "greater",
    "less",
    "greater_or_equal",
    "less_or_equal",
    "is_not_null",
    "is_null",
    "in",
  ];
  const stringQBFilters = [
    "equal",
    "not_equal",
    "is_not_null",
    "is_null",
    "in",
    "contains",
  ];
  const booleanQBFilters = [
    "equal",
    "not_equal",
    "is_not_null",
    "is_null",
    "in",
  ];

  if (getDbConfig(dbIndex, "regexSupport") === true) {
    allSupportedQBFilters.push("regex");
    stringQBFilters.push("regex");
  }

  if (columns.length <= 0) {
    return [{ id: "error", label: "ERROR: select a view...", type: "string" }];
  }

  const plain_strings_query_builder: Array<QBFilter> = [];
  for (const column of columns) {
    // PostgREST DEFINITIONS can be used to supplement TYPE and OPERATORS if they're not
    // defined by the user. `definitions` is now the validated OpenAPI document's
    // `definitions` map (api/schemas.ts), so a table or column that is not in it reads
    // as `undefined` instead of throwing.
    let type: Nullable<string> = getColumnConfig(dbIndex, table, column, "type");
    if (type === null && definitions !== null) {
      const pgRestType = definitions[table]?.properties[column]?.type;
      if (pgRestType !== undefined) {
        type =
          pgRestType === "number" || pgRestType === "numeric"
            ? "double"
            : pgRestType;
      }
    }

    let operators: Nullable<Array<string>> = getColumnConfig(
      dbIndex,
      table,
      column,
      "operators",
    );
    if (operators === null && type !== null) {
      if (type === "integer" || type === "double") {
        operators = numericQBFilters;
      } else if (type === "string") {
        operators = stringQBFilters;
      } else if (type === "boolean") {
        operators = booleanQBFilters;
      } else {
        operators = allSupportedQBFilters;
      }
    }

    plain_strings_query_builder.push({
      id: column,
      label: getColumnConfig(dbIndex, table, column, "rename"),
      type: type,
      input:
        type === "integer" || type === "double"
          ? "text"
          : getColumnConfig(dbIndex, table, column, "input"),
      value_separator: ",",
      values: getColumnConfig(dbIndex, table, column, "values"),
      validation: getColumnConfig(dbIndex, table, column, "validation"),
      default_value: getColumnConfig(dbIndex, table, column, "defaultValue"),
      operators: operators,
    });
  }

  return plain_strings_query_builder;
}

// Accepts jQB operator, and returns PostgREST equivalent of it
export function translateOperatorToPostgrest(operator: string): string {
  const dict = [
    ["equal", "eq"],
    ["not_equal", "neq"],
    ["greater", "gt"],
    ["less", "lt"],
    ["greater_or_equal", "gte"],
    ["less_or_equal", "lte"],
    ["is_not_null", "not.is"],
    ["in", "in"],
    ["contains", "ilike"],
    ["regex", "rx"],
    ["is_null", "is"],
  ] as const;

  for (const [jqbOperator, postgrestOperator] of dict) {
    if (jqbOperator === operator) {
      return postgrestOperator;
    }
  }
  return "eq";
}

// Accepts PostgREST operator, and returns jQB equivalent of it
export function translateOperatorTojQB(operator: string): string {
  const dict = [
    ["eq", "equal"],
    ["neq", "not_equal"],
    ["gt", "greater"],
    ["lt", "less"],
    ["gte", "greater_or_equal"],
    ["lte", "less_or_equal"],
    ["not.s", "is_not_null"],
    ["in", "in"],
    ["ilike", "contains"],
    ["rx", "regex"],
    ["is", "is_null"],
  ] as const;

  for (const [postgrestOperator, jqbOperator] of dict) {
    if (postgrestOperator === operator) {
      return jqbOperator;
    }
  }
  return "equal";
}

// Accepts jQB operator, and returns HUMAN equivalent of it
export function translateOperatorToHuman(operator: string): string {
  const dict = [
    ["equal", "="],
    ["not_equal", "!="],
    ["greater", ">"],
    ["less", "<"],
    ["greater_or_equal", ">="],
    ["less_or_equal", "<="],
    ["is_not_null", "is not NULL"],
    ["in", "in"],
    ["contains", "CONTAINS"],
    ["regex", "matches"],
    ["is_null", "is NULL"],
  ] as const;

  for (const [jqbOperator, humanOperator] of dict) {
    if (jqbOperator === operator) {
      return humanOperator;
    }
  }
  return operator;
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
  array: ReadonlyArray<unknown>,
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
  array: Maybe<ReadonlyArray<unknown>>,
): boolean {
  if (array && element) {
    if (Array.isArray(element)) {
      return searchForArrayInArray(element, array) > -1;
    }
    return array.indexOf(element) > -1;
  }
  return false;
}

// returns index of ELEMENT is in ARRAY
export function elementPositionInArray(
  element: unknown,
  array: Maybe<ReadonlyArray<unknown>>,
): number {
  if (array && element) {
    if (Array.isArray(element)) {
      return searchForArrayInArray(element, array);
    }
    return array.indexOf(element);
  }
  return -1;
}

export function moveArrayElementFromTo<T>(
  targetArray: Array<T>,
  indexFrom: number,
  indexTo: number,
): Array<T> {
  const targetElement = targetArray[indexFrom];
  if (targetElement === undefined || indexFrom === indexTo) {
    return targetArray;
  }
  const magicIncrement = (indexTo - indexFrom) / Math.abs(indexTo - indexFrom);

  for (let e = indexFrom; e !== indexTo; e += magicIncrement) {
    const next = targetArray[e + magicIncrement];
    if (next !== undefined) {
      targetArray[e] = next;
    }
  }

  targetArray[indexTo] = targetElement;
  return targetArray;
}

// Opens the specified URL in a different tab
export function visitPage(url = "https://www.google.ca"): void {
  window.open(url, "_blank");
}

// Extracts the keys from a JSON string DATA
export function getKeysFromJSON(
  data: Record<string, Record<string, unknown>>,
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
