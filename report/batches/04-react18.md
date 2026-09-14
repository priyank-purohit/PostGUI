---
batch: 4
name: React 16 to React 18
phase: B — Framework
status: planned
---

## Purpose

React 16.13 blocks the entire UI half of the programme: MUI v5 and newer require React 17 or
newer. This batch takes the first step of the chain described in the overview.

React 18 is the deliberate stopping point rather than React 19. Unprefixed
`componentWillReceiveProps` and `componentWillMount` still function in React 18 and merely
warn; React 19 removes them. Ten components in the running app use them — `DataTable`,
`DbSchema`, `Downloads`, `FeatureDiscoveryPrompt`, `HistoryPane`, `Navigation`, `RightPane`,
and `RightPaneChips`, plus `ReactTable` and `ReactTablePagination`, which live **inside
`react-table` v6 itself** and cannot be fixed from this repository.

Stopping at 18 lets the eight application components be converted now and defers the two
third-party ones to batch 6, where the dependency is replaced outright.

## Planned work

- `ReactDOM.render` to `createRoot`; enable `StrictMode`.
- Convert the eight application components off legacy lifecycles.
- Update `@types/react` and `@types/react-dom`.

## Definition of done

The browser console is clean apart from the two warnings originating inside `react-table`.

## Testing proof

_Pending._
