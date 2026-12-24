/// <reference types="vitest/config" />
import {
  appendFileSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import { gzipSync } from "node:zlib";

import react from "@vitejs/plugin-react";
import type { LoggerEvent } from "babel-plugin-react-compiler";
import { defineConfig, type Plugin } from "vite";

/**
 * The React Compiler's verdict on every component and hook, and the gate that reads it.
 *
 * The compiler is silent by default: a component it cannot compile is simply left alone,
 * and the build succeeds either way. That makes "is it on?" and "what did it skip?"
 * unanswerable from the build output, which is the likeliest way to ship a configuration
 * that does nothing. `logEvent` is the plugin's own hook and reports one record per
 * function -- `CompileSuccess`, `CompileSkip` or `CompileError` -- and two things listen
 * to it.
 *
 * **The inventory**, when `REACT_COMPILER_LOG` names a file:
 *
 *   REACT_COMPILER_LOG=/tmp/compiler.log pnpm build
 *
 * `report/batches/12-react-compiler.md` quotes the run that produced this repository's.
 *
 * **The gate**, on every `pnpm build`: `compilerCoverage()` below prints one line -- how
 * many functions compiled -- and fails the build when the compiler refused one. From
 * batch 10 until `Downloads.tsx` stopped tripping it, one function component in this
 * repository was not compiled at all, for a `finally` clause, and the only way to know
 * was to run the command above and read the file. A refusal is never a build error on
 * the compiler's side; this is what makes it one on ours.
 *
 * `COMPILER_EXCEPTIONS` is for a refusal that has been looked at and accepted -- the
 * compiler's own unimplemented syntax (`category: "Todo"`) in code that is right as it
 * is. Adding a path is a decision, exactly as raising the bundle budget is: write down
 * what the compiler said and why the code stays. It is empty. An entry the compiler no
 * longer refuses fails the build too, so the list cannot go stale.
 *
 * **What the gate cannot see.** A class component: the compiler does not look at one and
 * logs nothing. Batch 16 converted the last, so a new one would be the only thing in the
 * tree this cannot report. And a `"use no memo"` directive on code that would have
 * compiled: inside a function it is a `CompileSkip`, which is not a refusal; at the top of
 * a file the compiler still logs `CompileSuccess` and then emits nothing, so the count
 * includes functions that shipped uncompiled. The directive does not hide a refusal.
 */
const COMPILER_EXCEPTIONS: ReadonlySet<string> = new Set<string>([]);

const compilerLogPath = process.env["REACT_COMPILER_LOG"];

interface CompilerRefusal {
  file: string;
  line: number | null;
  reason: string;
}

const compilerVerdicts: { compiled: number; refused: CompilerRefusal[] } = {
  compiled: 0,
  refused: [],
};

const compilerLogger = {
  logEvent(filename: string | null, event: LoggerEvent): void {
    if (compilerLogPath !== undefined && compilerLogPath !== "") {
      appendFileSync(
        compilerLogPath,
        `${event.kind}\t${filename ?? "?"}\t${JSON.stringify(event)}\n`
      );
    }
    const file = relative(process.cwd(), filename ?? "?");
    if (event.kind === "CompileSuccess") {
      compilerVerdicts.compiled += 1;
    } else if (event.kind === "CompileError") {
      const at = event.detail.primaryLocation();
      compilerVerdicts.refused.push({
        file,
        line: typeof at === "symbol" ? null : (at?.start.line ?? null),
        reason: `${event.detail.category}: ${event.detail.reason}`,
      });
    } else if (event.kind === "PipelineError") {
      compilerVerdicts.refused.push({
        file,
        line: event.fnLoc?.start.line ?? null,
        reason: `the compiler itself threw: ${event.data}`,
      });
    }
  },
};

function compilerCoverage(): Plugin {
  return {
    name: "postgui:compiler-coverage",
    apply: "build",
    buildStart() {
      compilerVerdicts.compiled = 0;
      compilerVerdicts.refused = [];
    },
    buildEnd(error) {
      if (error !== undefined) {
        return;
      }
      const { compiled, refused } = compilerVerdicts;
      const refusedFiles = new Set(refused.map((refusal) => refusal.file));
      const unexpected = refused.filter(
        (refusal) => !COMPILER_EXCEPTIONS.has(refusal.file)
      );
      const stale = [...COMPILER_EXCEPTIONS].filter(
        (file) => !refusedFiles.has(file)
      );

      console.log(
        `\nreact compiler: ${String(compiled)} functions compiled, files refused: ${String(refusedFiles.size)}`
      );
      if (compiled === 0) {
        throw new Error(
          "postgui:compiler-coverage saw no function compile. The React Compiler is not " +
            "running; check the `babel` option of @vitejs/plugin-react in this file."
        );
      }
      if (unexpected.length > 0) {
        throw new Error(
          "The React Compiler refused to compile:\n" +
            unexpected
              .map(
                (refusal) =>
                  `  ${refusal.file}${refusal.line === null ? "" : `:${String(refusal.line)}`}  ${refusal.reason}`
              )
              .join("\n") +
            "\n\nThe component or hook around each of these ships uncompiled. Either " +
            "fix what the compiler found, or -- when it is the compiler's own " +
            "unimplemented syntax and the code is right -- name the file in " +
            "COMPILER_EXCEPTIONS in vite.config.ts, with the reason."
        );
      }
      if (stale.length > 0) {
        throw new Error(
          `COMPILER_EXCEPTIONS lists ${stale.join(", ")}, which the React Compiler no ` +
            "longer refuses. Remove the entry from vite.config.ts."
        );
      }
    },
  };
}

/**
 * The performance budget, enforced by `pnpm build` -- which means by CI, because CI runs
 * it.
 *
 * ## Why a budget at all
 *
 * The bundle grew in six of the seven batches before this one and nothing noticed, because
 * nothing was watching: Rollup's own `chunkSizeWarningLimit` prints a suggestion and exits
 * 0. By batch 10 the application shipped as **one 1,550.99 kB chunk**, every byte of it
 * blocking the first paint. Batch 11 split it (see `RightPane.tsx`) and dropped `lodash`;
 * this is what stops the next batch putting it back.
 *
 * ## What is measured
 *
 * **`initialGzip` is the number that matters**, and it is measured the way a browser
 * experiences it: the entry script and stylesheet that `dist/index.html` actually
 * references, plus anything it pulls in with a `modulepreload` link -- *not* the total
 * size of `dist/`. A lazily-imported chunk costs a user nothing until something asks for
 * it, and counting it would make a split look like a regression.
 *
 * `totalGzip` is the second line of defence: it catches weight *added* and then hidden
 * behind a `lazy()`, which `initialGzip` alone would happily wave through.
 *
 * ## The numbers
 *
 * Headroom is deliberately small -- a budget with 50% slack is a budget that never fires.
 * These are roughly 6% above the measurements at the end of batch 11:
 *
 *   initial  824.51 kB raw / 258.32 kB gzipped
 *   total  1,497.92 kB raw / 458.34 kB gzipped
 *
 * At the end of batch 14, with the budget unchanged:
 *
 *   initial  828.16 kB raw / 260.04 kB gzipped
 *   total  1,534.83 kB raw / 471.69 kB gzipped
 *
 * What bought the bytes since is `@mui/x-data-grid` 9.13 -> 9.20 (batch 14) and
 * `Downloads.tsx` being compiled (batch 12), both in the lazy `DataTable` chunk.
 *
 * Raising one is a decision, not a fix. Write down what bought the bytes.
 */
const BUNDLE_BUDGET = {
  initialRawKb: 900,
  initialGzipKb: 275,
  totalRawKb: 1600,
  totalGzipKb: 490,
} as const;

interface AssetSize {
  file: string;
  raw: number;
  gzip: number;
}

const kb = (bytes: number): string => `${(bytes / 1000).toFixed(2)} kB`;

/**
 * Reads `dist/index.html` for the files the browser fetches before it can render
 * anything: the entry `<script type="module">`, the entry `<link rel="stylesheet">`, and
 * any `<link rel="modulepreload">` Vite emitted for a statically-imported chunk.
 *
 * A regex rather than an HTML parser, on purpose: the input is Vite's own generated
 * markup, not arbitrary HTML, and adding a parser to read four tags would be a dependency
 * this file does not otherwise need. If the shape of what Vite emits ever changes, the
 * check below fails loudly (no entry script found) rather than quietly measuring nothing.
 */
function initialAssets(html: string): string[] {
  const found = new Set<string>();
  const patterns = [
    /<script[^>]+src="\/([^"]+)"/g,
    /<link[^>]+rel="stylesheet"[^>]+href="\/([^"]+)"/g,
    /<link[^>]+rel="modulepreload"[^>]+href="\/([^"]+)"/g,
  ];
  for (const pattern of patterns) {
    for (const match of html.matchAll(pattern)) {
      const file = match[1];
      if (file !== undefined) {
        found.add(file);
      }
    }
  }
  return [...found];
}

