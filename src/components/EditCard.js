import React, { Component } from "react";

import NewRow from "./NewRow.js";

import Button from "@mui/material/Button";
import Paper from "@mui/material/Paper";
import Typography from "@mui/material/Typography";

import Divider from "@mui/material/Divider";
import FormGroup from "@mui/material/FormGroup";
import FormControlLabel from "@mui/material/FormControlLabel";
import Switch from "@mui/material/Switch";
import Snackbar from "@mui/material/Snackbar";
import IconButton from "@mui/material/IconButton";
import CloseIcon from "@mui/icons-material/Close";

import List from "@mui/material/List";
import ListItem from "@mui/material/ListItem";
import ListItemAvatar from "@mui/material/ListItemAvatar";
import ListItemText from "@mui/material/ListItemText";

import Avatar from "@mui/material/Avatar";
import CreateIcon from "@mui/icons-material/Create";
import SearchIcon from "@mui/icons-material/Search";
import ErrorIcon from "@mui/icons-material/Error";
import WarningIcon from "@mui/icons-material/Warning";
import DeleteIcon from "@mui/icons-material/Delete";
import DeleteOutlineIcon from "@mui/icons-material/DeleteSweep";

import { pink, red, amber } from '@mui/material/colors';

//const timeout = 2000;

export default class EditCard extends Component {
  constructor(props) {
    super(props);
    this.state = {
      // See getDerivedStateFromProps: the identity of the props object the derived
      // fields below came from.
      lastProps: props,

      table: props.table,
      columns: props.columns,
      url: props.url,

      dbPkInfo: {},
      primaryKeysAvailable: false,
      primaryKeys: [],

      featureEnabled: props.featureEnabled | false,
      changesMade: props.changesMade | {},
      rowsStrikedOut: props.rowsStrikedOut,

      snackBarVisibility: false,
      snackBarMessage: "Unknown error occured",

      submitButtonLabel: "Submit",
      removeButtonLabel: "Remove All",

      newRowDialogOpen: false,
    };

    this.handleFeatureEnabledSwitch = this.handleFeatureEnabledSwitch.bind(
      this
    );
    this.handleSubmitClick = this.handleSubmitClick.bind(this);
    this.handleNewRowClick = this.handleNewRowClick.bind(this);
    this.handleRemoveAllClick = this.handleRemoveAllClick.bind(this);
  }

  /**
   * Was `componentWillReceiveProps`. Pure derivation, so `getDerivedStateFromProps`.
   *
   * Two orderings from the original are preserved deliberately, because both are
   * observable:
   *
   * - The primary-key lookup matches against `state.table`, the table as it was
   *   *before* this update, not `props.table`. Inside the old lifecycle `this.state`
   *   was still the pre-update state, since the two `setState` calls were batched into
   *   one render. `state` here is the same value.
   * - `primaryKeys` and `primaryKeysAvailable` are reset first and only then possibly
   *   set, so a table with no primary key clears the previous table's.
   *
   * `props === state.lastProps` keeps this firing exactly where the old lifecycle did:
   * on a parent render, not on this component's own `setState` (the Remove All button
   * and the snackbar both do that).
   */
  static getDerivedStateFromProps(props, state) {
    if (props === state.lastProps) {
      return null;
    }

    const next = {
      lastProps: props,
      table: props.table,
      columns: props.columns,
      url: props.url,
      dbPkInfo: props.dbPkInfo,
      primaryKeys: [],
      primaryKeysAvailable: false,
      changesMade: props.changesMade,
      rowsStrikedOut: props.rowsStrikedOut,
      featureEnabled: props.featureEnabled,
    };

    // Enable PK related features if table has a PK
    if (props.dbPkInfo && state.table) {
      for (const entry of props.dbPkInfo) {
        if (entry["table"] === state.table) {
          next.primaryKeys = entry["primary_keys"];
          next.primaryKeysAvailable =
            JSON.stringify(entry["primary_keys"]) !== "[]";
        }
      }
    }

    return next;
  }

