---
batch: 10
name: Close the type system, React 19
phase: D — Finish
status: planned
---

## Purpose

Batch 2 deliberately left the remaining JavaScript files linted as warnings so that the
toolchain swap stayed reviewable. This batch collects that debt and turns the bans into
enforcement, which is the point at which "ban `any`" and "ban `as`" become facts about the
repository rather than intentions.

React 19 and the React Compiler land here because this is the first point at which no legacy
lifecycle remains anywhere in the tree — the application's own were converted in batch 4, and
`react-table`'s left with it in batch 6.

## Planned work

- Convert the last remaining `.js` files to TypeScript; remove `allowJs`.
- Flip `no-explicit-any` and the `as` rule from warn to **error** repository-wide, and delete
  the `.js` lint exemption introduced in batch 2.
- Upgrade to React 19 and enable the React Compiler.

## Testing proof

_Pending._
