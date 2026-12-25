/**
 * The "New Row" dialog: one text field per column, and a POST.
 *
 * This is `NewRow.js`, rewritten as a function component. The class was the shape batch 8
 * found in `Downloads.js` and batch 10 found again in `RightPaneChips.js`: seven of its
 * eleven state fields (`table`, `columns`, `allColumns`, `primaryKeys`, `columnFields`,
 * `url`, `open`) were straight copies of props, maintained by a
 * `getDerivedStateFromProps` with a `lastProps` identity guard, and three of them
 * (`columns`, `allColumns`, `url`) were never read again. The props are the props.
 *
 * What was genuinely local -- the values typed into the form, the error the server sent
 * back, and whether the Submit button is asking for confirmation -- is three `useState`
 * calls.
 *
 * The reset is the one place the schedules differ, and the difference is a repair.
 * `getDerivedStateFromProps` cleared `inputVals` on **every parent render**, so a
 * re-render of `DataTable` while the dialog was open wiped a half-filled form; the guard
 * that made this survivable only covered the component's *own* `setState`. What the
 * original was reaching for is "clear the form when the dialog opens", which is what the
 * effect below does.
 *
 * `withMobileDialog` was Material-UI v4's answer to "make this dialog full-screen on a
 * phone". It was deprecated in v4.5 and removed in v5; the documented replacement is
 * `useMediaQuery` against the theme's own breakpoints. The v4 HOC computed
 * `fullScreen = isWidthDown('sm', width)` -- true for the `xs` and `sm` ranges -- which
 * is exactly `theme.breakpoints.down('md')` (`max-width: 899.95px`) in v5+. So the
 * breakpoint below is not a new choice; it is the old default, written down. It no
 * longer needs a wrapper component to reach a class, so `ResponsiveDialogContainer` is
 * gone and this is one component again.
 */
import { Divider, Paper } from "@mui/material";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogContentText from "@mui/material/DialogContentText";
import DialogTitle from "@mui/material/DialogTitle";
import { useTheme } from "@mui/material/styles";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import useMediaQuery from "@mui/material/useMediaQuery";
import React, { useCallback, useEffect, useRef, useState } from "react";

import { type JsonInput, insertRows } from "../api/client";
import { failureOf } from "../api/errors";
import { describeFailure } from "../api/messages";
import type { JsonValue, TableRow } from "../api/schemas";
import { kindOfField, readTyped, type CellKind } from "../utils/cellValue";
import * as lib from "../utils/library";
import type { QueryField } from "../utils/library";

/** How long the Submit button waits for a confirming second press. */
const CONFIRM_MS = 4000;

/** What the user typed into one field, and what the column holds. */
interface InputValue {
  value: string;
  kind: CellKind;
}

/** What the error panel shows. PostgREST's own body, or an explanation of why there isn't one. */
interface ErrorDisplay {
  code: Nullable<string>;
  message: Nullable<string>;
  details: Nullable<string>;
}

export interface NewRowProps {
  dbIndex: number;
  table: string;
  open: boolean;
  /** The table's primary key columns. Their fields are marked required. */
  primaryKeys: string[];
  /** One text field per entry. `RightPane` builds these with `lib.getQueryFields`. */
  columnFields?: QueryField[];
  isLoggedIn?: boolean;
  token?: Nullable<string>;
  /** Closes the dialog. `EditCard` owns whether it is open. */
  handleNewRowClick: (open: boolean) => void;
  /** Puts the inserted row at the top of the grid. `RightPane` owns the rows. */
  insertNewRow?: (rows: TableRow[]) => void;
  postReqToChangeLog: (
    dbIndex: number,
    changeTimeStamp: string,
    tableChanged: string,
    primaryKey: Record<string, JsonValue>,
    columnChanged: string,
    oldValue: JsonValue | undefined,
    newValue: JsonValue | undefined,
    notes: string
  ) => Promise<void>;
}

/**
 * A column's configured default, as text.
 *
 * `Field.defaultValue` is `any` in react-querybuilder's types; `config.json` restricts it
 * to `string | number | boolean` (`configModel.ts`), and narrowing here is what turns the
 * library's `any` back into that without an assertion. ADR 0001, decisions 4 and 6.
 */
function defaultValueText(field: QueryField): string {
  if (typeof field.defaultValue === "string") {
    return field.defaultValue;
  }
  if (
    typeof field.defaultValue === "number" ||
    typeof field.defaultValue === "boolean"
  ) {
    return String(field.defaultValue);
  }
  return "";
}

/**
 * What goes into the POST body, and a sentence for each field that cannot go into it.
 *
 * Outside the component, because the React Compiler does not take this kind of loop.
 */
function readRow(inputVals: Record<string, InputValue>): {
  row: Record<string, JsonInput>;
  problems: string[];
} {
  const row: Record<string, JsonInput> = {};
  const problems: string[] = [];
  for (const [column, { value, kind }] of Object.entries(inputVals)) {
    const reading = readTyped(value, kind);
    if ("problem" in reading) {
      problems.push(`${column}: ${reading.problem}`);
    } else {
      row[column] = reading.value;
    }
  }
  return { row, problems };
}

