---
batch: 9
name: Routing and application state
phase: C — Features
status: planned
---

## Purpose

The application has no router. Screen state lives in ad-hoc component state inside
`App.tsx` (432 lines), and `HistoryPane.tsx` (589 lines) reimplements a history stack by hand
because there is no route history to read from.

The practical cost is that a query cannot be linked to. A user who builds a filter cannot send
it to a colleague or bookmark it — which, for a tool whose entire purpose is constructing
database queries, is the most valuable missing feature in the product.

## Planned work

- Introduce TanStack Router.
- Move query state, selected table, and filters into the URL.
- Rebuild `HistoryPane` on real route history.
- Make every view addressable and shareable.

## Testing proof

_Pending._
