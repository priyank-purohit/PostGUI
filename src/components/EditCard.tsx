/**
 * The row-editing card under the grid: the feature switch, the list of unsubmitted
 * changes, and the three buttons that submit, insert or discard them.
 *
 * This is `EditCard.js`, rewritten as a function component -- the third file in this
 * programme whose bulk turned out to be a hand-written derivation cache. Nine of its
 * thirteen state fields were copies of props (`table`, `columns`, `url`, `dbPkInfo`,
 * `changesMade`, `rowsStrikedOut`, `featureEnabled`) or computed from them
 * (`primaryKeys`, `primaryKeysAvailable`), maintained by a `getDerivedStateFromProps`
 * with a `lastProps` identity guard. Four of those nine were never read again. What is
 * left is three booleans: two "are you sure?" confirmations and whether the New Row
 * dialog is open.
 *
 * Five defects fell out of the conversion. All five needed the edit feature switched on,
 * which needs a login and a table with a primary key -- which is why they survived since
 * 2019.
 *
 * 1. **The primary keys were one render stale.** `getDerivedStateFromProps` matched
 *    `props.dbPkInfo` against `state.table` -- the table as it was *before* the update --
 *    and batch 4 preserved that deliberately, because inside the lifecycle it replaced
 *    `this.state` really was the pre-update state. It was still wrong: on the render that
 *    switched tables, `primaryKeysAvailable` described the table you had just left, so
 *    the "this table cannot be edited" notice and the edit switch disagreed with the grid
 *    for one frame. Deriving at render time cannot be stale.
 * 2. **The card announced unsubmitted changes on mount.** The constructor wrote
 *    `changesMade: props.changesMade | {}` -- a bitwise OR, not a logical one -- which
 *    evaluates to the number `0`. `getDerivedStateFromProps` returns `null` on the first
 *    render (`props === state.lastProps`), so `0` survived it, and the render's test is
 *    `JSON.stringify(this.state.changesMade) !== "{}"`. `JSON.stringify(0)` is `"0"`, so
 *    every fresh mount of this card showed the amber "Unsubmitted changes are detected,
 *    these changes will be lost if not submitted" warning with nothing unsubmitted.
 *    `featureEnabled: props.featureEnabled | false` had the same typo and the same
 *    origin, and was harmless only because `0` is falsy.
 * 3. **`handleSubmitClick` called `console.clear()`** on every press, before doing
 *    anything else. Whatever the browser had recorded about the session -- including the
 *    errors from the write that was about to be retried -- went with it.
 * 4. **The rejection tooltip read `[object Object]`.** `title={error ? errorResp : ""}`
 *    put PostgREST's error *object* in a DOM `title` attribute.
 * 5. **A `<span>` sat between `<List>` and its `<ListItem>`s**, so the list rendered
 *    `<ul><span><li>`. It was there to give the pair of list items one key; a keyed
 *    fragment does that without inventing an element the `<ul>` content model does not
 *    allow.
 *
 * One 2019 oddity is preserved rather than repaired, because repairing it would move
 * pixels: the "Remove All" button's style is `styleSheet.button && styleSheet.floatRight`,
 * which evaluates to `floatRight` alone, so that button has never had the 4px bottom
 * margin the other two do. `styleSheet.removeAllButton` below is that value, named.
 */
import CloseIcon from "@mui/icons-material/Close";
import CreateIcon from "@mui/icons-material/Create";
import DeleteIcon from "@mui/icons-material/Delete";
import DeleteOutlineIcon from "@mui/icons-material/DeleteSweep";
import ErrorIcon from "@mui/icons-material/Error";
import LockIcon from "@mui/icons-material/Lock";
import SearchIcon from "@mui/icons-material/Search";
import WarningIcon from "@mui/icons-material/Warning";
import Avatar from "@mui/material/Avatar";
import Button from "@mui/material/Button";
import { amber, pink, red } from "@mui/material/colors";
import Divider from "@mui/material/Divider";
import FormControlLabel from "@mui/material/FormControlLabel";
import FormGroup from "@mui/material/FormGroup";
import IconButton from "@mui/material/IconButton";
import List from "@mui/material/List";
import ListItem from "@mui/material/ListItem";
import ListItemAvatar from "@mui/material/ListItemAvatar";
import ListItemText from "@mui/material/ListItemText";
import Paper from "@mui/material/Paper";
import Switch from "@mui/material/Switch";
import Typography from "@mui/material/Typography";
import React, { Fragment, useCallback, useRef, useState } from "react";

