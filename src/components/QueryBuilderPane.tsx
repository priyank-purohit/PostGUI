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
import { useMemo } from "react";

import {
  MaterialValueEditor,
  MaterialValueSelector,
  QueryBuilderMaterial,
} from "@react-querybuilder/material";
import {
  QueryBuilder,
  prepareRuleGroup,
  type FullCombinator,
  type FullField,
  type FullOperator,
  type ValueEditorProps,
  type ValueSelectorProps,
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

/**
 * The Material adapter's value selector, with an accessible name on the control itself.
 *
 * Every selector the builder draws -- combinator, column, operator -- is a MUI `Select`,
 * which renders `<div role="combobox">`. axe rated all three `aria-input-field-name`
 * (serious): the combinator between two rules announced as "AND, combobox" and nothing
 * said what it combined.
 *
 * `translations.<control>.title` alone does not fix it. The adapter puts `title` on the
 * wrapping `FormControl`, not on the `role="combobox"` node, and an accessible name has
 * to be on the element that carries the role. What the adapter *does* do is spread its
 * remaining props onto the MUI `Select`, and `inputProps` is how `Select` reaches the
 * node it renders -- so passing the title through as an `aria-label` there lands it in the
 * one place a screen reader will read it.
 *
 * The alternative was the adapter's own `showInputLabels`, which renders a visible
 * `InputLabel` per selector. That is a good answer to a different question: it would put
 * three new labels into every rule row and change a layout this batch has no mandate to
 * redesign.
 */
function NamedValueSelector(props: ValueSelectorProps): React.ReactElement {
  return (
    <MaterialValueSelector
      {...props}
      inputProps={{ "aria-label": props.title ?? "" }}
    />
  );
}

/**
 * The Material adapter's value editor, with an accessible name on the input.
 *
 * Same defect as the selectors above and a different seam: the adapter puts `title` on the
 * MUI `TextField`, which lands it on the wrapping `<div>` rather than the `<input>`, so
 * the field a user types a filter value into announced as "edit text" with no name. The
 * adapter's own `extraProps` are spread onto whichever control it renders, and
 * `slotProps.htmlInput` is `TextField`'s route to the `<input>` element itself.
 *
 * `slotProps` rather than the deprecated `inputProps`, and only that one key, because
 * `extraProps` also reaches the checkbox, radio and switch editors a differently
 * configured database could ask for. Nothing else sets `extraProps` here -- it is not part
 * of `ValueEditorProps`, only of what the adapter accepts -- so there is nothing to merge.
 */
function NamedValueEditor(props: ValueEditorProps): React.ReactElement {
  return (
    <MaterialValueEditor
      {...props}
      extraProps={{
        slotProps: { htmlInput: { "aria-label": props.title ?? "" } },
      }}
    />
  );
}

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
  /** Until the table's columns are known. A rule needs one, and is lost when they arrive. */
  disabled: boolean;
}

export default function QueryBuilderPane({
  fields,
  query,
  onQueryChange,
  disabled,
}: QueryBuilderPaneProps): React.ReactElement {
  /**
   * The query with an id on every rule and group.
   *
   * A query from the address has none, because saved queries are stored without them. The
   * builder keys its rows by id and hands out new ones with the first change, so the first
   * key typed into such a filter replaced the box it was typed into, and the rest of the
   * word went nowhere. Ids given here are in what `onQueryChange` sends back, so they last.
   * A query that already has them comes back as the same object.
   */
  const identified = useMemo(() => prepareRuleGroup(query), [query]);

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
        controlElements={{
          valueSelector: NamedValueSelector,
          valueEditor: NamedValueEditor,
        }}
        fields={fields}
        query={identified}
        onQueryChange={onQueryChange}
        disabled={disabled}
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
        /*
          The three `title`s are accessibility, not decoration. Every selector the builder
          draws is a MUI `Select`, which renders `<div role="combobox">` with no label of
          its own -- axe's `aria-input-field-name`, serious. react-querybuilder passes
          `translations.<control>.title` through to each control as its `title`, which is
          an accessible name a browser will expose. Without them the combinator between
          two rules announces as "AND, combobox" with nothing saying what it combines.
        */
        translations={{
          addRule: { label: "Add rule" },
          addGroup: { label: "Add group" },
          notToggle: { label: "NOT" },
          combinators: { title: "Combinator" },
          fields: { title: "Column" },
          operators: { title: "Operator" },
          value: { title: "Value" },
        }}
      />
    </QueryBuilderMaterial>
  );
}
