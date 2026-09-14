---
kind: overview
---

PostGUI is a client-side React single-page application that front-ends any PostgreSQL
database through a PostgREST API. It was written as a Masters project around 2018 for the
biology community and has been dormant since roughly 2019. This report records the work
done to bring it onto a stack that is maintainable in 2026 and beyond.

The codebase at the start of the programme: **7,624 lines across 26 source files**, 16 of
them still plain JavaScript, one test that had never executed, no CI, and no lint
configuration.

## Target stack

| Concern | From (2019) | To (2026) |
| --- | --- | --- |
| Build | Create React App 3.4.1, webpack 4 | Vite 7 |
| Package manager | npm (with `npm` itself as a dependency) | pnpm |
| UI framework | React 16.13 | React 19 + React Compiler |
| Components | Material-UI v4 (JSS) | MUI v7 (emotion) |
| Table | react-table 6.10 | `@mui/x-data-grid` (MIT) |
| Query builder | jQuery-QueryBuilder | react-querybuilder |
| Data fetching | axios + axios-cancel | fetch + TanStack Query |
| Validation | none | Zod |
| Routing / state | ad-hoc state in `App.tsx` | TanStack Router, URL-as-state |
| Language | TypeScript 3.9, mixed with JS | TypeScript 5.x, strict, no `any`, no `as` |
| Tests | jest (one broken file) | Vitest + Playwright |
| Lint | none (ESLint present but inert) | ESLint 9 + typescript-eslint `strictTypeChecked` |

## Sequencing

The batch order is forced by a dependency chain rather than by preference. React 19 removes
the unprefixed legacy lifecycles that `react-table` v6 uses internally, so React 19 requires
replacing the table. Its replacement, `@mui/x-data-grid`, requires MUI v5 or newer. MUI v5+
requires React 17 or newer.

That looks circular. It resolves because unprefixed `componentWillReceiveProps` still
*works* in React 18 and only warns — it is removed in React 19. Stepping to React 18 first
lets each link in the chain resolve in turn: React 18 → MUI v7 → x-data-grid → React 19.

## Ground rules

- All work happens on the `modernization` branch. `master` is never touched.
- Commits are unrestricted; **nothing is ever pushed** to github.com. The repository stays local.
- Every batch must leave the build, typecheck, test, and lint gates green before it is considered done.
- Behavioural changes are verified against a real local PostgreSQL + PostgREST stack seeded
  with the pagila sample database, and visually with headless-Chrome screenshots.

## Baseline

The application as it stands before the programme begins — React 16 and Material-UI v4,
running against the local PostgreSQL and PostgREST stack seeded with the pagila sample
database. This is the visual reference that every later batch is compared against.

<figure>
<img src="assets/baseline-app.png">
<figcaption>PostGUI at the start of the modernization programme: schema tree populated from
pagila, 51,061 rows available in the selected table.</figcaption>
</figure>