import type { JsonValue, PrimaryKeyEntry, TableRow } from "../api/schemas";
import type { QueryField } from "../utils/library";
import { asText, type ChangesByTable, keyText } from "./DataTable";
import NewRow from "./NewRow";

/** How long a button waits for a confirming second press. */
const CONFIRM_MS = 4000;

/** Shared, so that an absent `lockedRows` prop is not a new array on every render. */
const NO_LOCKED_ROWS: string[] = [];

export interface EditCardProps {
  dbIndex: number;
  table: string;
  dbPkInfo?: Nullable<PrimaryKeyEntry[]>;
  /** Whether row editing is switched on. `DataTable` owns it; this only toggles it. */
  featureEnabled: boolean;
  /** Every unsubmitted change, for every table. */
  changesMade: ChangesByTable;
  /**
   * One sentence for each reason some of the rows on screen cannot be edited or deleted.
   * The grid refuses those rows without a word, so this is where the reason is.
   */
  lockedRows?: string[];
  columnFields?: QueryField[];
  isLoggedIn?: boolean;
  token?: Nullable<string>;
  insertNewRow?: (rows: TableRow[]) => void;
  submitChanges: () => void;
  deleteChange: (column: string, key: string, noRestore: boolean) => void;
  deleteTableChanges: () => void;
  changeEditFeatureEnabled: (featureEnabled: boolean) => void;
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

/** The primary keys of `table`, or `[]` when the database reports none for it. */
function primaryKeysFor(
  dbPkInfo: Nullable<PrimaryKeyEntry[]> | undefined,
  table: string
): string[] {
  if (!dbPkInfo || table === "") {
    return [];
  }
  for (const entry of dbPkInfo) {
    if (entry.table === table) {
      return entry.primary_keys;
    }
  }
  return [];
}

/**
 * A confirming button: one press arms it, a second within four seconds fires.
 *
 * Both buttons that use it had their own copy of this, differing only in the label. The
 * timer is cleared on fire so a stale one cannot disarm a button the user has just
 * re-armed.
 *
 * `action` is called from the handler and never from inside a `setArmed` updater. An
 * updater has to be pure, because React may call one twice and `StrictMode` always does:
 * until batch 16 the action ran in one, so in development every confirmed Submit wrote
 * everything twice. `DataTable.strict.test.tsx` counts the writes.
 */
function useConfirm(action: () => void): [armed: boolean, press: () => void] {
  const [armed, setArmed] = useState(false);
  const timer = useRef<Nullable<ReturnType<typeof setTimeout>>>(null);

  const press = useCallback(() => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (armed) {
      setArmed(false);
      action();
      return;
    }
    setArmed(true);
    timer.current = setTimeout(() => {
      setArmed(false);
    }, CONFIRM_MS);
  }, [action, armed]);

  return [armed, press];
}