function bundleBudget(): Plugin {
  let outDir = "dist";
  let root = process.cwd();

  return {
    name: "postgui:bundle-budget",
    apply: "build",
    configResolved(config) {
      outDir = config.build.outDir;
      root = config.root;
    },
    closeBundle(error) {
      // Rollup calls this after a failed build too, and hands it the failure. There is
      // nothing to measure then, and measuring anyway hid the reason: with no `dist/`
      // yet, which is every CI and Docker build, the ENOENT below replaced the error.
      if (error !== undefined) {
        return;
      }
      const dist = join(root, outDir);
      const html = readFileSync(join(dist, "index.html"), "utf8");

      const measure = (file: string): AssetSize => {
        const bytes = readFileSync(join(dist, file));
        return {
          file,
          raw: bytes.byteLength,
          gzip: gzipSync(bytes).byteLength,
        };
      };

      const initial = initialAssets(html)
        .map(measure)
        .sort((a, b) => b.raw - a.raw);
      if (initial.length === 0) {
        throw new Error(
          "postgui:bundle-budget found no entry script in dist/index.html. The build " +
            "output shape changed; fix this plugin rather than deleting it."
        );
      }

      // Everything the build emitted, lazy chunks included, read back off disk -- which
      // is also what makes the gzip figures the ones a server would send.
      const emitted = new Set(initial.map((a) => a.file));
      const all: AssetSize[] = [...initial];
      for (const file of listAssets(dist)) {
        if (!emitted.has(file)) {
          all.push(measure(file));
        }
      }
      all.sort((a, b) => b.raw - a.raw);

      const sum = (rows: AssetSize[], key: "raw" | "gzip"): number =>
        rows.reduce((total, row) => total + row[key], 0);

      const initialRaw = sum(initial, "raw");
      const initialGzip = sum(initial, "gzip");
      const totalRaw = sum(all, "raw");
      const totalGzip = sum(all, "gzip");

      const lines: string[] = ["", "bundle budget"];
      lines.push("  initial load (what dist/index.html references)");
      for (const row of initial) {
        lines.push(
          `    ${row.file.padEnd(44)} ${kb(row.raw).padStart(11)}  gzip: ${kb(row.gzip).padStart(10)}`
        );
      }
      lines.push(
        `    ${"= initial".padEnd(44)} ${kb(initialRaw).padStart(11)}  gzip: ${kb(initialGzip).padStart(10)}  budget ${String(BUNDLE_BUDGET.initialGzipKb)} kB`
      );
      lines.push(
        "  deferred (fetched on demand, not part of the initial load)"
      );
      for (const row of all.filter((a) => !emitted.has(a.file))) {
        lines.push(
          `    ${row.file.padEnd(44)} ${kb(row.raw).padStart(11)}  gzip: ${kb(row.gzip).padStart(10)}`
        );
      }
      lines.push(
        `    ${"= total shipped".padEnd(44)} ${kb(totalRaw).padStart(11)}  gzip: ${kb(totalGzip).padStart(10)}  budget ${String(BUNDLE_BUDGET.totalGzipKb)} kB`
      );
      console.log(`${lines.join("\n")}\n`);

      writeFileSync(
        join(dist, "bundle-report.json"),
        `${JSON.stringify({ initial, all, initialRaw, initialGzip, totalRaw, totalGzip, budget: BUNDLE_BUDGET }, null, 2)}\n`
      );

      const over: string[] = [];
      const check = (label: string, actual: number, budgetKb: number): void => {
        if (actual > budgetKb * 1000) {
          over.push(
            `  ${label}: ${kb(actual)} exceeds the ${String(budgetKb)} kB budget`
          );
        }
      };
      check("initial load, raw", initialRaw, BUNDLE_BUDGET.initialRawKb);
      check("initial load, gzipped", initialGzip, BUNDLE_BUDGET.initialGzipKb);
      check("total shipped, raw", totalRaw, BUNDLE_BUDGET.totalRawKb);
      check("total shipped, gzipped", totalGzip, BUNDLE_BUDGET.totalGzipKb);

      if (over.length > 0) {
        throw new Error(
          `Bundle budget exceeded:\n${over.join("\n")}\n\n` +
            "Either find the weight (dist/bundle-report.json lists every chunk) or raise " +
            "the budget in vite.config.ts deliberately, with a note saying what bought " +
            "the bytes."
        );
      }
    },
  };
}

