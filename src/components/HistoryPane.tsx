/**
 * The query history pane, rebuilt on route history.
 *
 * ## What it was
 *
 * 604 lines of TypeScript that were really untyped JavaScript: `newHistoryItem: any`,
 * `historyArray: Array<any>`, `deleteHistoryDialogVisibilityStyles: any`, a
 * `styleSheet: any`, and 117 of the repository's 586 remaining lint warnings -- the
 * largest single block left after batch 8.
 *
 * It maintained the history itself, from a prop. `RightPane` called
 * `addToHistory(url, rules)`; `App` put the pair in `state.newHistoryItem`; this
 * component's `componentDidUpdate` compared the prop against its own copy of it,
 * pushed it onto `state.historyArray`, and wrote the array to `localStorage` from a
 * `setState` callback. What it stored was the *PostgREST* URL, so every fact it wanted
 * to show had to be recovered by regular expression -- the table name by stripping the
 * database's base URL, the database by testing whether that URL was a substring. And
 * clicking an entry could not navigate, because there was nowhere to navigate to: it
 * called `changeTable` and `changeRules` and relied on the two landing in an order
 * neither of them controlled.
 *
 * ## What it is
 *
 * The application has routes now, so a history entry is a route: `{ dbIndex, table,
 * query }`. `Screen` hands down the route the user is looking at and this component
 * records it; `utils/queryHistory.ts` owns the storage, the schema, and the conversion
 * of the `[url, rules]` pairs written before this batch. Clicking an entry *navigates*,
 * which means the browser's own Back button undoes it, and the share button copies the
 * href the router builds for it rather than reassembling one out of string pieces.
 *
 * Three defects went with the rewrite, all of them visible:
 *
 * - **The share button also opened the entry, and was mouse-only.** The link icon was a
 *   `<div>` with an `onClick` *inside* the `ListItemButton`, so React fired both
 *   handlers -- copying a link loaded that query as a side effect -- and a `<div>` takes
 *   no focus, so there was no way to share a query from the keyboard. It is an
 *   `IconButton` beside the row now.
 * - **A failed copy said nothing at all.** `document.execCommand("Copy")` returns a
 *   boolean, the snackbar was shown only when it was `true`, and the `else` branch did
 *   not exist. `navigator.clipboard.writeText` rejects, so a refusal is reportable --
 *   which is the change batch 8 declared it could not make here without turning this
 *   handler async. It is async.
 * - **The column rename rewrote the wrong text.** The display line was assembled into
 *   one string and then repaired with `displayStr.replace(columnName, displayName)`,
 *   which rewrites the first occurrence *anywhere* in the line, value included.
 *   `queryLines` renames the field where the field is.
 */
import { useCallback, useEffect, useMemo, useState } from "react";

import Button from "@mui/material/Button";
import Divider from "@mui/material/Divider";
import Drawer from "@mui/material/Drawer";
import IconButton from "@mui/material/IconButton";
import List from "@mui/material/List";
import ListItem from "@mui/material/ListItem";
import ListItemButton from "@mui/material/ListItemButton";
import ListItemText from "@mui/material/ListItemText";
import ListSubheader from "@mui/material/ListSubheader";
import Snackbar from "@mui/material/Snackbar";
import Tooltip from "@mui/material/Tooltip";
import { amber } from "@mui/material/colors";
import CloseIcon from "@mui/icons-material/Close";
import DeleteIcon from "@mui/icons-material/Delete";
import LinkIcon from "@mui/icons-material/Link";

import { debounce } from "../utils/debounce";
import { copyText } from "../utils/download";
import * as lib from "../utils/library";
import {
  clearHistory,
  queryLines,
  readHistory,
  recordVisit,
  writeHistory,
  type HistoryEntry,
  type QueryLine,
} from "../utils/queryHistory";

/** Where a one-line summary is cut off. The 2019 number. */
const DISPLAY_LENGTH_CUTOFF = 50;

/** How many summary lines an entry shows before it is hovered. The 2019 number. */
const COLLAPSED_LINES = 4;

/**
 * How long the pointer has to rest on an entry before the rest of its rules appear.
 *
 * `_.debounce(..., 300)` in the 2019 constructor, kept: without it, dragging the pointer
 * down a long list re-renders every row on the way past.
 */
const HOVER_DELAY_MS = 300;

export interface HistoryPaneProps {
  /** The database whose entries are shown. */
  dbIndex: number;
  open: boolean;
  /**
   * The route on screen, or `null` when there is no table to record.
   *
   * Must be referentially stable for an unchanged route -- `Screen` memoises it -- because
   * this is recorded from an effect keyed on its identity.
   */
  current: Nullable<HistoryEntry>;
  onClose: () => void;
  /** Navigates to an entry. Real navigation: Back undoes it. */
  onOpen: (entry: HistoryEntry) => void;
  /** The absolute URL of an entry, for the share button. */
  hrefFor: (entry: HistoryEntry) => string;
}

