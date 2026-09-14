import React from "react";
import PropTypes from "prop-types";
import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogContentText from "@mui/material/DialogContentText";
import DialogTitle from "@mui/material/DialogTitle";
import TextField from "@mui/material/TextField";
import useMediaQuery from "@mui/material/useMediaQuery";
import { useTheme } from "@mui/material/styles";
import { Divider, Paper } from "@mui/material";


import { insertRows } from "../api/client";
import { failureOf } from "../api/errors";
import { describeFailure } from "../api/messages";
import * as lib from "../utils/library";

class ResponsiveDialog extends React.Component {
  constructor(props) {
    super(props);
    this.state = {
      // See getDerivedStateFromProps.
      lastProps: props,
      open: false,
      table: props.table,
      columns: props.columns,
      allColumns: props.allColumns,
      primaryKeys: props.primaryKeys || [],
      columnFields: props.columnFields || [],
      url: props.url,
      inputVals: {},
      error: "",
      submitButtonLabel: "Submit",
    };
  }

  /**
   * Was `componentWillReceiveProps`. Pure derivation, so `getDerivedStateFromProps`.
   *
   * The `props === state.lastProps` guard is load-bearing here rather than tidy: this
   * dialog's whole job is to accumulate `inputVals` from `setState` as the user types,
   * and the block below resets `inputVals` to `{}`. Without the guard every keystroke
   * would wipe the form, because getDerivedStateFromProps -- unlike the lifecycle it
   * replaces -- also runs before renders that the component triggers itself.
   */
  static getDerivedStateFromProps(props, state) {
    if (props === state.lastProps) {
      return null;
    }
    return {
      lastProps: props,
      open: props.open,
      table: props.table,
      columns: props.columns,
      allColumns: props.allColumns,
      primaryKeys: props.primaryKeys || [],
      columnFields: props.columnFields || [],
      url: props.url,
      inputVals: {},
      error: "",
    };
  }

  handleClose = () => {
    this.props.handleNewRowClick(false);
  };

  // Reset all input fields
  handleReset = () => {
    clearTimeout(this.timer);
    let columnFieldsTemp = this.state.columnFields;
    this.setState(
      {
        columnFields: [],
        inputVals: {},
        error: "",
        submitButtonLabel: "Submit",
      },
      () => {
        this.setState({
          columnFields: columnFieldsTemp,
        });
      }
    );
  };

  handleInput = (event, column, dataType) => {
    let value = event.target.value; // New value from user
    let inputValues = this.state.inputVals || {};

    if (value === "") {
      delete inputValues[column];
    } else {
      inputValues[column] = inputValues[column] || {};
      inputValues[column]["value"] = value;
      inputValues[column]["dataType"] = dataType;
    }

    this.setState({
      inputVals: inputValues,
    });
  };

  commitToChangeLog(newRow) {
    let primaryKey = {};
    for (let i = 0; i < this.state.primaryKeys.length; i++) {
      primaryKey[this.state.primaryKeys[i]] =
        newRow[0][this.state.primaryKeys[i]];
    }

    this.props.postReqToChangeLog(
      this.props.dbIndex,
      new Date(Date.now()).toISOString(),
      this.state.table,
      primaryKey,
      "ROW_INSERT",
      "{}",
      newRow[0],
      "ROW INSERTED.",
      "public"
    );
  }

  handleSubmit = () => {
    if (this.state.submitButtonLabel === "Submit") {
      // Give user 4 seconds to confirm
      this.setState({
        submitButtonLabel: "Are you sure?",
      });
      this.timer = setTimeout(() => {
        this.setState({
          submitButtonLabel: "Submit",
        });
      }, 4000);
    } else {
      // User wants to submit for sure, so do it
      clearTimeout(this.timer);
      this.setState({
        submitButtonLabel: "Submit",
      });
      let input = this.state.inputVals;
      let keys = Object.keys(this.state.inputVals);

      let newRowURL =
        lib.getDbConfig(this.props.dbIndex, "url") + "/" + this.state.table;
      let postReqBody = {};

      for (let i = 0; i < keys.length; i++) {
        let column = keys[i];
        let rawValue = input[keys[i]]["value"];
        let dataType = input[keys[i]]["dataType"];
        let value = rawValue;

        if (dataType === "string") {
          value = String(rawValue);
        } else if (dataType === "integer" || dataType === "double") {
          value = Number(rawValue);
        } else if (dataType === "boolean") {
          value = Boolean(rawValue);
        }

        postReqBody[column] = value;
      }

      const token =
        this.props.isLoggedIn && this.props.token ? this.props.token : null;

      insertRows(newRowURL, postReqBody, { token })
        .then((rows) => {
          this.commitToChangeLog(rows);
          this.props.insertNewRow(rows);
          this.handleReset();
          this.props.handleNewRowClick(false);
        })
        .catch((error) => {
          // The error pane below renders state.error.data.{code,message,details},
          // which is PostgREST's own error body. api/errors.ts parses it into
          // `failure.body`; a transport or shape failure has no such body, so it
          // gets the one-line explanation instead.
          const failure = failureOf(error);
          this.setState(
            {
              error: {
                data:
                  failure && failure.kind !== "unreachable" && failure.kind !== "malformed"
                    ? failure.body
                    : {
                        code: failure ? failure.kind : "unknown",
                        message: failure
                          ? describeFailure(failure, "rows")
                          : String(error),
                        details: null,
                      },
              },
            },
            () => {
              let element = document.getElementById("errorPaper");
              element.scrollIntoView();
            }
          );
        });
    }
  };

