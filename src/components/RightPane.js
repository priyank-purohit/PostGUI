import React, { Component, createRef } from "react";
import Paper from "@mui/material/Paper";
import CardHeader from "@mui/material/CardHeader";
import Snackbar from "@mui/material/Snackbar";
import TextField from "@mui/material/TextField";
import { SubmitButton } from "./SubmitButton";
import Typography from "@mui/material/Typography";
import FormControlLabel from "@mui/material/FormControlLabel";
import Checkbox from "@mui/material/Checkbox";
import Tooltip from "@mui/material/Tooltip";
import Grid from "@mui/material/Grid";

import IconButton from "@mui/material/IconButton";
import CloseIcon from "@mui/icons-material/Close";

import DataTable from "./DataTable";
import RightPaneChips from "./RightPaneChips.js";

import "../styles/QueryBuilder.css";

import $ from "../vendor/queryBuilder";
import { failureOf } from "../api/errors";
import { describeFailure } from "../api/messages";
import {
  cancelRowQueries,
  invalidateRowQueries,
  isCancellation,
  queryRows,
} from "../api/queries";
import * as lib from "../utils/library";
const defaultRules = lib.getQBRules();

const timeout = 2000;
const maxRowsInOutput = 250000;

export default class RightPane extends Component {
  constructor(props) {
    super(props);

    /**
     * The `<div>` jQuery-QueryBuilder is built into.
     *
     * This was sixteen `this.refs.queryBuilder` reads against a string ref
     * (`ref="queryBuilder"`). String refs still *work* in React 18, and the batch-4
     * brief said to leave them for batch 7 unless React forced the change -- but
     * enabling StrictMode does force it: React 18 logs
     * `Component "div" contains the string ref "queryBuilder". Support for string refs
     * will be removed in a future major release` on every mount, and a console that is
     * clean apart from react-table is this batch's stated finish line. The replacement
     * is mechanical: `createRef()` here, `ref={this.queryBuilder}` on the div, and
     * `.current` at each of the sixteen reads. Batch 7 deletes all of it along with
     * jQuery-QueryBuilder itself.
     */
    this.queryBuilder = createRef();

    this.state = {
      table: props.table,
      columns: props.columns,
      visibleColumns: props.visibleColumns,
      leftPaneVisibility: props.leftPaneVisibility,
      rules: null,
      rulesFromHistoryPane: null,
      submitLoading: false,
      submitError: false,
      submitSuccess: false,
      rows: null,
      exactRowCount: this.props.exactCount || false,
      snackBarVisibility: false,
      snackBarMessage: "Unknown error occured",
      rowLimit: Math.min(this.props.rowLimit, maxRowsInOutput) || 25000,
      url: "",
    };

    this.handleRowLimitChange = this.handleRowLimitChange.bind(this);
    this.handleGetExactRowCountToggle = this.handleGetExactRowCountToggle.bind(
      this
    );
    this.handleSubmitButtonClickCancelQuery = this.handleSubmitButtonClickCancelQuery.bind(
      this
    );
    this.handleSubmitButtonClick = this.handleSubmitButtonClick.bind(this);
  }

