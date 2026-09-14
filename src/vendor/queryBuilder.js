/**
 * jQuery-QueryBuilder, as a real module import.
 *
 * Until this batch the plugin arrived as two `<script>` tags in `public/index.html` --
 * jQuery 3.3.1 from a Google CDN and a vendored copy of `query-builder.standalone.js` --
 * and `RightPane.js` reached them through `window.$`. A bundler cannot see globals
 * injected that way: nothing in `src/` declared the dependency, so Vite would have shipped
 * a bundle that only works if a CDN it does not control is reachable. Both are npm
 * dependencies now.
 *
 * `./jquery` is imported first, and deliberately so -- see the comment in that file for
 * why the plugin needs the global to already exist. jQuery-QueryBuilder is a jQuery
 * *plugin*: it installs `$.fn.queryBuilder` on the jQuery instance it finds, so the `$`
 * re-exported below already carries `.queryBuilder()`.
 *
 * Note which build this is. `public/` held `query-builder.standalone.js`, which is three
 * UMD modules concatenated -- jQuery.extendext, doT, then QueryBuilder itself. That works
 * under a `<script>` tag, where all three take the browser-globals branch, and breaks the
 * moment a bundler hands the file a CommonJS `module`: extendext's factory returns
 * `undefined`, so `module.exports = factory(...)` sets `module.exports` to `undefined`,
 * and the two UMDs after it then see a falsy `module.exports`, fall through to the
 * browser-globals branch, and read `root.jQuery` off a stale `this`. The symptom is
 * `TypeError: Cannot read properties of undefined (reading 'extend')` at load -- in the
 * production bundle as well as under Vitest.
 *
 * `dist/js/query-builder.js` is the same code as one UMD module that imports its three
 * dependencies by name, so it survives bundling. The patch in
 * `patches/jQuery-QueryBuilder@2.5.2.patch` applies to both builds, so the plugin behaves
 * exactly as the vendored copy did. Its two siblings come from npm rather than from the
 * concatenation: `dot@1.1.3` (identical to the inlined doT apart from an AMD module name)
 * and `jquery-extendext@1.0.0` (0.1.2 inlined, plus the `__proto__` guard that matches
 * jQuery 3.4's `$.extend` fix).
 *
 * Batch 7 replaces all of it with `react-querybuilder`.
 */
import $ from "./jquery";

import "jQuery-QueryBuilder/dist/js/query-builder.js";

export default $;
