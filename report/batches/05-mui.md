---
batch: 5
name: Material-UI v4 to MUI v7
phase: B — Framework
status: planned
---

## Purpose

Material-UI v4 is three major versions behind and built on JSS, a styling engine the project
abandoned in v5 in favour of emotion. It is also the largest single blocker to using any
modern component from the MUI ecosystem — including `@mui/x-data-grid`, which batch 6 needs.

This is the heaviest batch in the programme by file count: the styling change touches
essentially all 26 source files.

## Planned work

- `@material-ui/core` and `@material-ui/icons` to `@mui/material` and `@mui/icons-material`.
- JSS to emotion: `makeStyles` and `withStyles` to `sx` and `styled`.
- Reshape the theme to the v5+ structure.
- Replace `typeface-roboto` with `@fontsource/roboto`.

## Risk

Styling migrations produce silent visual regressions rather than build failures. Every screen
must be captured before and after with the `browser-test` skill, not spot-checked.

## Testing proof

_Pending._