  /**
   * Was `componentWillReceiveProps`, and it is the largest of the conversions because
   * almost nothing in it is derived state. It destroys and rebuilds a jQuery plugin
   * against a DOM node, issues a network request, and clears a timer -- all side
   * effects, which `getDerivedStateFromProps` (static, pure) cannot host. React's
   * migration guidance sends exactly this case to `componentDidUpdate`.
   *
   * Three mechanical rules make the move behaviour-preserving, and getting any of them
   * wrong is silent:
   *
   * - `newProps` becomes `this.props`, and the old `this.props` becomes `prevProps`.
   *   The same two objects, read from the other side of the render.
   * - `this.state` is still the *pre-update* state at the top of this method, exactly as
   *   it was inside the old lifecycle, because nothing else writes to it in between.
   * - Inside the `setState` callbacks, `this.props` already meant the **new** props in
   *   the old code -- the callback runs after the commit -- so those reads are unchanged.
   *
   * `prevProps === this.props` restores the trigger. `componentWillReceiveProps` ran
   * only on a parent render; `componentDidUpdate` also runs after this component's own
   * `setState`, and this one calls `setState` on every row-limit keystroke, every
   * checkbox and every query submission. Without the guard, submitting a query would
   * rebuild the query builder from under the user and fire a second request.
   */
  componentDidUpdate(prevProps) {
    if (prevProps === this.props) {
      return;
    }

    // Get rid of the timer
    clearTimeout(this.timer);
    this.timer = null;

    if (
      this.props.rulesFromHistoryPane !== null &&
      this.props.rulesFromHistoryPane !== undefined
    ) {
      // There is something the user wants to load...
      const filters = lib.getQBFilters(
        prevProps.dbIndex,
        this.state.table,
        this.state.columns,
        this.state.dbSchemaDefinitions
      );
      let rules = this.props.rulesFromHistoryPane;

      this.setState({
        rulesFromHistoryPane: rules,
      });

      // Rebuild if all columns exist in the current table list of column
      if (this.checkIfRulesColumnsAreInStateTableColumns(rules)) {
        $(this.queryBuilder.current).queryBuilder("destroy");
        $(this.queryBuilder.current)
          .queryBuilder({ filters, rules, plugins: ["not-group"] });

        //commenting this out ensures the item loads everytime
        // the problem is if current table has the column names, then it will set it to null. When the actual table is laoded, it sets to blank rules ... so if you switch from GO to Domain annotation table, the rule won't load if the column is protein_id .. which exists in both tables..
        this.props.changeRules(null);
      } else {
        $(
          this.queryBuilder.current
        ).queryBuilder.constructor.DEFAULTS.operators = lib.getQBOperators();
        $(
          this.queryBuilder.current
        ).queryBuilder.constructor.DEFAULTS.lang = lib.getQBLang();
        $(this.queryBuilder.current).queryBuilder("destroy");
        $(this.queryBuilder.current)
          .queryBuilder({ filters, defaultRules, plugins: ["not-group"] });
      }
    } else {
      this.setState({
        rulesFromHistoryPane: null,
      });
    }

    if (
      this.props.visibleColumns !== undefined &&
      prevProps.dbIndex === this.props.dbIndex &&
      this.state.table === this.props.table &&
      this.state.columns === this.props.columns &&
      this.state.leftPaneVisibility === this.props.leftPaneVisibility
    ) {
      this.setState({
        visibleColumns: this.props.visibleColumns,
      });
    } else if (this.state.leftPaneVisibility !== this.props.leftPaneVisibility) {
      this.setState({
        leftPaneVisibility: this.props.leftPaneVisibility,
      });
    } else if (prevProps.dbIndex !== this.props.dbIndex) {
      this.setState(
        {
          dbSchemaDefinitions: this.props.dbSchemaDefinitions,
          table: "",
          columns: [],
          visibleColumns: [],
          leftPaneVisibility: true,
          rules: null,
          submitLoading: true,
          submitError: false,
          submitSuccess: false,
          rawData: [],
          rows: null,
        },
        () => {
          this.rebuildQueryBuilder(
            this.queryBuilder.current,
            this.props.dbIndex,
            this.props.table,
            this.props.columns
          );
          let url =
            lib.getDbConfig(this.props.dbIndex, "url") + "/" + this.state.table;
          this.setState({ url: url + "?limit=10" });
          if (this.state.table !== "") {
            this.fetchOutput(url + "?limit=10", true);
          }
        }
      );
    } else {
      this.setState(
        {
          dbSchemaDefinitions: this.props.dbSchemaDefinitions,
          table: this.props.table,
          columns: this.props.columns,
          visibleColumns: this.props.visibleColumns,
          leftPaneVisibility: this.props.leftPaneVisibility,
          rules: null,
          submitLoading: false,
          submitError: false,
          submitSuccess: false,
          rawData: [],
          rows: null,
        },
        () => {
          this.rebuildQueryBuilder(
            this.queryBuilder.current,
            this.props.dbIndex,
            this.props.table,
            this.props.columns,
            this.props.dbSchemaDefinitions
          );
          let url =
            lib.getDbConfig(this.props.dbIndex, "url") + "/" + this.state.table;
          this.setState({ url: url + "?limit=10" });
          if (this.state.table !== "") {
            this.fetchOutput(url + "?limit=10", true);
          }
        }
      );
    }
  }

  componentDidMount() {
    const element = this.queryBuilder.current;
    this.initializeQueryBuilder(element);
  }

  componentWillUnmount() {
    $(this.queryBuilder.current).queryBuilder("destroy");
    // Was axios.cancel("qbAxiosReq") + axios.cancelAll(), which needed the axios-cancel
    // plugin installed onto the global axios instance at this module's scope. See
    // src/api/queries.ts.
    cancelRowQueries();
  }

