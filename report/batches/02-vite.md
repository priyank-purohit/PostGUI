---
batch: 2
name: Create React App to Vite
phase: A — Foundation
status: planned
---

## Purpose

Replace the 2019 build toolchain. Create React App 3.4.1 is unmaintained, and on modern Node
it only runs at all through two workarounds recorded in `CLAUDE.md`: `CI=true`, because
react-scripts 3.x registers `process.stdin.on('end') -> devServer.close()` which fires
immediately when started without a TTY, and `NODE_OPTIONS=--openssl-legacy-provider`, because
webpack 4 hashes with MD4 and OpenSSL 3 refuses it.

Worse, CRA's `fork-ts-checker-webpack-plugin` worker dies on modern Node, so **type errors
never surface in the dev server at all**. The build parks at "Files successfully emitted,
waiting for typecheck results…" and hot-reloads a bundle nobody typechecked.

This batch is atomic. It cannot be split, because `package.json`, `tsconfig.json`, and the
test runner all change together.

## Planned work

- pnpm; Vite 7 with `@vitejs/plugin-react`; `index.html` moved to the repository root;
  environment variable and static-asset rewrites.
- TypeScript 5.x with `strict` and `noUncheckedIndexedAccess`, `allowJs` during the transition.
- ESLint 9 flat config with typescript-eslint `strictTypeChecked` (type-aware), Biome for
  formatting only, and the `as` ban with its documented escape hatch.
- Vitest and Testing Library; port the smoke tests written in batch 1.
- Delete `react-scripts` and both Node workarounds. Also remove `npm` itself, which is
  currently listed as a runtime dependency in `package.json`.
- Rewrite `.claude/scripts/devserver.sh` and the two sections of `CLAUDE.md` that become
  false once the toolchain is replaced.

## Scoping decision

The 16 remaining `.js` files will produce hundreds of type-aware lint errors. They are to be
linted as **warnings**, with `.ts`/`.tsx` as errors, and ratcheted shut in batch 10. Fixing
them here would make an already-atomic batch unreviewable.

## Obstacles found by batch 1

Batch 1 surfaced four concrete blockers while working in this tree. They change this batch's
scope and are listed here so the estimate is honest rather than discovered mid-migration.

- **`public/index.html` loads three globals via `<script>` tags** — jQuery 3.3.1 from a Google
  CDN, `query-builder.standalone.js`, and `download.js`. No module declares them, so Vite
  cannot see them at all. `window.$`, `window.download`, and the queryBuilder plugin must
  become real imports. This batch converts them to npm imports of the *same* libraries;
  actually replacing the query builder stays in batch 7, so the two changes remain reviewable
  separately.
- **`src/index.js` imports `"./components/App.tsx"` with the extension**, which Vite's
  resolver rejects.
- **`App.tsx`, `DbPicker.tsx` and `HistoryPane.tsx` use `require("../utils/library.ts")`** —
  CommonJS inside what will be an ESM-only build.
- **`package-lock.json` was rewritten from lockfileVersion 1 to 3** by npm 11 during batch 1.
  The pnpm migration therefore starts from a v3 lock, not the 2019 original.

## Testing proof

_Pending._
