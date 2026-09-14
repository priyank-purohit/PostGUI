---
batch: 7
name: jQuery-QueryBuilder to react-querybuilder
phase: C — Features
status: planned
---

## Purpose

The query builder is the core of PostGUI — it is how a user turns a schema into a PostgREST
query without writing one. It is currently driven by `jQuery-QueryBuilder` 2.5, which means a
jQuery instance manipulating DOM nodes underneath a React tree that believes it owns them.

Replacing it with `react-querybuilder` and `@react-querybuilder/material` removes jQuery from
the project entirely and puts the builder's state inside React, where batch 9 can put it in
the URL.

## Planned work

- Replace the builder component and its rule/filter configuration.
- Map the existing saved-query format onto react-querybuilder's, or migrate it explicitly.
- Remove `jQuery-QueryBuilder` and jQuery.

> Batches 7 and 8 touch disjoint files and are the only two in the programme that can run in
> parallel.

## Testing proof

_Pending._