/** Every emitted file under `dist/assets`, relative to `dist`. */
function listAssets(dist: string): string[] {
  const dir = join(dist, "assets");
  return readdirSync(dir)
    .filter((name) => name.endsWith(".js") || name.endsWith(".css"))
    .map((name) => `assets/${name}`);
}

/**
 * The port for both the dev server and `preview`: 8771 unless `POSTGUI_PORT` says
 * otherwise. `playwright.config.ts` reads the same variable with the same three lines, and
 * `.claude/scripts/devserver.sh` exports it, so none of them can disagree.
 */
const port = Number(process.env["POSTGUI_PORT"] ?? "8771");
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("POSTGUI_PORT must be a port number between 1 and 65535.");
}

export default defineConfig({
  plugins: [
    react({
      /**
       * The React Compiler, which ADR 0001 puts in this batch.
       *
       * It reaches the build through Babel -- `@vitejs/plugin-react` skips Babel
       * entirely when it has no plugins to run and leaves the transform to esbuild, and
       * naming one here is what turns Babel back on for `src/`. That is also the cost:
       * this is the first build in the programme that runs Babel over application
       * source, and it is visible in the build time.
       *
       * `target: "19"` is the default for React 19 and is written down rather than
       * inferred, because the compiler emits calls into a runtime that only exists from
       * 19 onwards (`react/compiler-runtime`). On 18 it would need
       * `react-compiler-runtime` as a separate dependency; on 19 it does not, which is
       * why the two land in the same batch.
       */
      babel: {
        plugins: [
          [
            "babel-plugin-react-compiler",
            {
              target: "19",
              logger: compilerLogger,
            },
          ],
        ],
      },
    }),

    // Fails the build when the React Compiler refuses a component or a hook. See
    // COMPILER_EXCEPTIONS above.
    compilerCoverage(),

    // Fails the build when the bundle grows past what batch 11 left it at. See
    // BUNDLE_BUDGET above for what is measured and why.
    bundleBudget(),
  ],

  /*
   * There was a `postgui:jsx-in-js` plugin here, and an `esbuildOptions.loader`
   * override beside it, from batch 2 until batch 10.
   *
   * Seven `.js` files in the application's import graph contained JSX -- a Create React
   * App habit that esbuild does not share, because esbuild picks its loader from the
   * file extension and the `.js` loader rejects JSX outright ("Expression expected").
   * `@vitejs/plugin-react` does not paper over it either: for a production build with no
   * Babel plugins to run it skipped Babel entirely and left JSX to esbuild. So the
   * plugin ran those files through `transformWithEsbuild` with the JSX loader forced,
   * ahead of Vite's own pass, and the dependency scanner -- which runs before plugins
   * and never saw it -- needed the same override or it skipped pre-bundling altogether.
   *
   * Batch 10 converted the last of those files to TypeScript, so both are gone.
   */
  build: {
    /*
     * Rollup's own size warning, raised above the largest deferred chunk.
     *
     * Its advice -- "use dynamic import() to code-split" -- is advice this build has now
     * taken: `DataTable` is 544.53 kB precisely *because* it is a separate chunk that the
     * initial load does not pay for. Leaving the warning at its 500 kB default would make
     * every successful build print a suggestion it has already acted on, and a build that
     * always prints a warning is a build whose output nobody reads. The budget above is
     * the authority on size now, and unlike this warning it fails the build.
     */
    chunkSizeWarningLimit: 600,
  },

  optimizeDeps: {
    // Without this the dependency scanner also picks up report/report.html, a generated
    // artefact that is not part of the application.
    entries: ["index.html"],
  },

  /*
   * There is no `resolve.alias` block, and the absence is worth a note because batch 2
   * needed one. `json2csv@5` shipped three entry points -- `main` (node CJS), `module`
   * (ESM that imports the node builtins `stream` and `os`) and `browser` (a UMD bundle
   * with those compiled in). webpack 4 resolves `browser` first for a web target, so
   * that is the build Create React App shipped; Vite prefers `module` whenever the
   * browser entry is not itself ESM, so it picked up the builtins, externalised them to
   * a stub, and `var Transform = stream.Transform` at module scope broke CSV export the
   * moment Downloads was imported. The alias pointed Vite back at webpack's file.
   *
   * Batch 8 deleted the dependency -- src/utils/exportFormats.ts writes the CSV, the XML
   * and the JSON -- so the workaround went with it. Nothing in this application imports
   * a node builtin any more.
   */

  server: {
    // 8771 is the default every tool in this repo assumes: .claude/scripts/devserver.sh,
    // the browser-test skill, and the screenshots in report/. A second worktree that needs
    // a server of its own sets POSTGUI_PORT. strictPort makes a clash fail loudly instead
    // of silently moving to the next port and leaving the tooling pointed at somebody
    // else's server.
    // 127.0.0.1 explicitly: Vite's default host resolves to ::1 first, and every URL in
    // this repo's tooling and screenshots is written as http://127.0.0.1:8771.
    host: "127.0.0.1",
    port,
    strictPort: true,
  },

  preview: {
    host: "127.0.0.1",
    port,
    strictPort: true,
  },

  test: {
    // The suite renders real components, so it needs a DOM.
    environment: "jsdom",
    // Batch 1 wrote the tests with bare `it` / `expect` and no jest imports, precisely so
    // they would run unchanged here.
    globals: true,
    // Swaps globalThis.fetch for the fake PostgREST in src/testUtils/postgrest.js.
    // Runs before any test module is evaluated.
    setupFiles: ["./src/setupTests.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    // Batch 3 needed `server.deps.inline: ["@tanstack/react-query"]` here, because
    // React 16.14 predates the `exports` field: Vitest hands externalised dependencies
    // to Node's ESM resolver, which could not resolve TanStack's bare
    // `import "react/jsx-runtime"`. React 18 ships an `exports` map, so it resolves.
  },
});
