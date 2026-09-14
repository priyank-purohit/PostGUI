/**
 * The query builder, as its own module so that it can be its own chunk.
 *
 * This is `RightPane`'s `<QueryBuilderMaterial><QueryBuilder/></QueryBuilderMaterial>`
 * block, lifted out unchanged along with the stylesheet import and the comments that
 * explain each prop. Nothing about the markup moved; what moved is the module boundary.
 *
 * ## Why it is a module of its own
 *
 * Batch 11 split the bundle. Everything `react-querybuilder` drags in --
 * `react-querybuilder` itself, `@react-querybuilder/core`, the Material adapter, and the
 * Redux Toolkit / immer / reselect stack the builder keeps its state in -- is **132 kB
 * raw / 40 kB gzipped**, and `RightPane` is reached on every route. A static import puts
 * all of it in the entry chunk; a `lazy()` boundary puts it in a chunk the browser
 * fetches in parallel with the first paint instead of before it.
 *
 * `RightPane` owns the boundary (`lazy(() => import("./QueryBuilderPane"))`) rather than
 * this file wrapping itself, because the `<Suspense>` fallback has to reserve the same
 * space the builder will occupy, and that is a layout decision belonging to the pane.
 */
import type React from "react";

import { QueryBuilderMaterial } from "@react-querybuilder/material";
import {
  QueryBuilder,
  type FullCombinator,
  type FullField,
  type FullOperator,
} from "react-querybuilder";

import type { QueryField } from "../utils/library";

/**
 * react-querybuilder's stylesheet, replacing `src/styles/QueryBuilder.css` -- 469 lines
 * of hand-written overrides for jQuery-QueryBuilder's Bootstrap 3 markup, which the
 * project carried because the plugin assumed a Bootstrap stylesheet that was never
 * loaded.
 *
 * The full file rather than the `query-builder-layout.css` it also ships, which was the
 * first choice on the assumption that the full one would fight the Material controls.
 * It does not: diffed against the layout file, everything it adds is a border and a
 * background on `.ruleGroup`, the drag-and-drop indicators, and the *colour* of the
 * branch lines -- whose geometry the layout file draws but whose `border-style` and
 * `border-color` it leaves unset, so on the layout file alone the lines are invisible.
 * It touches no form control, because every one of those is a MUI component here.
 *
 * Its palette is overridden in `RightPane`'s `styleSheet.queryBuilder`.
 *
 * Vite emits this as the chunk's own `.css` file and injects the `<link>` when the chunk
 * loads, so the stylesheet follows the code across the split rather than staying behind
 * in the entry bundle.
 */
import "react-querybuilder/dist/query-builder.css";

import type { Query } from "../utils/queryRules";

export interface QueryBuilderPaneProps {
  /**
   * `getQueryFields`'s own return type, not `FullField[]`. The two differ in one place
   * -- `FullField.value` is required and `Field.value` is optional -- and the builder's
   * `fields` prop is the looser of the two, so narrowing here would reject the only
   * argument this component is ever given.
   */
  fields: QueryField[];
  query: Query;
  onQueryChange: (query: Query) => void;
}

export default function QueryBuilderPane({
  fields,
  query,
  onQueryChange,
}: QueryBuilderPaneProps): React.ReactElement {
  return (
    <QueryBuilderMaterial>
      {/*
        The type arguments are spelled out because `QueryBuilderProps` is a union
        of the standard and independent-combinator shapes, and inference from a
        union candidate falls back to the default `RuleGroupType` -- whose
        `combinator` is `string`, which `onQueryChange` then cannot hand back to a
        `useState<Query>` setter. Naming `Query` makes both ends the same type.
      */}
      <QueryBuilder<Query, FullField, FullOperator, FullCombinator>
        fields={fields}
        query={query}
        onQueryChange={onQueryChange}
        // jQuery-QueryBuilder's `plugins: ["not-group"]`, which is what put the NOT
        // toggle on every group header. `buildFilterParam` still reads `not`.
        showNotToggle
        // `queryBuilder-branches` is what switches on the tree lines that connect
        // a nested group to its parent -- a class rather than a prop, because the
        // drawing is entirely in the stylesheet imported above. Without it the only
        // sign that a group is nested is a few pixels of indentation, where the old
        // builder drew a bordered box around every sub-group; a query whose nesting
        // cannot be read is a query that cannot be checked.
        controlClassnames={{ queryBuilder: "queryBuilder-branches" }}
        // "Add group" made a group with one empty rule in it. Without this the new
        // group is empty, which `isCompleteQuery` reads as an incomplete query.
        addRuleToNewGroups
        translations={{
          addRule: { label: "Add rule" },
          addGroup: { label: "Add group" },
          notToggle: { label: "NOT" },
        }}
      />
    </QueryBuilderMaterial>
  );
}
