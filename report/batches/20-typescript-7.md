---
batch: 20
name: TypeScript 7 for type checking
phase: E — Follow-up
status: complete
commits: b4a3e91, 94d7b72
---

## Purpose

TypeScript 7 is the compiler rewritten in native code, and 7.1.2 is the current stable
release. Batch 14 held this repository on 6.0.3, because typescript-eslint supported nothing
newer. That is still true of its stable releases, but type checking does not have to wait for
the linter.

## Work summary

`pnpm typecheck` runs on TypeScript 7.1.2. ESLint still runs on 6.0.3. Both are in
`package.json`, under the names the TypeScript team documents for this:

| Package name | What it is | Command | Used by |
| --- | --- | --- | --- |
| `@typescript/native` | `typescript@^7.1.2` | `tsc` | `pnpm typecheck`, here and in CI |
| `typescript` | `@typescript/typescript6@~6.0.2`, which re-exports 6.0.3 | `tsc6` | typescript-eslint |

- **One version is not possible yet.** typescript-eslint 8.77.0 accepts `>=4.8.4 <6.1.0`. It has
  a TypeScript 7 backend, but that is marked experimental, still needs TypeScript 6 installed,
  and rejects `allowDefaultProject`, which `eslint.config.js` uses to lint itself.
- **The `~` holds the linter's version.** A bare `pnpm update` leaves both where they are.
- **Nothing else changed:** not `tsconfig.json`, the lint rules, any source file, `ci.yml` or
  `Dockerfile`. TypeScript 7 accepts every option in `tsconfig.json` and reads the same values.
- `tsconfig.json` now has two readers, so an option only TypeScript 7 knows does not belong in it.

Sources:
[running 7 beside 6](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/),
[7.1](https://devblogs.microsoft.com/typescript/announcing-typescript-7-1/),
[the experimental backend](https://typescript-eslint.io/packages/parser),
[typescript-eslint #10940](https://github.com/typescript-eslint/typescript-eslint/issues/10940).

## Testing proof

### Which version runs where

```
$ pnpm exec tsc --version                       Version 7.1.2
$ pnpm exec tsc6 --version                      Version 6.0.3
typescript-estree requires typescript 6.0.3 from @typescript+typescript6@6.0.2/…/lib/typescript.js
```

### The new checker checks the same things

| | TypeScript 6.0.3 | TypeScript 7.1.2 |
| --- | --- | --- |
| `pnpm typecheck`, three runs | 2.47, 2.46, 2.50 s | **0.86, 0.77, 0.83 s** |
| Files read (`--listFilesOnly`) | 1,819 | 1,819 |
| Of those, this repository's own | 89 | the same 89 |
| `--showConfig` | – | equal, apart from key order |

Three deliberate errors, in a scratch copy. TypeScript 6 prints the same four lines:

```
$ pnpm typecheck
e2e/helpers.ts(174,14): error TS2322: Type 'string' is not assignable to type 'number'.
src/utils/debounce.ts(58,14): error TS2322: Type 'string' is not assignable to type 'number'.
src/utils/debounce.ts(60,14): error TS2322: Type 'string | undefined' is not assignable to type 'string'.
  Type 'undefined' is not assignable to type 'string'.
exit 2          after reverting: exit 0
```

### The linter still has type information

The same 84 files are linted, and `eslint --print-config` is byte-identical for four files, one of
each kind. Deliberate violations, in the same copy:

```
$ pnpm lint
e2e/helpers.ts         175:3   no-floating-promises
eslint.config.js       214:1   no-floating-promises
src/utils/debounce.ts   59:9   no-unsafe-assignment
src/utils/debounce.ts   60:22  no-unsafe-member-access
src/utils/debounce.ts   61:3   no-floating-promises
src/utils/debounce.ts   64:25  consistent-type-assertions
✖ 6 problems (6 errors, 0 warnings)          after reverting: exit 0
```

### The gates

```
pnpm install --frozen-lockfile     exit 0
pnpm dedupe --check                exit 0
pnpm peers check                   No peer dependency issues found
pnpm typecheck, lint               exit 0
pnpm format:check                  Checked 98 files in 10ms. No fixes applied.
pnpm test                          352 passed
pnpm build                         29 functions compiled, files refused: 0
                                   initial 269.14 kB gzipped (budget 275), total 483.01 (490)
pnpm audit, and with --prod        No known vulnerabilities found
e2e-gate.sh                        33 passed (28.7s)
```

All 24 files in `dist/` have the same checksums as before.

### Linux

TypeScript 7 is a separate binary for each platform, and the lockfile has all of them. In clean
containers, `pnpm install --frozen-lockfile` and then:

| Image | arm64 | x64, emulated |
| --- | --- | --- |
| `node:24-bookworm-slim` (glibc) | typecheck, lint, test, build pass | typecheck, lint pass |
| `node:26-bookworm-slim` (glibc) | typecheck, lint, test, build pass | typecheck, lint pass |
| `node:24-alpine` (musl) | typecheck, lint pass, in the image's own build stage | typecheck, lint pass |
| `node:26-alpine` (musl) | typecheck, lint pass | – |

`docker build` succeeded with the same bundle sizes, and the container answered 200 on `/` and on
`/db/0/table/actor`. The image build installs TypeScript 7 but does not run the type check, as
before. CI does that.

### Not verified

- **GitHub Actions has not run.** The containers stand in for it.
- **No editor was opened.** `.vscode/settings.json` names no TypeScript version, so VS Code uses its
  own. `node_modules/typescript` no longer contains `tsserver.js`, so choosing the workspace's
  version there may not work.
- **`CLAUDE.md` still describes the old hold.** The new wording is waiting for the owner's approval.
