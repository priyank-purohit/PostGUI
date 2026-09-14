import comments from "@eslint-community/eslint-plugin-eslint-comments/configs";
import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

/**
 * ESLint 9 flat config. See docs/adr/0001-stack.md, decisions 4-6, for the reasoning:
 * the `any` in this codebase is almost never spelled `any` at the point where it does
 * damage, so the rules that matter (`no-unsafe-assignment`, `no-unsafe-member-access`,
 * `no-unsafe-call`, `no-unsafe-argument`, `no-unsafe-return`) all need the TypeScript
 * type checker. That is why this is typescript-eslint in `strictTypeChecked` mode with
 * `projectService`, and why Biome -- which cannot yet answer "what is the inferred type
 * of this expression" -- is configured for formatting only, in biome.json.
 */

/** "error" | "warn" | "off" | 0 | 1 | 2 | [severity, ...options] -> "error" | "warn" | "off" */
const severityOf = (value) => {
  const severity = Array.isArray(value) ? value[0] : value;
  return ["off", "warn", "error"][severity] ?? severity;
};

/**
 * Flatten a list of flat configs into one rules object, then set every rule to "warn".
 *
 * Rules switched *off* are dropped rather than merged, which is the whole subtlety here.
 * typescript-eslint ships `eslint-recommended`, a block scoped to `**\/*.ts` whose job is
 * to turn 18 core rules off (the compiler already covers them) and 4 on (`no-var`,
 * `prefer-const`, `prefer-rest-params`, `prefer-spread`). Merging it naively either
 * silences the 4 or leaves `no-undef` at "error", depending on which way the merge falls.
 * Both happened on the way to this version.
 */
const everythingAsWarnings = (configs) =>
  Object.fromEntries(
    configs
      .flatMap((config) => Object.entries(config.rules ?? {}))
      .filter(([, value]) => severityOf(value) !== "off")
      .map(([name, value]) => [
        name,
        Array.isArray(value) ? ["warn", ...value.slice(1)] : "warn",
      ]),
  );

const typeChecked = [js.configs.recommended, ...tseslint.configs.strictTypeChecked];

/**
 * `eslint-plugin-react-hooks`, deferred here from batch 2 on the grounds that the
 * codebase contained no hooks at all -- every component was a React 16 class, so the
 * rules had nothing to find. Batch 4 changed that: `src/api/hooks.ts` and the `DbSchema`
 * wrapper at the bottom of `src/components/DbSchema.tsx` are the first hook call sites
 * in the repository, and `rules-of-hooks` is exactly the class of mistake that is
 * invisible until it misbehaves at runtime.
 *
 * Only the two long-standing rules are enabled. Version 7 of the plugin folded in the
 * React Compiler's lint rules (`immutability`, `purity`, `static-components`,
 * `set-state-in-render`, and ten more) under the same `recommended` preset, and those
 * describe a target this codebase has not reached -- they fire in the hundreds on 2019
 * class components that are not going to be rewritten by a React version bump. ADR 0001
 * puts the React Compiler in batch 10; the rest of this preset belongs with it, which is
 * also where the `.js` grace list is deleted.
 */
const reactHooksRules = {
  "react-hooks/rules-of-hooks": "error",
  "react-hooks/exhaustive-deps": "warn",
};

/** Rules this repo sets itself, on top of strictTypeChecked. */
const houseRules = {
  /**
   * ADR 0001, decision 6: ban `as`.
   *
   * A type assertion silences the checker at exactly the boundary where the checker was
   * the only thing between a malformed PostgREST response and a TypeError in a component
   * -- `primary_keys()` returning `[]` is the worked example.
   *
   * Two carve-outs, both deliberate:
   *   - `as const` is exempt. The rule skips const assertions when assertionStyle is
   *     "never", because a const assertion narrows rather than widens and cannot lie
   *     about a type.
   *   - `satisfies` is the preferred replacement wherever an assertion was reaching for
   *     "check this against a type but keep the literal narrow".
   *
   * The escape hatch is an eslint-disable comment, and `eslint-comments/require-
   * description` below makes the justification mandatory rather than optional -- so
   * every surviving assertion is greppable AND carries a written reason. As of batch 2
   * there are no type assertions left to grep: the ban lands on a clean tree.
   */
  "@typescript-eslint/consistent-type-assertions": [
    "error",
    { assertionStyle: "never" },
  ],

  /**
   * `throw redirect({ to: ... })` is TanStack Router's only way to redirect from a
   * route's `beforeLoad`, and what `redirect()` returns is a `Response` carrying the
   * navigation options -- not an `Error`. The rule is right in general (a thrown
   * non-Error loses the stack) and wrong about this one type, so the type is named
   * rather than the rule switched off. `src/router.tsx` is the only caller.
   */
  "@typescript-eslint/only-throw-error": [
    "error",
    { allow: [{ from: "lib", name: "Response" }] },
  ],
};

