/**
 * `src/data/config.json`, typed and validated.
 *
 * Batch 2 found that converting `require("../utils/library.ts")` into a real import did
 * not reveal any types, because `library.ts` had none to give: `getValueFromConfig`
 * returned `JSON.parse(JSON.stringify(configFile))`, which is `any` by definition, and
 * `getDbConfig` / `getTableConfig` / `getColumnConfig` all inherited it. That single
 * expression was the origin of a large share of the repository's lint inventory -- a
 * deployment-time JSON file is a boundary just as much as an HTTP response is.
 *
 * So the file is parsed once, here, against a schema. A malformed `config.json` now says
 * so on the console instead of producing `undefined`s that surface as a blank screen.
 */
import { z } from "zod";

import configFile from "../config.json";

/** Per-column display and editing rules, from `columnRules` / `columnRulesGlobal`. */
export const columnRuleSchema = z.looseObject({
  rename: z.string().optional(),
  description: z.string().optional(),
  type: z.string().optional(),
  input: z.string().optional(),
  values: z.array(z.string()).optional(),
  validation: z.record(z.string(), z.unknown()).optional(),
  defaultValue: z.union([z.string(), z.number(), z.boolean()]).optional(),
  operators: z.array(z.string()).optional(),
  visible: z.boolean().optional(),
  editable: z.boolean().optional(),
  widthPx: z.number().optional(),
  minWidthPx: z.number().optional(),
  maxWidthPx: z.number().optional(),
});

/** Per-table rules, from `tableRules`. */
export const tableRuleSchema = z.looseObject({
  rename: z.string().optional(),
  description: z.string().optional(),
  visible: z.boolean().optional(),
  defaultWidthPx: z.number().optional(),
  defaultViewColumns: z.array(z.string()).optional(),
  columnRules: z.record(z.string(), columnRuleSchema).optional(),
});

export const configDatabaseSchema = z.looseObject({
  title: z.string(),
  url: z.string(),
  publicDbAcessType: z.string().default("read"),
  foreignKeySearch: z.boolean().default(false),
  primaryKeyFunction: z.boolean().default(false),
  regexSupport: z.boolean().default(false),
  tableRules: z.record(z.string(), tableRuleSchema).optional(),
  columnRulesGlobal: z.record(z.string(), columnRuleSchema).optional(),
});

export const configSchema = z.looseObject({
  databases: z.array(configDatabaseSchema).default([]),
  logoUrl: z.string().nullable().default(null),
  seq_column_names: z.array(z.string()).default([]),
  errorMsg: z.string().default("ERROR"),
});

export type IColumnRule = z.infer<typeof columnRuleSchema>;
export type ITableRule = z.infer<typeof tableRuleSchema>;
export type IConfigDatabase = z.infer<typeof configDatabaseSchema>;
export type IConfig = z.infer<typeof configSchema>;

const EMPTY_CONFIG: IConfig = {
  databases: [],
  logoUrl: null,
  seq_column_names: [],
  errorMsg: "ERROR",
};

function load(): IConfig {
  const parsed = configSchema.safeParse(configFile);
  if (parsed.success) {
    return parsed.data;
  }
  // Not a thrown error: a broken `databases` entry should not stop the app booting, it
  // should show up as "no databases configured" plus an explanation in the console.
  console.error(
    "src/data/config.json does not match the expected shape; falling back to an empty configuration.\n" +
      z.prettifyError(parsed.error),
  );
  return EMPTY_CONFIG;
}

/** The whole file, parsed once at module load. */
export const config: IConfig = load();
