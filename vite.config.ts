/// <reference types="vitest/config" />
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],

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