/**
 * The TypeScript files that predate this programme.
 *
 * The batch-2 plan assumed the untyped/typed split matched the .js/.ts split, and that
 * only the .js files would need a warning-level grace period. It does not: most of these
 * are 2019 code that happens to carry a .tsx extension, and under strictTypeChecked they
 * produced 350 findings between them -- the majority in the `no-unsafe-*` /
 * `no-explicit-any` family, i.e. exactly the work batches 3 and 10 exist to do.
 *
 * So they get the same treatment as the .js files: reported, counted, not a gate. The
 * list is explicit rather than a glob, so any *new* .ts/.tsx file is held to the full
 * standard from its first line, and the rule list below is exactly what these files trip
 * today, so a *new* kind of violation in one of them still errors.
 *
 * Batch 3 removed two entries. `src/utils/library.ts` came off because typing the
 * config accessors against a Zod schema took it from 114 findings to zero, and
 * `src/components/LeftPane.tsx` came off because DbSchema became TypeScript and its
 * props could stop being `Function`. Batch 9 removed two more:
 * `src/components/HistoryPane.tsx` (117 findings) was rewritten on route history, and
 * `src/components/App.tsx` (35) lost its class, its `parseURL` and its sixteen
 * `this.method.bind(this)` lines to `src/router.tsx` and `src/components/Screen.tsx`.
 * All four are now held to the full standard.
 */
const legacyTypeScriptFiles = [
  "src/components/DbPicker.tsx",
  "src/components/LoginDialog.tsx",
  "src/components/SubmitButton.tsx",
];

/** Rules the files above violate today. Batch 10 deletes these entries one by one. */
const legacyTypeScriptRules = [
  "@typescript-eslint/no-confusing-void-expression",
  "@typescript-eslint/no-deprecated",
  "@typescript-eslint/no-empty-object-type",
  "@typescript-eslint/no-explicit-any",
  "@typescript-eslint/no-floating-promises",
  "@typescript-eslint/no-unnecessary-boolean-literal-compare",
  "@typescript-eslint/no-unnecessary-condition",
  "@typescript-eslint/no-unnecessary-type-conversion",
  "@typescript-eslint/no-unsafe-argument",
  "@typescript-eslint/no-unsafe-assignment",
  "@typescript-eslint/no-unsafe-call",
  "@typescript-eslint/no-unsafe-function-type",
  "@typescript-eslint/no-unsafe-member-access",
  "@typescript-eslint/no-unsafe-return",
  "@typescript-eslint/restrict-plus-operands",
  "@typescript-eslint/unbound-method",
  "no-var",
  "prefer-const",
];

export default defineConfig([
  globalIgnores([
    "dist/**",
    "build/**",
    "coverage/**",
    "node_modules/**",
    "patches/**",
    "public/**",
    "report/**",
  ]),

  // Every disable directive must say why. Without this the `as` ban above is advisory:
  // a bare `// eslint-disable-next-line` would switch it off with no record of the
  // reason. `require-description` rejects a directive with no `-- <justification>`, and
  // `reportUnusedDisableDirectives` stops stale ones accumulating.
  comments.recommended,
  {
    linterOptions: { reportUnusedDisableDirectives: "error" },
    rules: {
      "@eslint-community/eslint-comments/require-description": "error",
    },
  },

  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
      globals: { ...globals.browser },
    },
  },

  // ---------------------------------------------------------------------------------
  // TypeScript: findings are errors.
  // ---------------------------------------------------------------------------------
  {
    files: ["**/*.{ts,tsx}"],
    extends: typeChecked,
    plugins: { "react-hooks": reactHooks },
    rules: { ...houseRules, ...reactHooksRules },
  },

  // ---------------------------------------------------------------------------------
  // JavaScript: the same rules, reported as warnings.
  //
  // 15 source files are still untyped JavaScript. Under type-aware linting every value
  // that flows out of them is `any`, which produces well over a thousand findings that
  // have nothing to do with this batch. Fixing them here would make an already-atomic
  // toolchain swap unreviewable, and switching the rules off would lose the inventory.
  // So they report at "warn": visible, counted, and capped by --max-warnings in the
  // `lint` script so the number can only go down. Batch 10 converts these files to
  // TypeScript and deletes this block.
  // ---------------------------------------------------------------------------------
  {
    files: ["**/*.{js,jsx,cjs,mjs}"],
    extends: typeChecked,
    plugins: { "react-hooks": reactHooks },
    rules: everythingAsWarnings([
      ...typeChecked,
      { rules: houseRules },
      { rules: reactHooksRules },
    ]),
  },

  // The 2019 TypeScript files, on the same footing. See the comment on
  // `legacyTypeScriptFiles`.
  {
    files: legacyTypeScriptFiles,
    rules: Object.fromEntries(
      legacyTypeScriptRules.map((rule) => [rule, "warn"]),
    ),
  },

  // Build and lint configuration runs in node, not the browser.
  {
    files: ["vite.config.ts", "eslint.config.js"],
    languageOptions: { globals: { ...globals.node } },
  },

  // Vitest injects its API as globals (see `test.globals` in vite.config.ts).
  {
    files: ["**/*.test.{js,jsx,ts,tsx}", "src/setupTests.js"],
    languageOptions: {
      globals: {
        afterAll: "readonly",
        afterEach: "readonly",
        beforeAll: "readonly",
        beforeEach: "readonly",
        describe: "readonly",
        expect: "readonly",
        it: "readonly",
        test: "readonly",
        vi: "readonly",
      },
    },
  },
]);