  handleRemoveAllClick(e) {
    if (this.state.removeButtonLabel === "Remove All") {
      this.setState({
        removeButtonLabel: "Are You Sure?",
      });
      this.timer = setTimeout(() => {
        this.setState({
          removeButtonLabel: "Remove All",
        });
      }, 4000);
    } else {
      clearTimeout(this.timer);
      this.setState({
        removeButtonLabel: "Remove All",
      });
      this.props.deleteTableChanges();
    }
  }

  // Opens a dialog to allow user to insert a new row to the table
  handleNewRowClick(newState) {
    if (newState === false || newState === true) {
      this.setState({
        newRowDialogOpen: newState,
      });
    } else {
      this.setState({
        newRowDialogOpen: !this.state.newRowDialogOpen,
      });
    }
  }

  handleSubmitClick() {
    console.clear();

    if (this.state.submitButtonLabel === "Submit") {
      this.setState({
        submitButtonLabel: "Are you sure?",
      });
      this.timer = setTimeout(() => {
        this.setState({
          submitButtonLabel: "Submit",
        });
      }, 4000);
    } else {
      clearTimeout(this.timer);
      this.setState({
        submitButtonLabel: "Submit",
      });
      this.props.submitChanges();
    }
  }

  // Toggle the switch
  handleFeatureEnabledSwitch() {
    // Set the featureEnabled state to opposite of what it is at the moment...
    this.setState(
      {
        featureEnabled: !this.state.featureEnabled,
      },
      () => {
        this.props.changeEditFeatureEnabled(this.state.featureEnabled);
      }
    );
  }

  // Converts the JSON object for PK into a string that can be displayed to user
  primaryKeyStringify(primaryKey) {
    let keys = Object.keys(primaryKey);
    let stringified = "";

    for (let i in Object.keys(primaryKey)) {
      stringified += keys[i] + " = " + primaryKey[keys[i]];
      if (parseInt(i, 10) !== keys.length - 1) {
        stringified += " and ";
      }
    }
    return stringified;
  }

