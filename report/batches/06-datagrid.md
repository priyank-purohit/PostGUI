---
batch: 6
name: react-table v6 to MUI X Data Grid
phase: B — Framework
status: planned
---

## Purpose

`react-table` 6.10 was last published in 2019, and two of its internal components use the
legacy lifecycles React 19 removes. It is the last dependency standing between the app and a
current React. Replacing it also closes the batch 4 exception.

`@mui/x-data-grid` on the MIT tier was chosen over the alternatives for simplicity: the UI is
already becoming one vendor's, and the data grid inherits the theme from batch 5 for free.

## Planned work

- Rewrite `src/components/DataTable.js` (858 lines) against `@mui/x-data-grid`.
- Re-implement sorting, pagination, column resizing, and cell rendering.
- Remove `react-table` from `package.json`.

## Testing proof

_Pending._