  // Creates the QB on first render with default table (error msg for now)
  initializeQueryBuilder(element, newRules = null) {
    try {
      $(
        this.queryBuilder.current
      ).queryBuilder.constructor.DEFAULTS.operators = lib.getQBOperators();
      $(
        this.queryBuilder.current
      ).queryBuilder.constructor.DEFAULTS.lang = lib.getQBLang();

      const filters = lib.getQBFilters(
        this.props.dbIndex,
        this.state.table,
        this.state.columns,
        this.state.dbSchemaDefinitions
      );
      const rules = newRules ? newRules : defaultRules;

      $(element)
        .queryBuilder({ filters, rules, plugins: ["not-group"] });
    } catch (error) {
      console.error(error);
    }
  }

  // Destroys the old one, and creates a new QB based on the selected view's attributes
  rebuildQueryBuilder(
    element,
    dbIndex,
    table,
    columns,
    dbSchemaDefinitions,
    newRules = this.state.rulesFromHistoryPane
  ) {
    $(this.queryBuilder.current).queryBuilder("destroy");
    $(
      this.queryBuilder.current
    ).queryBuilder.constructor.DEFAULTS.operators = lib.getQBOperators();
    $(
      this.queryBuilder.current
    ).queryBuilder.constructor.DEFAULTS.lang = lib.getQBLang();
    const rules = newRules ? newRules : defaultRules;
    const filters = lib.getQBFilters(
      dbIndex,
      table,
      columns,
      dbSchemaDefinitions
    );

    this.setState({
      qbFilters: filters,
    });

    if (
      newRules !== null &&
      newRules !== undefined &&
      this.checkIfRulesColumnsAreInStateTableColumns(rules)
    ) {
      $(element)
        .queryBuilder({ filters, rules, plugins: ["not-group"] });

      //commenting this out ensures the item loads everytime
      // the problem is if current table has the column names, then it will set it to null. When the actual table is laoded, it sets to blank rules ... so if you switch from GO to Domain annotation table, the rule won't load if the column is protein_id .. which exists in both tables..
      this.props.changeRules(null);
    } else {
      $(element)
        .queryBuilder({ filters, defaultRules, plugins: ["not-group"] });
    }
  }

  recursiveColumnNameExtraction(rules) {
    let columnNames = [];
    for (let i = 0; i < rules.length; i++) {
      let potentialName = rules[i]["field"];
      if (potentialName !== null && potentialName !== undefined) {
        columnNames.push(potentialName);
      } else {
        // Check if it's a GROUP by looking for "condition" key
        if (rules[i]["condition"] === "AND" || rules[i]["condition"] === "OR") {
          let subGroupColumns = this.recursiveColumnNameExtraction(
            rules[i]["rules"]
          );
          for (let ii = 0; ii < subGroupColumns.length; ii++) {
            if (
              subGroupColumns[ii] !== null &&
              subGroupColumns[ii] !== undefined
            ) {
              columnNames.push(subGroupColumns[ii]);
            }
          }
        }
      }
    }
    return columnNames;
  }

  // Returns true if the QB rules are safe to use
  checkIfRulesColumnsAreInStateTableColumns(rawRules) {
    // Create a list of columns found in the rules user wants to load
    let columnsInNewQBRules = lib.arrNoDup(
      this.recursiveColumnNameExtraction(rawRules["rules"])
    );

    // Check if ALL the columns are existing in the current table's columns
    let allRulesColumnsInColumnsArray = true;
    for (let i = 0; i < columnsInNewQBRules.length; i++) {
      if (lib.inArray(columnsInNewQBRules[i], this.state.columns) === false) {
        allRulesColumnsInColumnsArray = false;
      }
    }
    return allRulesColumnsInColumnsArray;
  }

