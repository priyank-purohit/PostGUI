---
batch: 11
name: Prove and ship
phase: D — Finish
status: planned
---

## Purpose

Unit and smoke tests verify units and smoke. Nothing in the programme so far exercises the
path a real user takes: connect to a database, browse the schema, build a query, read results,
edit a row, export. This batch closes that gap and prepares a deployable build.

## Planned work

- Playwright end-to-end suite run against the local PostgreSQL + PostgREST stack seeded with
  pagila, covering login, schema browse, query build, edit, and export.
- Accessibility pass — keyboard navigation, focus management, contrast, and labelling.
- Bundle size and runtime performance budget, enforced in CI.
- Decide and document a deployment target.

## Testing proof

_Pending._
