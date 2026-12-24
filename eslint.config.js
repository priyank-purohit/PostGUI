import comments from "@eslint-community/eslint-plugin-eslint-comments/configs";
import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

/**
 * ESLint 10 flat config. See docs/adr/0001-stack.md, decisions 4-6, for the reasoning:
 * the `any` in this codebase is almost never spelled `any` at the point where it does
 * damage, so the rules that matter (`no-unsafe-assignment`, `no-unsafe-member-access`,
 * `no-unsafe-call`, `no-unsafe-argument`, `no-unsafe-return`) all need the TypeScript
 * type checker. That is why this is typescript-eslint in `strictTypeChecked` mode with
 * `projectService`, and why Biome -- which cannot yet answer "what is the inferred type
 * of this expression" -- is configured for formatting only, in biome.json.
 *
 * **Batch 10 removed the grace period.** From batch 2 until batch 9 this file carried two
 * exemptions: a `**\/*.{js,jsx,cjs,mjs}` block that re-declared every rule at "warn", and
 * an explicit `legacyTypeScriptFiles` list naming the three pre-2026 `.tsx` files and the
 * rules they tripped. They existed so that 2,072 findings in code nobody was rewriting
 * yet stayed visible and counted without blocking the batch that had to fix them, and the
 * count was ratcheted down by `--max-warnings` in the `lint` script: 2072, 1491, 1474,
 * 1473, 1108, 874, 586, 434, 0. Both lists are gone, along with the two helper functions
 * that built the first one, and `--max-warnings 0` is what holds the line now. There is
 * one rule set, it applies to every file, and every finding is an error.
 */

const typeChecked = [
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
];

/**
 * `eslint-plugin-react-hooks`, deferred here from batch 2 on the grounds that the
 * codebase contained no hooks at all -- every component was a React 16 class, so the
 * rules had nothing to find. Batch 4 changed that: `src/api/hooks.ts` and the `DbSchema`
 * wrapper at the bottom of `src/components/DbSchema.tsx` are the first hook call sites
 * in the repository, and `rules-of-hooks` is exactly the class of mistake that is
 * invisible until it misbehaves at runtime.
 *
 * Until batch 10 only the two long-standing rules were enabled. Version 7 of the plugin
 * folded the React Compiler's own rules -- `immutability`, `purity`, `refs`, `globals`,
 * `static-components`, `preserve-manual-memoization`, `set-state-in-render`,
 * `error-boundaries` and seven more -- into the same `recommended` preset, and this
 * batch is where ADR 0001 puts the compiler, so this is where they belong.
 *
 * The comment that used to sit here said they "fire in the hundreds on 2019 class
 * components". That was a guess and it was wrong by two orders of magnitude, in a way
 * worth writing down: these rules do not look at class components at all. Switched on
 * against this tree, the entire preset produced **eight** findings, all of one rule. There
 * have been no class components since batch 16, and it still produces the same eight.
 *
 * ## The one exception
 *
 * `set-state-in-effect` is **off**, and it is the only rule in this repository that is
 * switched off rather than obeyed. It flags eight sites:
 *
 *   src/components/RightPane.tsx   3   the address-keyed effect: clears the rows and the
 *                                      composed URL, then fires the row mutation
 *   src/components/Screen.tsx      2   the database-change effect: resets the columns,
 *                                      the schema and the session
 *   src/components/NewRow.tsx      1   clears the form when the dialog opens
 *   src/components/HistoryPane.tsx 1
 *   src/components/Downloads.tsx   1
 *
 * Every one of them is "a prop changed, so reset the state derived from it", and the
 * rule is right that an effect is not the best expression of that -- React's answer is a
 * `key`, or deriving during render. But the first two are the load-bearing architecture
 * of batches 7 and 9, pinned by `RightPane.test.tsx`'s re-render guard and
 * `router.test.tsx`; re-expressing them is a design change, not a lint fix, and it is
 * not what a batch that also moved React two majors should be doing on the way past.
 * Batch 11 owns it.
 *
 * The rule recognises a `useState` setter and nothing else, so the count leaves out five
 * places that `dispatch` to a reducer from an effect: three in `Circles.tsx`, which measures
 * the DOM, and two in `DbSchema.tsx`, which are explained on `SchemaState.news` there.
 *
 * It is named here rather than disabled at the eight call sites deliberately: eight
 * `eslint-disable` comments would read as eight unrelated local decisions instead of one
 * piece of outstanding work.
 */
const reactHooksRules = {
  ...reactHooks.configs.recommended.rules,
  "react-hooks/set-state-in-effect": "off",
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

export default defineConfig([
  globalIgnores([
    "dist/**",
    "build/**",
    "coverage/**",
    "node_modules/**",
    "patches/**",
    "public/**",
    "report/**",
    // Written by the end-to-end run. A failed one puts Playwright's trace viewer, which is
    // JavaScript, in the first of these, and the next `pnpm lint` would report it.
    "playwright-report/**",
    "test-results/**",
    // Claude Code's agent worktrees: whole checkouts of this repository. Linting them with
    // type information from here runs Node out of memory. Biome skips them via .gitignore.
    ".claude/worktrees/**",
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
        // `allowDefaultProject` names the files that are linted with type information
        // but are not in `tsconfig.json`'s program. There is one: this file. It stopped
        // being in the program when batch 10 removed `allowJs`, and the alternative --
        // leaving it as the only file in the repository nothing type-checks -- is worse
        // than one entry in a list.
        projectService: {
          allowDefaultProject: ["eslint.config.js"],
        },
        tsconfigRootDir: import.meta.dirname,
      },
      globals: { ...globals.browser },
    },
  },

  // ---------------------------------------------------------------------------------
  // One rule set, every file, every finding an error.
  //
  // `.js` is in the glob for exactly one file -- this one. Nothing under `src/` is
  // JavaScript any more (batch 10), and `tsconfig.json` has dropped `allowJs`, so this
  // config is outside the TypeScript program; `allowDefaultProject` above is what gets
  // it type information anyway, so it is held to the same standard as everything it
  // configures rather than being the one unlinted file in the repository.
  // ---------------------------------------------------------------------------------
  {
    files: ["**/*.{ts,tsx,js}"],
    extends: typeChecked,
    plugins: { "react-hooks": reactHooks },
    rules: { ...houseRules, ...reactHooksRules },
  },

  // Build and lint configuration runs in node, not the browser.
  {
    files: ["vite.config.ts", "eslint.config.js"],
    languageOptions: { globals: { ...globals.node } },
  },

  // Vitest injects its API as globals (see `test.globals` in vite.config.ts).
  {
    files: ["**/*.test.{ts,tsx}", "src/setupTests.ts"],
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