  // Extracts the rules recursively
  recursiveRulesExtraction(notPrefix, condition, rules) {
    let select = notPrefix + condition.toLowerCase() + "(";
    for (let i = 0; i < rules.length; i++) {
      // iterating over the first rules
      let notPrefixLocal = rules[i]["not"] === true ? "not." : "";

      if (rules[i]["condition"] === "OR" || rules[i]["condition"] === "AND") {
        if (i === rules.length - 1) {
          select += this.recursiveRulesExtraction(
            notPrefixLocal,
            rules[i]["condition"],
            rules[i]["rules"]
          );
        } else {
          select +=
            this.recursiveRulesExtraction(
              notPrefixLocal,
              rules[i]["condition"],
              rules[i]["rules"]
            ) + ",";
        }
      } else {
        let containsWildCards =
          rules[i]["operator"] === "contains"
            ? rules[i]["value"].indexOf("*") === -1
              ? "*"
              : ""
            : ""; // equals * only when user forgets to have at least 1 * in the value input box

        // For when left and right brakcets are needed
        let leftBracket = rules[i]["operator"] === "in" ? "(" : "";
        let rightBracket = rules[i]["operator"] === "in" ? ")" : "";

        // Add quotes when special chars are detected when using the 3 specific operators
        let containsSpecialChars = "";
        if (
          rules[i]["operator"] === "contains" ||
          rules[i]["operator"] === "equal" ||
          rules[i]["operator"] === "not_equal"
        ) {
          let regexContainsSpecialChars = /\W/g;
          containsSpecialChars = regexContainsSpecialChars.test(
            rules[i]["value"]
          )
            ? '"'
            : "";
        }

        if (i === rules.length - 1) {
          select +=
            rules[i]["id"] +
            "." +
            lib.translateOperatorToPostgrest(rules[i]["operator"]) +
            "." +
            containsSpecialChars +
            containsWildCards +
            leftBracket +
            rules[i]["value"] +
            rightBracket +
            containsWildCards +
            containsSpecialChars;
        } else {
          select +=
            rules[i]["id"] +
            "." +
            lib.translateOperatorToPostgrest(rules[i]["operator"]) +
            "." +
            containsSpecialChars +
            containsWildCards +
            leftBracket +
            rules[i]["value"] +
            rightBracket +
            containsWildCards +
            containsSpecialChars +
            ",";
        }
      }
    }
    select += ")";
    return select;
  }

  // Based on the extracted rules, it builds a PostgREST compliant URL for API call
  buildURLFromRules(rules) {
    let url =
      lib.getDbConfig(this.props.dbIndex, "url") + "/" + this.state.table;

    // if it is valid, proceed
    if (rules && rules["valid"] && rules["valid"] === true) {
      url += "?";

      let notPrefix = "";
      if (rules["not"] === true) {
        notPrefix = "not.";
      }

      let firstCondition = rules["condition"];
      let firstRules = rules["rules"];

      let conds = this.recursiveRulesExtraction(
        notPrefix,
        firstCondition + "=",
        firstRules
      );
      url += conds;
      url += "&limit=" + this.state.rowLimit;

      // Add SELECT columns... i.e. which columsn to retrieve
      //url += "&select=" + this.state.selectColumns;
    } else {
      /* else if (this.state.selectColumns !== null && this.state.selectColumns !== [] && this.state.selectColumns !== "") {
		            // Add SELECT columns... but this time, only selected columns, NO FILTERS
		            url += "?select=" + this.state.selectColumns;
		        }*/
      url += "?limit=" + this.state.rowLimit;
      // TODO: display a Snack bar showing an error!!!
      this.setState(
        {
          snackBarVisibility: true,
          snackBarMessage: "Incomplete query",
        },
        () => {
          this.timer = setTimeout(() => {
            this.setState({
              snackBarVisibility: false,
              snackBarMessage: "Unknown error",
            });
          }, 2500);
        }
      );
    }

    // Send updated URL to the HistoryPane
    this.props.addToHistory(url, rules);

    return url;
  }