function entryKey(entry: HistoryEntry): string {
  return `${String(entry.dbIndex)}|${entry.table}|${JSON.stringify(entry.query)}`;
}

function truncate(text: string): string {
  return text.length > DISPLAY_LENGTH_CUTOFF
    ? `${text.slice(0, DISPLAY_LENGTH_CUTOFF)}...`
    : text;
}

/**
 * The lines under the table name, as one block of pre-wrapped text.
 *
 * Collapsed to the first few until the pointer rests on the entry, which is what the
 * 2019 pane did by rendering every line and setting `display: none` on the ones past the
 * fourth. Slicing says the same thing and also lets the entry admit how much it is
 * hiding.
 */
function summaryText(
  lines: ReadonlyArray<QueryLine>,
  expanded: boolean
): string {
  if (lines.length === 0) {
    return "Get random rows...";
  }
  const visible = expanded ? lines : lines.slice(0, COLLAPSED_LINES);
  const hidden = lines.length - visible.length;
  return (
    visible
      .map((line) => `${"   ".repeat(line.depth)}${truncate(line.text)}`)
      .join("\n") + (hidden > 0 ? `\n... ${String(hidden)} more` : "")
  );
}

export function HistoryPane(props: HistoryPaneProps): React.ReactElement {
  const { current, dbIndex, hrefFor, onClose, onOpen, open } = props;

  const [entries, setEntries] = useState<Array<HistoryEntry>>(readHistory);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [expandedKey, setExpandedKey] = useState<Nullable<string>>(null);
  const [message, setMessage] = useState<Nullable<string>>(null);

  /**
   * Record the route on screen.
   *
   * One effect, keyed on the entry's identity, replacing a `componentDidUpdate` that
   * compared a prop against a mirror of it in state and then wrote `localStorage` from
   * two separate `setState` callbacks. `recordVisit` is pure and returns a new array;
   * `lib.moveArrayElementFromTo` spliced the caller's array in place and handed the same
   * object back to `setState`.
   */
  useEffect(() => {
    if (current === null) {
      return;
    }
    setEntries((previous) => {
      const next = recordVisit(previous, current);
      writeHistory(next);
      return next;
    });
  }, [current]);

  const expandSoon = useMemo(
    () =>
      debounce((key: string) => {
        setExpandedKey(key);
      }, HOVER_DELAY_MS),
    []
  );
  useEffect(
    () => () => {
      expandSoon.cancel();
    },
    [expandSoon]
  );

  const handleShare = useCallback(
    async (entry: HistoryEntry): Promise<void> => {
      const copied = await copyText(hrefFor(entry));
      setMessage(
        copied
          ? "Link copied!"
          : "PostGUI could not reach the clipboard. Check the browser's permissions for this page."
      );
    },
    [hrefFor]
  );

  const handleDeleteAll = useCallback(() => {
    clearHistory();
    setEntries([]);
    setConfirmingDelete(false);
  }, []);

  /** Newest first, and only this database's. */
  const shown = useMemo(
    () => entries.filter((entry) => entry.dbIndex === dbIndex).reverse(),
    [entries, dbIndex]
  );

  return (
    /*
      `aria-labelledby`, because a `Drawer` is a `role="dialog"` and axe's
      `aria-dialog-name` rates an unnamed one serious: it announced as "dialog" with no
      indication of what had just slid in from the right. The subheader below already says
      "Query History"; pointing at it is better than repeating the string.
    */
    <Drawer
      anchor="right"
      open={open}
      onClose={onClose}
      // On the paper, not on the `Drawer`: MUI puts `role="dialog"` on the paper and
      // forwards unknown props to the modal root, so `aria-labelledby` on the Drawer
      // itself lands one element too far out and axe still sees an unnamed dialog.
      slotProps={{ paper: { "aria-labelledby": "history-pane-title" } }}
    >
      <div style={styleSheet.list}>
        <List
          dense
          subheader={
            <ListSubheader component="li" style={styleSheet.subheader}>
              {/*
                An `<h2>` inside the subheader rather than the subheader itself: the
                subheader also holds the two icon buttons, and a heading whose accessible
                name is "Query History Close Delete" is not a heading anyone wants read out.
              */}
              <h2 id="history-pane-title" style={styleSheet.subheaderHeading}>
                Query History
              </h2>
              <IconButton
                onClick={onClose}
                style={styleSheet.floatRight}
                aria-label="Close"
                size="large"
              >
                <CloseIcon />
              </IconButton>
              <IconButton
                onClick={() => {
                  setConfirmingDelete((on) => !on);
                }}
                style={styleSheet.floatRight}
                aria-label="Delete"
                size="large"
              >
                <DeleteIcon />
              </IconButton>
            </ListSubheader>
          }
        >
          {confirmingDelete && (
            // `<li>`, because the parent is a `<ul>`: axe's `list` rule, the same
            // content-model fix batch 11 applied to `DbSchema` and `DbPicker`.
            <li style={styleSheet.confirmDelete}>
              <ListSubheader component="div">Delete history?</ListSubheader>
              <Button
                onClick={handleDeleteAll}
                variant="contained"
                style={styleSheet.confirmButton}
              >
                Yes
              </Button>
              <Button
                onClick={() => {
                  setConfirmingDelete(false);
                }}
                variant="contained"
                style={styleSheet.declineButton}
              >
                No
              </Button>
            </li>
          )}

          {/*
            Wrapped in a bare `<li>`, which took three attempts and is worth writing down.

            A `<ul>`'s only legal children are `<li>`, `<script>` and `<template>`, and
            axe's `list` rule enforces it. `<Divider/>` renders `<hr role="separator">`, so
            it failed; `component="li"` makes it an `<li role="separator">`, which is not a
            list item any more and fails the same rule; `role="presentation"` on top of that
            also fails, because axe only accepts a child with *no* role or
            `role="listitem"`. A plain `<li>` containing the `<hr>` satisfies both the
            content model and the rule, and the `<hr>` keeps the separator semantics it
            should have.
          */}
          <li style={styleSheet.dividerItem}>
            <Divider />
          </li>

          {shown.map((entry) => {
            const key = entryKey(entry);
            const tableName = truncate(
              lib.getTableConfig(dbIndex, entry.table, "rename") ?? entry.table
            );
            const lines =
              entry.query === null
                ? []
                : queryLines(
                    entry.query,
                    (column) =>
                      lib.getColumnConfig(
                        dbIndex,
                        entry.table,
                        column,
                        "rename"
                      ) ?? column
                  );

            return (
              /*
               * The share control is a sibling of the row, not a child of it.
               *
               * In 2019 it was a `ListItemIcon` -- a `<div>` -- with an `onClick`,
               * inside the `ListItemButton`. Two consequences, both real: the click
               * reached the row as well, so copying a link also loaded that query, and
               * a `<div>` is not focusable, so the only way to share a query was with a
               * mouse. `ListItem disablePadding` is a flex row, so a real `IconButton`
               * ahead of the `ListItemButton` keeps the icon exactly where it was and
               * makes it reachable from the keyboard, with its own accessible name
               * rather than one glued onto the front of the row's.
               */
              <ListItem key={key} disablePadding>
                <Tooltip title="Copy shareable link" placement="bottom">
                  <IconButton
                    style={styleSheet.linkIcon}
                    aria-label={`Copy a shareable link to ${entry.table}`}
                    onClick={() => {
                      void handleShare(entry);
                    }}
                  >
                    <LinkIcon />
                  </IconButton>
                </Tooltip>
                <ListItemButton
                  onMouseEnter={() => {
                    expandSoon(key);
                  }}
                  onClick={() => {
                    onOpen(entry);
                  }}
                >
                  {/*
                    One `ListItemText`, not one per line.

                    The 2019 markup put the table name and every rule line in the list
                    item as *siblings*, which makes them flex children laid out in a
                    row: a nested query printed its table name on top of its first rule.
                    It is visible in the before/after pair in
                    `report/batches/09-routing.md`. Primary over secondary is what MUI's
                    list item is for.
                  */}
                  <ListItemText
                    primary={tableName}
                    secondary={summaryText(lines, expandedKey === key)}
                    slotProps={{ secondary: { style: styleSheet.summary } }}
                  />
                </ListItemButton>
              </ListItem>
            );
          })}
        </List>

        <Snackbar
          anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
          open={message !== null}
          autoHideDuration={2500}
          onClose={() => {
            setMessage(null);
          }}
          message={<span id="history-message">{message}</span>}
          action={[
            <IconButton
              key="close"
              aria-label="Close"
              color="secondary"
              onClick={() => {
                setMessage(null);
              }}
              size="large"
            >
              <CloseIcon />
            </IconButton>,
          ]}
          slotProps={{ content: { "aria-describedby": "history-message" } }}
        />
      </div>
    </Drawer>
  );
}

export default HistoryPane;

const styleSheet = {
  list: { width: 400 },
  subheader: { background: amber[500] },
  /**
   * The pane's `<h2>`, which must contribute no typography of its own -- `ListSubheader`
   * supplies that. Same four resets as `DbSchema`'s.
   */
  subheaderHeading: {
    margin: 0,
    display: "inline",
    font: "inherit",
    color: "inherit",
  },
  floatRight: { float: "right" },
  linkIcon: { color: amber[700] },
  confirmDelete: { height: "100px", float: "right", listStyle: "none" },
  dividerItem: { listStyle: "none" },
  confirmButton: { margin: "5px" },
  declineButton: { margin: "5px", background: amber[500] },
  // `pre-line` is what makes the newlines in `summaryText` newlines.
  summary: { whiteSpace: "pre-line" },
} as const satisfies Record<string, React.CSSProperties>;
