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

/**
 * The global a deployment can set to replace the bundled configuration.
 *
 * `public/postgui-config.js` is a plain (non-module) script that `index.html` loads before
 * the application, so it runs first -- module scripts are deferred and classic ones are
 * not. The file shipped in the repository sets nothing; the Docker image's entrypoint
 * rewrites it from the `POSTGUI_CONFIG` environment variable or a mounted file.
 *
 * See docs/adr/0002-deployment.md. The short version: PostGUI's whole premise is that it
 * points at *someone else's* PostgREST, and `src/data/config.json` is a build-time import,
 * so without this the deployable artifact is specific to one database and the operator has
 * to run a Node toolchain to change a URL.
 */
const INJECTED_CONFIG_GLOBAL = "__POSTGUI_CONFIG__";

/**
 * Chooses between the injected configuration and the bundled one, and validates whichever
 * it picks.
 *
 * Pure and exported so that it can be tested without reloading the module graph -- `load()`
 * below runs once at import time, which is right for the application and impossible to
 * drive from a test.
 *
 * The injected value is a boundary in exactly the sense an HTTP response is: it arrives
 * from a file an operator edited, by hand, at three in the morning. It goes through the
 * same schema, and a malformed one falls back to the bundled configuration rather than to
 * nothing -- an unreadable override should not take a working deployment down with it.
 */
export function resolveConfig(bundled: unknown, injected: unknown): IConfig {
  if (injected !== undefined && injected !== null) {
    const parsed = configSchema.safeParse(injected);
    if (parsed.success) {
      return parsed.data;
    }
    console.error(
      `window.${INJECTED_CONFIG_GLOBAL} does not match the expected shape; ` +
        "falling back to the configuration built into this bundle.\n" +
        z.prettifyError(parsed.error),
    );
  }

  const parsed = configSchema.safeParse(bundled);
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

function load(): IConfig {
  // `Reflect.get` rather than a declared global: what comes back is `unknown`, which is
  // what it is, and the repository bans `as`. `globalThis` rather than `window` so that
  // the module still evaluates under Vitest's jsdom-less paths and in a worker.
  const injected: unknown = Reflect.get(globalThis, INJECTED_CONFIG_GLOBAL);
  return resolveConfig(configFile, injected);
}

/** The whole file, parsed once at module load. */
export const config: IConfig = load();