  fetchOutput(url, skipFullCount = false) {
    // Get rid of the timer
    clearTimeout(this.timer);
    this.timer = null;

    const exactCount =
      this.state.exactRowCount === true && skipFullCount === false;
    const token =
      this.props.isLoggedIn && this.props.token ? this.props.token : null;

    queryRows(url, { exactCount, token })
      .then((result) => {
        let responseRows = null;
        let totalRows = null;
        if (result.contentRange !== null) {
          responseRows =
            1 +
            parseInt(result.contentRange.replace("/*", "").replace("0-", ""), 10);
          totalRows = parseInt(result.contentRange.replace(/0-\d*\//, ""), 10);
        }

        this.setState(
          {
            rawData: result.rows,
            rows: responseRows,
            totalRows: totalRows,
            submitLoading: false,
            submitError: false,
            submitSuccess: true,
          },
          () => {
            this.timer = setTimeout(() => {
              this.setState({
                submitLoading: false,
                submitSuccess: false,
                submitError: false,
              });
            }, timeout);
          }
        );
      })
      .catch((error) => {
        // Cancelling is what the Cancel button does; it is not an error.
        if (isCancellation(error)) {
          return;
        }
        const failure = failureOf(error);
        this.setState(
          {
            rawData: [],
            rows: null,
            submitLoading: false,
            submitSuccess: true,
            submitError: true, // both true implies request successfully reported an error
            snackBarVisibility: failure !== null,
            snackBarMessage:
              failure === null
                ? String(error)
                : describeFailure(failure, "rows"),
          },
          () => {
            this.timer = setTimeout(() => {
              this.setState({
                submitLoading: false,
                submitSuccess: false,
                submitError: false,
                snackBarVisibility: false,
              });
            }, timeout * 4);
          }
        );
      });
  }

  handleSubmitButtonClickCancelQuery() {
    cancelRowQueries();
  }

  /**
   * Re-reads the rows currently on screen. `DataTable` calls it once every write in a
   * Submit has settled.
   *
   * This is the second half of batch 4a's Finding 3b. `state.rawData` is what the grid
   * derives its rows from, and before this nothing refilled it after a PATCH or a DELETE
   * -- so the next render by this component repainted the pre-write value over a row the
   * database had already changed. Invalidating first matters because the cache key is the
   * URL: without it the refetch could legitimately be served the entry the write just
   * invalidated.
   *
   * `skipFullCount` is false so the refresh honours the "Get exact row count" checkbox,
   * which also means a DELETE updates the row-count chip.
   */
  refreshRows = () => {
    const url = this.state.url;
    if (!url) {
      return;
    }
    void invalidateRowQueries().then(() => {
      this.fetchOutput(url);
    });
  };

  // Allows NewRow.js to insert a new row to state.rawData
  insertNewRow = (row) => {
    let data = this.state.rawData;
    data.splice(0, 0, row[0]);
    this.setState({
      rawData: data,
    });
  };

  handleSubmitButtonClick = (e) => {
    // Get rid of the timer
    clearTimeout(this.timer);
    this.timer = null;

    //event.stopPropagation();
    // first show loading
    this.setState(
      {
        rawData: [],
        rows: 0,
        submitLoading: true,
        submitError: false,
        submitSuccess: false,
      },
      () => {
        let rules = null;
        try {
          rules = $(this.queryBuilder.current).queryBuilder("getRules");
        } catch (e) {
          console.error(e.toString());
        }

        this.setState({ rules: rules }, () => {
          let url = this.buildURLFromRules(rules);
          this.fetchOutput(url);
          this.setState({ url: url });
        });
        return rules;
      }
    );
  };

  increaseRowLimit = () => {
    let pseudoEvent = {};
    pseudoEvent["target"] = {};
    pseudoEvent["target"]["value"] = maxRowsInOutput;
    this.handleRowLimitChange(pseudoEvent);
  };

  handleRequestClose = () => {
    this.setState({ snackBarVisibility: false });
  };

  handleRowLimitChange(event) {
    let newLimit = event.target.value;
    if (newLimit <= 0) {
      newLimit = 1;
    } else if (newLimit > maxRowsInOutput) {
      newLimit = maxRowsInOutput;
    }

    this.setState({ rowLimit: parseInt(newLimit, 10) });
  }

  handleGetExactRowCountToggle() {
    this.setState(
      {
        exactRowCount: !this.state.exactRowCount,
      } /*, () => {
			this.createFileName();
		}*/
    );
  }

  render() {
    let tableRename = lib.getTableConfig(
      this.props.dbIndex,
      this.state.table,
      "rename"
    );
    let tableDisplayName = tableRename ? tableRename : this.state.table;

    let tableDescription = lib.getTableConfig(
      this.props.dbIndex,
      this.props.table,
      "description"
    )
      ? lib.getTableConfig(this.props.dbIndex, this.props.table, "description")
      : "";

    let hideClass = this.state.table ? "" : styleSheet.hide;
    let leftMarginClass =
      this.state.leftPaneVisibility === true
        ? styleSheet.root
        : { ...styleSheet.root, ...styleSheet.rootInvisibleLeft };
    let paperClasses = { ...hideClass, ...leftMarginClass };

    return (
      <div style={styleSheet.middlePaperSection}>
        <Paper style={paperClasses} elevation={5}>
          <CardHeader title={tableDisplayName} subheader={tableDescription} />

          <Typography type="subtitle1" style={styleSheet.cardMarginLeftTop}>
            Query Builder
          </Typography>
          <div id="query-builder" ref={this.queryBuilder} />

          <Typography type="body1" style={styleSheet.cardMarginLeftTop}>
            Options
          </Typography>

          <Grid container spacing={10} alignItems={"center"}>
            <Grid
              size={{
                sm: 10,
                md: 5
              }}>
              {/* ROW LIMIT INPUT BOX */}
              <Tooltip
                id="tooltip-bottom"
                title={
                  "Max limit is 250,000 rows. Use Batch Download option for more."
                }
                placement="bottom"
              >
                <TextField
                  variant="standard"
                  required
                  id="rowLimit"
                  type="number"
                  label="Row-limit"
                  value={this.state.rowLimit.toString()}
                  style={styleSheet.rowLimitTextField}
                  margin="normal"
                  onChange={this.handleRowLimitChange} />
              </Tooltip>
            </Grid>

            <Grid
              size={{
                sm: 10,
                md: 5
              }}>
              {/* EXACT COUNT CHECK BOX */}
              <FormControlLabel
                style={styleSheet.cardMarginLeft}
                control={
                  <Checkbox
                    color="primary"
                    onChange={this.handleGetExactRowCountToggle}
                    value="getExactRowCount"
                  />
                }
                checked={this.state.exactRowCount}
                label={"Get exact row count"}
              />
            </Grid>

            <Grid
              size={{
                sm: 2,
                md: 2
              }}>
              {/* SUBMIT FLOATING ACTION BUTTON (FAB) */}
              <div
                title="Run Query"
                onClick={this.handleSubmitButtonClickCancelQuery}
              >
                <SubmitButton
                  dbIndex={this.props.dbIndex}
                  table={this.state.table}
                  leftPaneVisibility={this.state.leftPaneVisibility}
                  getRules={this.handleSubmitButtonClick}
                  loading={this.state.submitLoading}
                  success={this.state.submitSuccess}
                  error={this.state.submitError}
                />
              </div>
            </Grid>
          </Grid>

          <Typography type="subtitle1" style={styleSheet.cardMarginLeftTop}>
            Query Results
          </Typography>

          <RightPaneChips
            rows={this.state.rows}
            totalRows={this.state.totalRows}
            rowLimit={this.state.rowLimit}
            maxRows={maxRowsInOutput}
            increaseRowLimit={this.increaseRowLimit}
          />

          <div style={styleSheet.cardMarginLeftRightTop}>
            <DataTable
              {...this.props}
              table={this.state.table}
              columns={
                this.state.visibleColumns
                  ? this.state.visibleColumns
                  : this.state.columns
              }
              allColumns={this.state.columns}
              data={this.state.rawData}
              qbFilters={this.state.qbFilters}
              url={this.state.url}
              totalRows={this.state.totalRows}
              insertNewRow={this.insertNewRow}
              refreshRows={this.refreshRows}
              noDataText={
                this.state.submitLoading
                  ? "Loading ..."
                  : this.state.submitError
                  ? "Query error"
                  : this.state.submitSuccess
                  ? "Success!"
                  : "No rows found"
              }
            />
          </div>
        </Paper>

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
      </div>
    );
  }
}

let styleSheet = {
  root: {
    paddingBottom: 50,
    marginLeft: "30%",
    marginBottom: "2%",
    transition: "all 0.25s",
  },
  rootInvisibleLeft: {
    paddingBottom: 50,
    marginLeft: "1%",
  },
  middlePaperSection: {
    width: "99%",
    height: "100%",
    marginTop: 75,
  },
  cardMarginLeft: {
    // For items within the same section
    marginLeft: 32,
  },
  cardMarginLeftRightTop: {
    marginLeft: 16,
    marginTop: 16,
    marginRight: 6,
  },
  cardMarginLeftTop: {
    // For a new section
    marginLeft: 16,
    marginTop: 32, // want a bit more space at top to clearly indicate new section...
  },
  rowLimitTextField: {
    marginLeft: 32,
    marginRight: 5,
    width: 300,
  },
  hide: {
    opacity: 0.0,
    marginTop: 75,
    visibility: "hidden",
  },
};