export default function NewRow(props: NewRowProps): React.ReactElement {
  const {
    columnFields = [],
    dbIndex,
    handleNewRowClick,
    insertNewRow,
    isLoggedIn = false,
    open,
    postReqToChangeLog,
    primaryKeys,
    table,
    token = null,
  } = props;

  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down("md"));

  const [inputVals, setInputVals] = useState<Record<string, InputValue>>({});
  const [error, setError] = useState<Nullable<ErrorDisplay>>(null);
  const [confirming, setConfirming] = useState(false);
  const confirmTimer = useRef<Nullable<ReturnType<typeof setTimeout>>>(null);

  const clearConfirmTimer = useCallback(() => {
    if (confirmTimer.current !== null) {
      clearTimeout(confirmTimer.current);
      confirmTimer.current = null;
    }
  }, []);

  /** Clear the form when the dialog opens. See the note at the top of the file. */
  useEffect(() => {
    if (open) {
      setInputVals({});
      setError(null);
      setConfirming(false);
    }
  }, [open]);

  useEffect(() => clearConfirmTimer, [clearConfirmTimer]);

  /**
   * Bring the error panel into view once it has rendered.
   *
   * Was a `document.getElementById("errorPaper").scrollIntoView()` inside a `setState`
   * callback, which threw a `TypeError` if the element was not there -- and it is not
   * there on the render before the one this runs after. An effect keyed on the error is
   * the same "after the commit" timing with the lookup guarded.
   */
  useEffect(() => {
    if (error === null) {
      return;
    }
    document.getElementById("errorPaper")?.scrollIntoView();
  }, [error]);

  const handleClose = useCallback(() => {
    handleNewRowClick(false);
  }, [handleNewRowClick]);

  /**
   * Empty the form.
   *
   * The class emptied `columnFields` and put it back in a `setState` callback, to force
   * every `TextField` to unmount and remount. That was unnecessary: the fields are
   * controlled (`value` is always defined), so clearing `inputVals` clears them.
   */
  const handleReset = useCallback(() => {
    clearConfirmTimer();
    setInputVals({});
    setError(null);
    setConfirming(false);
  }, [clearConfirmTimer]);

  const handleInput = useCallback(
    (
      event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
      column: string,
      kind: CellKind
    ) => {
      const value = event.target.value;
      setInputVals((current) => {
        // A new object, not a mutation of the old one. The class assigned into
        // `this.state.inputVals` and handed the same reference back to `setState`,
        // which a function component's bail-out would read as "nothing changed".
        if (value === "") {
          // Rebuilt without the key rather than `delete next[column]`: a dynamic
          // `delete` de-optimises the object's shape and the linter bans it outright
          // (`no-dynamic-delete`). Same result, and the same helper shape `DataTable`
          // uses to prune its change tree.
          return Object.fromEntries(
            Object.entries(current).filter(([name]) => name !== column)
          );
        }
        return { ...current, [column]: { value, kind } };
      });
    },
    []
  );

  const commitToChangeLog = useCallback(
    (newRow: TableRow[]) => {
      const inserted = newRow[0];
      if (inserted === undefined) {
        return;
      }
      const primaryKey: Record<string, JsonValue> = {};
      for (const key of primaryKeys) {
        primaryKey[key] = inserted[key] ?? null;
      }
      void postReqToChangeLog(
        dbIndex,
        new Date(Date.now()).toISOString(),
        table,
        primaryKey,
        "ROW_INSERT",
        "{}",
        inserted,
        "ROW INSERTED."
      );
    },
    [dbIndex, postReqToChangeLog, primaryKeys, table]
  );

  const handleSubmit = useCallback(() => {
    const { row, problems } = readRow(inputVals);
    if (problems.length > 0) {
      setError({
        code: "not sent",
        message: problems.join(" "),
        details: null,
      });
      return;
    }

    if (!confirming) {
      // Give the user four seconds to confirm.
      setConfirming(true);
      clearConfirmTimer();
      confirmTimer.current = setTimeout(() => {
        setConfirming(false);
      }, CONFIRM_MS);
      return;
    }

    clearConfirmTimer();
    setConfirming(false);

    // Encoded: a `#` in the name ends the URL, and the row went into another table.
    const newRowURL = `${lib.getDbConfig(dbIndex, "url") ?? ""}/${encodeURIComponent(table)}`;

    insertRows(newRowURL, row, {
      token: isLoggedIn && token ? token : null,
    })
      .then((rows) => {
        commitToChangeLog(rows);
        insertNewRow?.(rows);
        handleReset();
        handleNewRowClick(false);
      })
      .catch((caught: unknown) => {
        // The panel below renders PostgREST's own error body. `api/errors.ts` parses it
        // into `failure.body`, which only the three HTTP failure kinds carry. The class
        // tested the other way round -- `kind !== "unreachable" && kind !== "malformed"`
        // -- so an *aborted* request read `failure.body` off a variant that has no such
        // field, and a server that answered with an empty body reached the same place.
        // Both showed a pink panel with three blank lines instead of a reason.
        const failure = failureOf(caught);
        const body =
          failure !== null &&
          (failure.kind === "missing" ||
            failure.kind === "unauthorized" ||
            failure.kind === "http")
            ? failure.body
            : null;
        setError(
          body ?? {
            code: failure === null ? "unknown" : failure.kind,
            message:
              failure === null
                ? String(caught)
                : describeFailure(failure, "rows"),
            details: null,
          }
        );
      });
  }, [
    clearConfirmTimer,
    commitToChangeLog,
    confirming,
    dbIndex,
    handleNewRowClick,
    handleReset,
    inputVals,
    insertNewRow,
    isLoggedIn,
    table,
    token,
  ]);

  const tableDisplayName =
    lib.getTableConfig(dbIndex, table, "rename") ?? table;

  return (
    <Dialog
      fullScreen={fullScreen}
      open={open}
      onClose={handleClose}
      aria-labelledby="responsive-dialog-title"
    >
      <DialogTitle id="responsive-dialog-title">
        {`Insert new row to ${tableDisplayName}`}
      </DialogTitle>
      <DialogContent>
        {error !== null && (
          <Paper id="errorPaper" style={styleSheet.paperError} elevation={4}>
            {/* `component="h3"`: the dialog's own title is the `h2`. axe's
                `heading-order` flags an `h6` following it. */}
            <Typography
              variant="subtitle1"
              component="h3"
              style={styleSheet.paperMarginTopLeft}
            >
              Request Denied
            </Typography>
            <DialogContentText style={styleSheet.paperMarginLeft}>
              {`Code: ${error.code ?? ""}`}
            </DialogContentText>
            <DialogContentText style={styleSheet.paperMarginLeft}>
              {`Message: ${error.message ?? ""}`}
            </DialogContentText>
            <DialogContentText style={styleSheet.paperMarginLeft}>
              {`Details: ${error.details ?? ""}`}
            </DialogContentText>
          </Paper>
        )}

        <DialogContentText style={styleSheet.paperMarginTop}>
          {`Unique values for the table's primary key (${primaryKeys.join(", ")}) are mandatory (*). Other constraints may be imposed by the database schema, follow instructions in the error details.`}
        </DialogContentText>

        {/*
          Was `type="subtitle1"`, a Material-UI *v0* spelling that outlived its API the
          same way `variant="title"` did in `Help.tsx`. `type` has not been a Typography
          prop since v1, so MUI passed it through to the DOM as an invalid attribute on a
          `<p>` and rendered the default `body1`. This is the only pixel that moves in
          this batch: `subtitle1`'s line-height is 1.75 against `body1`'s 1.5, so the
          label and everything below it sit 4px lower.
        */}
        <Typography
          variant="subtitle1"
          component="h3"
          style={styleSheet.cardMarginTopBottom}
        >
          New Row
        </Typography>

        {/*
          `qbFilters` until batch 7: jQuery-QueryBuilder's `filters` array, whose
          entries carried `id`, `type` and `default_value`. These are
          react-querybuilder `Field`s now (`lib.getQueryFields`), so the same three
          facts are `name`, `datatype` and `defaultValue`.
        */}
        {columnFields.map((column) => (
          <TextField
            variant="standard"
            onChange={(event) => {
              handleInput(event, column.name, kindOfField(column));
            }}
            key={column.name}
            label={column.label || column.name}
            required={primaryKeys.includes(column.name)}
            placeholder={column.holdsJson === true ? "json" : column.datatype}
            /*
             * The typed value wins over the configured default.
             *
             * The class had these the other way round -- `column.defaultValue ||
             * inputVals[...] || ""` -- so a column with a `defaultValue` in
             * `config.json` displayed that value no matter what was typed, while
             * `handleInput` went on recording the keystrokes and POSTing them. The
             * field showed one thing and sent another. No database in `config.json`
             * configures a `defaultValue`, which is why nobody has hit it.
             */
            value={inputVals[column.name]?.value ?? defaultValueText(column)}
            style={styleSheet.textField}
            margin="normal"
          />
        ))}
      </DialogContent>
      <Divider />
      <DialogActions>
        <Button onClick={handleClose}>Cancel</Button>
        <Button onClick={handleReset}>Reset</Button>
        <Button onClick={handleSubmit} color="secondary" autoFocus>
          {confirming ? "Are you sure?" : "Submit"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

const styleSheet = {
  paperMarginTopLeft: {
    paddingLeft: 16,
    paddingTop: 16,
    paddingBottom: 8,
  },
  paperMarginTop: {
    paddingLeft: 16,
    paddingTop: 16,
  },
  paperMarginLeft: {
    paddingLeft: 16,
    paddingBottom: 8,
    paddingRight: 8,
  },
  cardMarginTopBottom: {
    // For items within the same section
    marginBottom: 8,
    marginTop: 16,
  },
  textField: {
    width: "60%",
  },
  paperError: {
    backgroundColor: "pink",
  },
} as const;