  // Creates the <list> that shows the changes made
  createChangeLogList() {
    if (
      this.state.table === "" ||
      JSON.stringify(this.state.changesMade) === "{}" ||
      this.state.changesMade[this.state.table] === null ||
      this.state.changesMade[this.state.table] === undefined
    ) {
      return (
        <ListItem key={-1}>
          <ListItemAvatar>
            <Avatar>
              <SearchIcon />
            </Avatar>
          </ListItemAvatar>
          <ListItemText primary={"No unsubmitted changes found..."} />
        </ListItem>
      );
    }

    let length = Object.keys(this.state.changesMade[this.state.table]).length;
    let keys = Object.keys(this.state.changesMade[this.state.table]);
    let listItems = [];

    for (let i = 0; i < length; i++) {
      let column = keys[i];

      let change = this.state.changesMade[this.state.table][column];
      let changeCount = Object.keys(change).length;

      for (let ii = 0; ii < changeCount; ii++) {
        let oldValue = change[Object.keys(change)[ii]]["oldValue"];
        let newValue = change[Object.keys(change)[ii]]["newValue"];
        let markForDeletion = change[Object.keys(change)[ii]]["delete"];
        let primaryKey = change[Object.keys(change)[ii]]["primaryKey"];
        let error = change[Object.keys(change)[ii]]["error"];
        let errorResp = change[Object.keys(change)[ii]]["errorResp"];

        listItems.push(
          <span key={String(i) + String(ii) + "span"}>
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
              key={String(i) + String(ii)}
              title={error ? errorResp : ""}
              secondaryAction={
                <IconButton
                  aria-label="Delete"
                  size="large"
                  onClick={this.props.deleteChange.bind(
                    this,
                    column,
                    Object.keys(change)[ii],
                    markForDeletion || false
                  )}
                >
                  <DeleteIcon />
                </IconButton>
              }
            >
              <ListItemAvatar>
                {error ? (
                  <Avatar style={styleSheet.errorAvatar}>
                    <CloseIcon />
                  </Avatar>
                ) : markForDeletion ? (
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
              {markForDeletion ? (
                <ListItemText
                  primary={"Delete row"}
                  secondary={"Where " + this.primaryKeyStringify(primaryKey)}
                />
              ) : (
                <ListItemText
                  primary={column + " column changed"}
                  secondary={
                    "From '" +
                    oldValue +
                    "' to '" +
                    newValue +
                    "' where " +
                    this.primaryKeyStringify(primaryKey)
                  }
                />
              )}
            </ListItem>

            {error && errorResp && errorResp.code && errorResp.message && (
              <ListItem key={String(i) + String(ii) + "err"}>
                <ListItemText
                  primary={"PostgreSQL Error Code: " + errorResp.code}
                  secondary={"Error: " + errorResp.message}
                />
              </ListItem>
            )}
          </span>
        );
      }
    }
    return listItems;
  }

  render() {
    return (
      <>
        <Paper elevation={2} style={styleSheet.topMargin}>
          <Typography
            variant="subtitle1"
            style={styleSheet.cardcardMarginLeftTop}
          >
            Edit Table Contents
          </Typography>

          {this.state.primaryKeysAvailable ? (
            <FormGroup style={styleSheet.cardMarginLeft}>
              <FormControlLabel
                control={
                  <Switch
                    checked={this.state.featureEnabled}
                    onChange={this.handleFeatureEnabledSwitch}
                    value="featureStatus"
                  />
                }
                label="Enable table edit feature"
              />
            </FormGroup>
          ) : (
            <>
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
            </>
          )}

          {this.state.featureEnabled && this.state.primaryKeysAvailable ? (
            <>
              <Typography
                variant="body1"
                style={styleSheet.cardcardMarginLeftTop}
              >
                Changes made to this table
              </Typography>

              <List dense={true}>{this.createChangeLogList()}</List>
            </>
          ) : JSON.stringify(this.state.changesMade) !== "{}" ? (
            <>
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
            </>
          ) : (
            <div />
          )}
          <Divider />

          <Button
            onClick={this.handleSubmitClick}
            disabled={
              !(this.state.featureEnabled && this.state.primaryKeysAvailable)
            }
            color="primary"
            style={styleSheet.button}
            value={this.state.submitButtonLabel}
          >
            {this.state.submitButtonLabel}
          </Button>
          <Button
            onClick={this.handleNewRowClick}
            disabled={
              !(this.state.featureEnabled && this.state.primaryKeysAvailable)
            }
            color="primary"
            style={styleSheet.button}
            value={"New Row"}
          >
            {"New Row"}
          </Button>
          <Button
            onClick={this.handleRemoveAllClick}
            disabled={
              !(this.state.featureEnabled && this.state.primaryKeysAvailable)
            }
            style={styleSheet.button && styleSheet.floatRight}
            value={this.state.removeButtonLabel}
          >
            {this.state.removeButtonLabel}
          </Button>
        </Paper>

        <NewRow
          {...this.props}
          open={this.state.newRowDialogOpen}
          primaryKeys={this.state.primaryKeys}
          handleNewRowClick={this.handleNewRowClick}
        />

        <Snackbar
          anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
          open={this.state.snackBarVisibility}
          onClose={this.handleRequestClose}
          message={<span id="message-id">{this.state.snackBarMessage}</span>}
          action={[
            <IconButton
              key="close"
              aria-label="Close"
              color="secondary"
              style={styleSheet.close}
              onClick={this.handleRequestClose}
              size="large">
              {" "}
              <CloseIcon />{" "}
            </IconButton>,
          ]}
          slotProps={{
            content: { "aria-describedby": "message-id" }
          }}
        />
      </>
    );
  }
}

const styleSheet = {
  button: {
    marginBottom: 4,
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
  floatRight: {
    float: "right",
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
};
