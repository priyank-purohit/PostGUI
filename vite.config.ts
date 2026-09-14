/// <reference types="vitest/config" />
import react from "@vitejs/plugin-react";
import { defineConfig, transformWithEsbuild, type Plugin } from "vite";

/**
 * Twelve `.js` files in the application's import graph contain JSX, plus the three `.js`
 * test files -- a Create React App habit that esbuild does not share. esbuild picks its
 * loader from the file extension, and the `.js` loader rejects JSX outright ("Expression
 * expected"). `@vitejs/plugin-react` does
 * not paper over it either: for a production build with no Babel plugins to run it skips
 * Babel entirely and leaves JSX to esbuild.
 *
 * So transform those files ahead of Vite's own esbuild pass, with the JSX loader forced.
 * Running `enforce: "pre"` leaves plain JavaScript for everything downstream, and Fast
 * Refresh still engages because the output carries the `react/jsx-runtime` import that
 * `@vitejs/plugin-react` looks for.
 *
 * Batch 10 converts these files to TypeScript, at which point this plugin can go.
 */
function jsxInJsFiles(): Plugin {
  return {
    name: "postgui:jsx-in-js",
    enforce: "pre",
    async transform(code, id) {
      if (!/\/src\/.*\.js$/.test(id.split("?")[0] ?? "")) return null;
      const result = await transformWithEsbuild(code, id, {
        loader: "jsx",
        jsx: "automatic",
      });
      // esbuild types `sourcesContent` as `(string | null)[]`, Rollup as `string[]`, so
      // the map object does not typecheck as-is. Rollup also accepts a serialised map,
      // which sidesteps the mismatch without an `as` (ADR 0001, decision 6).
      return { code: result.code, map: JSON.stringify(result.map) };
    },
  };
}

export default defineConfig({
  plugins: [jsxInJsFiles(), react()],

  optimizeDeps: {
    // Vite scans the entry HTML for bare imports before it starts, with its own esbuild
    // pass that the plugin above does not reach -- so the scanner needs the same JSX
    // loader override, or it fails on all 12 `.js` files that contain JSX and skips
    // pre-bundling entirely.
    esbuildOptions: { loader: { ".js": "jsx" } },
    // Without this the scanner also picks up report/report.html, a generated artefact
    // that is not part of the application.
    entries: ["index.html"],
  },

  resolve: {
    alias: {
      // json2csv@5 ships three entry points: `main` (node CJS), `module` (ESM that
      // imports the node builtins `stream` and `os`), and `browser` (a UMD bundle with
      // readable-stream and an os shim compiled in). webpack 4 resolves `browser` first
      // for a web target, so that is the build Create React App shipped. Vite prefers
      // `module` whenever the browser entry is not itself ESM, picks up the node
      // builtins, and externalises them to a stub -- and `var Transform =
      // stream.Transform` runs at module scope, so CSV export would break the moment
      // Downloads.js was imported. Point at the same file webpack used.
      json2csv: "json2csv/dist/json2csv.umd.js",
    },
  },

  server: {
    // 8771 is the port every tool in this repo assumes: .claude/scripts/devserver.sh,
    // the browser-test skill, and the screenshots in report/. strictPort makes a clash
    // fail loudly instead of silently moving to 8772 and leaving the tooling pointed at
    // a dead address.
    // 127.0.0.1 explicitly: Vite's default host resolves to ::1 first, and every URL in
    // this repo's tooling and screenshots is written as http://127.0.0.1:8771.
    host: "127.0.0.1",
    port: 8771,
    strictPort: true,
  },

  preview: {
    host: "127.0.0.1",
    port: 8771,
    strictPort: true,
  },

  test: {
    // The suite renders real components, so it needs a DOM.
    environment: "jsdom",
    // Batch 1 wrote the tests with bare `it` / `expect` and no jest imports, precisely so
    // they would run unchanged here.
    globals: true,
    // Swaps axios's adapter for the fake PostgREST in src/testUtils/postgrest.js. Runs
    // before any test module is evaluated, which matters because components/App.tsx
    // renders itself into #root at import time.
    setupFiles: ["./src/setupTests.js"],
    include: ["src/**/*.test.{js,jsx,ts,tsx}"],
    server: {
      deps: {
        // @tanstack/react-query's QueryClientProvider imports `react/jsx-runtime`.
        // React 16.14 predates the `exports` field, so that specifier only resolves
        // with its `.js` extension under Node's ESM resolver -- and Vitest hands
        // externalised dependencies straight to Node. Processing the package through
        // Vite instead uses Vite's resolver, which adds the extension. This entry can
        // go when batch 4 lands React 18.
        inline: ["@tanstack/react-query"],
      },
    },
  },
});