export default function EditCard(props: EditCardProps): React.ReactElement {
  const {
    changesMade,
    changeEditFeatureEnabled,
    columnFields,
    dbIndex,
    dbPkInfo,
    deleteChange,
    deleteTableChanges,
    featureEnabled,
    insertNewRow,
    isLoggedIn,
    lockedRows = NO_LOCKED_ROWS,
    postReqToChangeLog,
    submitChanges,
    table,
    token,
  } = props;

  const [newRowDialogOpen, setNewRowDialogOpen] = useState(false);

  const primaryKeys = primaryKeysFor(dbPkInfo, table);
  const primaryKeysAvailable = primaryKeys.length > 0;

  const [submitArmed, pressSubmit] = useConfirm(submitChanges);
  const [removeArmed, pressRemove] = useConfirm(deleteTableChanges);

  const handleFeatureEnabledSwitch = useCallback(() => {
    changeEditFeatureEnabled(!featureEnabled);
  }, [changeEditFeatureEnabled, featureEnabled]);

  const toggleNewRowDialog = useCallback(() => {
    setNewRowDialogOpen((open) => !open);
  }, []);

  const handleNewRowClick = useCallback((open: boolean) => {
    setNewRowDialogOpen(open);
  }, []);

  const tableChanges = changesMade[table];
  const editing = featureEnabled && primaryKeysAvailable;
  const hasAnyChanges = Object.keys(changesMade).length > 0;

  /** The `<List>` of unsubmitted changes, or the "nothing here" row. */
  const changeLogList =
    table === "" || tableChanges === undefined ? (
      <ListItem key={-1}>
        <ListItemAvatar>
          <Avatar>
            <SearchIcon />
          </Avatar>
        </ListItemAvatar>
        <ListItemText primary="No unsubmitted changes found..." />
      </ListItem>
    ) : (
      Object.entries(tableChanges).flatMap(([column, rows]) =>
        Object.entries(rows).map(([rowId, change]) => {
          const {
            delete: markForDeletion,
            error,
            errorResp,
            errorText,
            newValue,
            oldValue,
            primaryKey,
          } = change;
          const where = keyText(primaryKey);

          return (
            // A keyed fragment, not a `<span>`: this is inside a `<ul>`. Keyed on the
            // change's own address rather than `String(i) + String(ii)`, which collided
            // as soon as a table had more than nine changed columns.
            <Fragment key={`${column}-${rowId}`}>
              {/*
                The trash button used to be a `<ListItemSecondaryAction>` child. MUI
                deprecated that component in v5 and it is slated for removal, because the
                absolutely-positioned wrapper it rendered could not be made accessible --
                the action sat outside the list item's own button, so it was unreachable
                by keyboard in the order a screen reader announced. `secondaryAction` is
                the supported replacement and renders the same thing from the ListItem
                itself. The `onClick` moves onto the IconButton, where it always belonged;
                on the wrapper it fired for clicks on the padding around the button too.
              */}
              <ListItem
                title={
                  error !== true
                    ? ""
                    : errorResp
                      ? `${errorResp.code ?? ""}: ${errorResp.message ?? ""}`
                      : (errorText ?? "")
                }
                secondaryAction={
                  <IconButton
                    aria-label="Delete"
                    size="large"
                    onClick={() => {
                      deleteChange(column, rowId, markForDeletion ?? false);
                    }}
                  >
                    <DeleteIcon />
                  </IconButton>
                }
              >
                <ListItemAvatar>
                  {error === true ? (
                    <Avatar style={styleSheet.errorAvatar}>
                      <CloseIcon />
                    </Avatar>
                  ) : markForDeletion === true ? (
                    <Avatar>
                      {" "}
                      <DeleteOutlineIcon />{" "}
                    </Avatar>
                  ) : (
                    <Avatar>
                      {" "}
                      <CreateIcon />{" "}
                    </Avatar>
                  )}
                </ListItemAvatar>
                {markForDeletion === true ? (
                  <ListItemText
                    primary="Delete row"
                    secondary={`Where ${where}`}
                  />
                ) : (
                  <ListItemText
                    primary={`${column} column changed`}
                    secondary={`From '${asText(oldValue)}' to '${asText(newValue)}' where ${where}`}
                  />
                )}
              </ListItem>

              {error === true && errorResp?.code && errorResp.message && (
                <ListItem>
                  <ListItemText
                    primary={`PostgreSQL Error Code: ${errorResp.code}`}
                    secondary={`Error: ${errorResp.message}`}
                  />
                </ListItem>
              )}

              {/*
                The database answered 200 and had not done it. There is no error code to
                show, so the sentence the snackbar showed for five seconds stays here.
              */}
              {error === true && errorText && (
                <ListItem>
                  <ListItemText
                    primary="Not done as asked"
                    secondary={errorText}
                  />
                </ListItem>
              )}
            </Fragment>
          );
        })
      )
    );

  return (
    <>
      <Paper elevation={2} style={styleSheet.topMargin}>
        {/* `component="h2"`: see the note in RightPane.tsx on the document outline. */}
        <Typography
          variant="subtitle1"
          component="h2"
          style={styleSheet.cardcardMarginLeftTop}
        >
          Edit Table Contents
        </Typography>

        {primaryKeysAvailable ? (
          <FormGroup style={styleSheet.cardMarginLeft}>
            <FormControlLabel
              control={
                <Switch
                  checked={featureEnabled}
                  onChange={handleFeatureEnabledSwitch}
                  value="featureStatus"
                />
              }
              label="Enable table edit feature"
            />
          </FormGroup>
        ) : (
          <List dense={false}>
            <ListItem>
              <ListItemAvatar>
                <Avatar style={styleSheet.secondaryAvatar}>
                  <ErrorIcon />
                </Avatar>
              </ListItemAvatar>
              <ListItemText primary="This table cannot be edited because its primary keys were not found." />
            </ListItem>
          </List>
        )}

        {editing && lockedRows.length > 0 && (
          <List dense={true}>
            {lockedRows.map((reason) => (
              <ListItem key={reason}>
                <ListItemAvatar>
                  <Avatar style={styleSheet.amberAvatar}>
                    <LockIcon />
                  </Avatar>
                </ListItemAvatar>
                <ListItemText primary={reason} />
              </ListItem>
            ))}
          </List>
        )}

        {editing ? (
          <>
            <Typography
              variant="body1"
              style={styleSheet.cardcardMarginLeftTop}
            >
              Changes made to this table
            </Typography>

            <List dense={true}>{changeLogList}</List>
          </>
        ) : hasAnyChanges ? (
          <List dense={false}>
            <ListItem>
              <ListItemAvatar>
                <Avatar style={styleSheet.amberAvatar}>
                  <WarningIcon />
                </Avatar>
              </ListItemAvatar>
              <ListItemText primary="Unsubmitted changes are detected, these changes will be lost if not submitted." />
            </ListItem>
          </List>
        ) : (
          <div />
        )}
        <Divider />

        <Button
          onClick={pressSubmit}
          disabled={!editing}
          color="primary"
          style={styleSheet.button}
          value={submitArmed ? "Are you sure?" : "Submit"}
        >
          {submitArmed ? "Are you sure?" : "Submit"}
        </Button>
        <Button
          onClick={toggleNewRowDialog}
          disabled={!editing}
          color="primary"
          style={styleSheet.button}
          value="New Row"
        >
          New Row
        </Button>
        <Button
          onClick={pressRemove}
          disabled={!editing}
          style={styleSheet.removeAllButton}
          value={removeArmed ? "Are You Sure?" : "Remove All"}
        >
          {removeArmed ? "Are You Sure?" : "Remove All"}
        </Button>
      </Paper>

      <NewRow
        dbIndex={dbIndex}
        table={table}
        open={newRowDialogOpen}
        primaryKeys={primaryKeys}
        columnFields={columnFields}
        isLoggedIn={isLoggedIn}
        token={token}
        handleNewRowClick={handleNewRowClick}
        insertNewRow={insertNewRow}
        postReqToChangeLog={postReqToChangeLog}
      />
    </>
  );
}

const styleSheet = {
  button: {
    marginBottom: 4,
  },
  /** See the note at the top of the file: the 2019 `&&` made this `floatRight` alone. */
  removeAllButton: {
    float: "right",
  },
  topMargin: {
    marginTop: 16,
  },
  cardMarginLeft: {
    // For items within the same section
    marginLeft: 32,
  },
  cardcardMarginLeftTop: {
    // For a new section
    marginLeft: 16,
    paddingTop: 16,
  },
  secondaryAvatar: {
    color: "#fff",
    backgroundColor: pink[500],
  },
  amberAvatar: {
    color: "#fff",
    backgroundColor: amber[500],
  },
  errorAvatar: {
    color: "#fff",
    backgroundColor: red[500],
  },
} as const;