  render() {
    let { fullScreen } = this.props;
    let tableRename = lib.getTableConfig(
      this.props.dbIndex,
      this.state.table,
      "rename"
    );
    let tableDisplayName = tableRename ? tableRename : this.state.table;

    return (
      <>
        <Dialog
          fullScreen={fullScreen}
          open={this.state.open}
          onClose={this.handleClose}
          aria-labelledby="responsive-dialog-title"
        >
          <DialogTitle id="responsive-dialog-title">
            {"Insert new row to " + tableDisplayName}
          </DialogTitle>
          <DialogContent>
            {this.state.error !== "" && (
              <Paper
                id="errorPaper"
                style={styleSheet.paperError}
                elevation={4}
              >
                <Typography
                  variant="subtitle1"
                  style={styleSheet.paperMarginTopLeft}
                >
                  Request Denied
                </Typography>
                <DialogContentText style={styleSheet.paperMarginLeft}>
                  {"Code: " +
                    (this.state.error && this.state.error.data
                      ? this.state.error.data.code
                      : "")}
                </DialogContentText>
                <DialogContentText style={styleSheet.paperMarginLeft}>
                  {"Message: " +
                    (this.state.error && this.state.error.data
                      ? this.state.error.data.message
                      : "")}
                </DialogContentText>
                <DialogContentText style={styleSheet.paperMarginLeft}>
                  {"Details: " +
                    (this.state.error && this.state.error.data
                      ? this.state.error.data.details
                      : "")}
                </DialogContentText>
              </Paper>
            )}

            <DialogContentText style={styleSheet.paperMarginTop}>
              {"Unique values for the table's primary key (" +
                this.state.primaryKeys.join(", ") +
                ") are mandatory (*). Other constraints may be imposed by the database schema, follow instructions in the error details."}
            </DialogContentText>

            <Typography type="subtitle1" style={styleSheet.cardMarginTopBottom}>
              New Row
            </Typography>
            <>
              {/*
                `qbFilters` until batch 7: jQuery-QueryBuilder's `filters` array, whose
                entries carried `id`, `type` and `default_value`. These are
                react-querybuilder `Field`s now (`lib.getQueryFields`), so the same three
                facts are `name`, `datatype` and `defaultValue`.
              */}
              {this.state.columnFields.map((column) => {
                return (
                  <TextField
                    variant="standard"
                    onChange={(e) =>
                      this.handleInput(e, column.name, column.datatype)
                    }
                    key={column.name}
                    label={column.label ? column.label : column.name}
                    required={this.state.primaryKeys.indexOf(column.name) >= 0}
                    placeholder={column.datatype}
                    value={
                      column.defaultValue ||
                      (this.state.inputVals[column.name]
                        ? this.state.inputVals[column.name]["value"]
                        : "") ||
                      ""
                    }
                    style={styleSheet.textField}
                    margin="normal" />
                );
              })}
            </>
          </DialogContent>
          <Divider />
          <DialogActions>
            <Button onClick={this.handleClose}>Cancel</Button>
            <Button onClick={this.handleReset}>Reset</Button>
            <Button onClick={this.handleSubmit} color="secondary" autoFocus>
              {this.state.submitButtonLabel}
            </Button>
          </DialogActions>
        </Dialog>
      </>
    );
  }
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
  cardMarginLeft: {
    marginLeft: 16,
  },
  textField: {
    width: 60 + "%",
  },
  paperError: {
    backgroundColor: "pink",
  },
};

ResponsiveDialog.propTypes = {
  fullScreen: PropTypes.bool.isRequired,
};

/**
 * `withMobileDialog` was Material-UI v4's answer to "make this dialog full-screen on a
 * phone". It was deprecated in v4.5 and removed in v5; the documented replacement is
 * `useMediaQuery` against the theme's own breakpoints.
 *
 * The v4 HOC computed `fullScreen = isWidthDown('sm', width)` -- true for the `xs` and
 * `sm` ranges -- which is exactly `theme.breakpoints.down('md')` (`max-width: 899.95px`)
 * in v5+. So the breakpoint below is not a new choice; it is the old default, written
 * down.
 *
 * `ResponsiveDialog` is a class, and a class cannot call a hook. The wrapper is the same
 * shape `DbSchema.tsx` uses for `useQuery`: a small function component that calls the
 * hooks and passes the result down as a prop, leaving the class untouched. It also keeps
 * the `fullScreen` prop `ResponsiveDialog.propTypes` still requires, so the contract the
 * HOC used to satisfy is satisfied the same way.
 */
export default function ResponsiveDialogContainer(props) {
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down("md"));
  return <ResponsiveDialog {...props} fullScreen={fullScreen} />;
}
