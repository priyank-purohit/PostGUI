/**
 * jQuery, imported from npm and also published on `window`.
 *
 * The global is not nostalgia. jQuery-QueryBuilder 2.x is a UMD bundle, and its wrapper
 * only reaches for `require("jquery")` when it is being evaluated as CommonJS:
 *
 *     if (typeof define == 'function' && define.amd) { ... }
 *     else if (typeof module === 'object' && module.exports) { ... require('jquery') ... }
 *     else { factory(root.jQuery, root.doT); }
 *
 * Which branch runs depends on who is transforming the file. Vite's dependency optimizer
 * gives it a CommonJS shim, so the browser build takes the middle branch; Vitest hands it
 * to Vite's ESM transform, where there is no `module`, so it takes the last one and reads
 * `window.jQuery` -- which is exactly what the `<script>` tag in public/index.html used to
 * provide. Without the global, the plugin fails to attach under Vitest with
 * "Cannot read properties of undefined (reading 'extend')".
 *
 * Publishing it here, in a module of its own, is what makes the ordering work: ESM
 * evaluates imported modules in declaration order, so `./vendor/queryBuilder` importing
 * this file before the plugin guarantees the global exists first. Putting both imports in
 * one file would not -- import declarations are hoisted above any assignment beside them.
 *
 * Batch 7 removes jQuery entirely.
 */
import jquery from "jquery";

if (typeof window !== "undefined") {
  window.$ = jquery;
  window.jQuery = jquery;
}

export default jquery;
