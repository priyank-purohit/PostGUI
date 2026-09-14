/**
 * Roboto, the typeface MUI's default theme names in `typography.fontFamily`.
 *
 * `typeface-roboto` (unmaintained since 2019, last release 0.0.75) declared all twenty
 * faces -- 100/300/400/500/700/900, each with an italic -- in one stylesheet, so the
 * build emitted 24 font files whether or not anything rendered them. `@fontsource/roboto`
 * is its maintained successor and splits them one module per weight per subset, so what
 * ships is only what is asked for. Four weights are asked for, and they are the four the
 * default theme names: 300 (`fontWeightLight`, h1/h2), 400 (`fontWeightRegular`, body and
 * most variants), 500 (`fontWeightMedium`, h6/subtitle2/button) and 700
 * (`fontWeightBold`, `<b>` and `<strong>`). No italics -- nothing in this application
 * renders one.
 *
 * `latin-` rather than the bare `@fontsource/roboto/400.css` the MUI docs show, because
 * the bare module pulls in all eight subsets (cyrillic, greek, vietnamese and the -ext
 * variants), which is 64 font files instead of 8. Every face carries a `unicode-range`,
 * so those extra subsets would change nothing a browser downloads -- only what the build
 * emits. `typeface-roboto` was latin-only, so this is the same coverage as before: text
 * outside the latin range falls back to the next font in the stack, exactly as it did.
 * Add the `latin-ext-`/`cyrillic-` modules here if a target database ever needs them.
 */
import '@fontsource/roboto/latin-300.css';
import '@fontsource/roboto/latin-400.css';
import '@fontsource/roboto/latin-500.css';
import '@fontsource/roboto/latin-700.css';
import '../styles/index.css';

import { QueryClientProvider } from '@tanstack/react-query';
import React from 'react';

import Snackbar from '@mui/material/Snackbar';
import { indigo, pink, red } from '@mui/material/colors';
import { ThemeProvider, createTheme } from '@mui/material/styles';

import { queryClient } from '../api/queries';
import { OpenApiDefinitions, PrimaryKeyEntry } from '../api/schemas';
import { INITIAL_ROW_LIMIT } from '../data/constants';
import { IConfigDatabase } from '../data/models/configModel';
import Auth from './Auth';
import HistoryPane from './HistoryPane';
import { LeftPane } from './LeftPane';
import Navigation from './Navigation.js';
import { RightPane } from './RightPane';


import * as lib from "../utils/library";
import { parseSavedQueryJson, type Query } from "../utils/queryRules";
let auth: Nullable<Auth> = null;

/**
 * The application's MUI theme.
 *
 * Material-UI v4 had no theme here at all: no `MuiThemeProvider`, no `createMuiTheme`,
 * so every component read the library's built-in default and the only styling in the
 * tree was inline `style={{...}}` objects. This is the v5+ shape -- one place that owns
 * palette, typography and component defaults, which `@mui/x-data-grid` (batch 6) and
 * `@react-querybuilder/material` (batch 7) both read.
 *
 * It carries exactly one thing, and it is not a redesign: **the palette v4 defaulted
 * to.** MUI v5 changed the built-in default from indigo/pink to blue/purple, so an
 * upgrade with an empty theme repaints the app bar, the submit FAB, every Chip and
 * every focused text field. That is not a neutral change here, because this codebase
 * hardcodes the v4 defaults in its own components: `Navigation.js` paints the
 * feature-discovery overlays `indigo[500]` and `pink[500]`, and `DbSchema.tsx` paints
 * the selected table `indigo[100]` with an `indigo[400]` icon. Take v5's default and
 * those five call sites stop matching the chrome they were picked to match -- an indigo
 * overlay over a blue app bar, an indigo row highlight beside a purple FAB. Restoring
 * the palette keeps PostGUI looking like PostGUI and keeps that intent in one place,
 * where batch 6 or a later brand decision can change it once.
 *
 * The shade choices are v4's `createPalette` defaults, not eyeballed: primary from
 * `indigo` at 300/500/700, secondary from `pink` at A200/A400/A700, error from `red` at
 * 300/500/700.
 *
 * Hoisted to module scope deliberately: `createTheme()` inside `render` would build a
 * new theme object on every render and invalidate emotion's cache with it.
 */
const theme = createTheme({
  palette: {
    primary: { light: indigo[300], main: indigo[500], dark: indigo[700] },
    secondary: { light: pink.A200, main: pink.A400, dark: pink.A700 },
    error: { light: red[300], main: red[500], dark: red[700] },
  },
  /**
   * The other default v5 changed: selection controls. `Checkbox`, `Radio` and `Switch`
   * all defaulted to `color="secondary"` in v4 and to `color="primary"` in v5+, so an
   * upgrade silently turns every unmarked one from pink to indigo -- the file-format
   * radios and "Include table headers" in the download card, and the "Enable table edit
   * feature" switch. The two call sites that *do* name a colour (`RightPane`'s exact-row-
   * count checkbox asks for `primary`, `Downloads`' column picker for `secondary`) were
   * written against the v4 default and still mean what they say; an explicit prop beats
   * `defaultProps`, so they are unaffected either way.
   */
  components: {
    MuiCheckbox: { defaultProps: { color: "secondary" } },
    MuiRadio: { defaultProps: { color: "secondary" } },
    MuiSwitch: { defaultProps: { color: "secondary" } },
    /**
     * `Button`'s default colour was `"default"` in v4 -- near-black text, or a grey[300]
     * background when contained -- and is `"primary"` in v5+. v5 also deleted the value
     * `"default"`, and its replacement is `"inherit"`, which MUI renders identically
     * (Button's `containedInherit` variant is literally `grey[300]` with contrast text).
     *
     * Seven Buttons in this tree never named a colour and so were relying on that v4
     * default: RESET in the download card, REMOVE ALL in the edit card, Cancel and Reset
     * in the New Row dialog, and the two amber contained buttons in the history pane
     * (whose inline `background` would have stayed amber while the label turned white).
     * Every other Button says `color="primary"`, `"secondary"` or `"inherit"` out loud,
     * and an explicit prop wins over `defaultProps`, so none of them move.
     *
     * This is a compatibility default, not a design choice: whichever batch restyles the
     * UI deliberately should delete it and let the seven sites pick colours on purpose.
     */
    MuiButton: { defaultProps: { color: "inherit" } },
  },
});

interface IAppProps {}

interface IAppState {
  dbIndex: number;
  table: string;
  rowLimit: number;
  exactCount: boolean;
  rulesFromURL: Nullable<Query>;
  /** Unvalidated: `HistoryPane` reads it out of `localStorage`. See `RightPaneProps`. */
  rulesFromHistoryPane: unknown;
  columns: Array<string>;
  /** `[url, rules]` for the history pane, or `[]` before the first query. */
  newHistoryItem: [string, Nullable<Query>] | [];
  visibleColumns: Array<string>;
  leftPaneVisibility: boolean;
  historyPaneVisibility: boolean;
  searchTerm: string;
  dbSchemaDefinitions: Nullable<OpenApiDefinitions>;
  dbPkInfo: Nullable<Array<PrimaryKeyEntry>>;
  userName: string;
  token: Nullable<string>;
  isLoggedIn: boolean;
  /**
   * Why the last login attempt failed, as a sentence. Before batch 3 there was nowhere
   * to put this: `Auth` swallowed every failure into `console.error` and handed back
   * `isLoggedIn: false`, so a wrong password, an unreachable server and a `login()`
   * that returns the wrong shape were all reported to the user as silence.
   */
  loginError: Nullable<string>;
}

export default class Layout extends React.Component<IAppProps, IAppState> {
  constructor(props: IAppProps) {
    super(props);

    // Parse URL
    let parsedURL = this.parseURL();

    this.state = {
      dbIndex: parsedURL["db"] || 0,
      table: parsedURL["table"] || "",
      rowLimit: parsedURL["rowLimit"] || INITIAL_ROW_LIMIT,
      exactCount: parsedURL["exactCount"] || false,
      rulesFromURL: parsedURL["urlRules"] || null,
      rulesFromHistoryPane: null,
      columns: [],
      newHistoryItem: [],
      visibleColumns: [],
      leftPaneVisibility: true,
      historyPaneVisibility: false,
      searchTerm: "",
      dbSchemaDefinitions: null,
      dbPkInfo: null,
      userName: "Unknown username",
      token: null,
      isLoggedIn: false,
      loginError: null
    };

    auth = new Auth(parsedURL["db"] || 0);

    this.setUserEmailPassword = this.setUserEmailPassword.bind(this);
    this.toggleLeftPane = this.toggleLeftPane.bind(this);
    this.toggleHistoryPane = this.toggleHistoryPane.bind(this);
    this.changeSearchTerm = this.changeSearchTerm.bind(this);
    this.changeDbIndex = this.changeDbIndex.bind(this);
    this.changeColumns = this.changeColumns.bind(this);
    this.changeDbSchemaDefinitions = this.changeDbSchemaDefinitions.bind(this);
    this.changeDbPkInfo = this.changeDbPkInfo.bind(this);
    this.changeVisibleColumns = this.changeVisibleColumns.bind(this);
    this.addToHistory = this.addToHistory.bind(this);
    this.closeHistoryPane = this.closeHistoryPane.bind(this);
    this.changeTable = this.changeTable.bind(this);
    this.changeRules = this.changeRules.bind(this);
  }

  // This should be called once, when app loads, to load a shared query via URL
  parseURL() {
    let url: string = "" + window.location.href;

    let databaseRx: RegExp = /\/db\/\d\//g;
    let tableRx: RegExp = /\/table\/\w+\/?/g;
    let queryRx: RegExp = /query=.*/g;
    let rowLimitRx: RegExp = /rowLimit=\d+/g;
    let exactCountRx: RegExp = /exactCount=True|exactCount=False/g;

    // Extract the db
    let dbExecResults: Nullable<RegExpExecArray> = databaseRx.exec(url);
    let db: number;
    if (dbExecResults) {
      db = parseInt(
        dbExecResults[0].replace(/\/db\//g, "").replace(/\//g, ""),
        10
      );
    } else {
      db = 0;
    }

    // Confirm DB exists
    let databasesMapped: Array<string> = lib
      .getDatabases()
      .map((database: IConfigDatabase) => database.title || "Untitled database");
    if (!databasesMapped[db]) {
      db = 0;
    }

    // Extract the table
    let tableExecResults: Nullable<RegExpExecArray> = tableRx.exec(url);
    let table: Nullable<string>;

    if (tableExecResults) {
      table = tableExecResults[0].replace(/\/table\//g, "").replace(/\//g, "");
    } else {
      table = null;
    }

    /*
     * Extract the query.
     *
     * This was the last unguarded `JSON.parse` in the application (ADR 0001, decision 4):
     * `query = JSON.parse(query)` on a string taken straight out of the address bar,
     * annotated `Nullable<string>` while actually holding an object, and handed to the
     * query builder without a single check. A malformed `?query=` threw a `SyntaxError`
     * out of this constructor -- before `this.state` was assigned -- and a well-formed
     * one of the wrong shape reached jQuery-QueryBuilder and threw there instead.
     *
     * `parseSavedQueryJson` (`utils/queryRules.ts`) answers `null` for both, which is the
     * same thing the application already did for a link with no `?query=` at all.
     */
    let queryExecResults: Nullable<RegExpExecArray> = queryRx.exec(url);
    let query: Nullable<Query> = null;
    if (queryExecResults) {
      query = parseSavedQueryJson(
        decodeURIComponent(queryExecResults[0].replace("query=", ""))
      );
    }

    // Extract the rowLimit
    let rowLimitExecResults: Nullable<RegExpExecArray> = rowLimitRx.exec(url);
    let rowLimit: Nullable<number>;
    if (rowLimitExecResults) {
      rowLimit = parseInt(rowLimitExecResults[0].replace(/rowLimit=/g, ""), 10);
    } else {
      rowLimit = null;
    }

    // Extract the exactCount
    let exactCountExecResults: Nullable<RegExpExecArray> = exactCountRx.exec(
      url
    );
    let exactCount: boolean;
    if (exactCountExecResults) {
      exactCount =
        exactCountExecResults[0].replace(/exactCount=/g, "") === "True";
    } else {
      exactCount = false;
    }

    return {
      db: db,
      table: table,
      urlRules: query,
      rowLimit: rowLimit,
      exactCount: exactCount
    };
  }

  toggleLeftPane() {
    this.setState({
      leftPaneVisibility: !this.state.leftPaneVisibility
    });
  }

  toggleHistoryPane() {
    this.setState({
      historyPaneVisibility: !this.state.historyPaneVisibility
    });
  }

  closeHistoryPane() {
    this.setState({
      historyPaneVisibility: false
    });
  }

  changeDbIndex(newIndex: number) {
    this.setState({
      dbIndex: newIndex,
      isLoggedIn: false,
      token: null,
      userName: "Unknown username",
      loginError: null
    });

    if (auth) {
      auth.setDb(newIndex);

      // Get new token usign existing credentials. Otherwise log out the user
      auth.getUserDetails().then(resp => {
        if (resp.isLoggedIn) {
          this.setState({
            token: resp.jwtToken,
            userName: resp.name,
            isLoggedIn: true,
            loginError: null
          });
        } else {
          this.setState({
            isLoggedIn: false,
            token: null,
            userName: "Unknown username",
            loginError: resp.error
          });
        }
      });
    }
  }

  changeSearchTerm(newTerm: string) {
    this.setState({ searchTerm: newTerm });
  }

  changeTable(newTable: string) {
    this.setState({
      table: newTable
    });
  }

  changeRules(newRules: unknown) {
    this.setState({
      rulesFromHistoryPane: newRules
    });
  }

  changeDbSchemaDefinitions(newDefinitions: OpenApiDefinitions) {
    this.setState({
      dbSchemaDefinitions: newDefinitions
    });
  }

  changeDbPkInfo(pkInfo: Array<PrimaryKeyEntry>) {
    this.setState({
      dbPkInfo: pkInfo
    });
  }

  changeColumns(newColumns: Array<string>) {
    this.setState({
      columns: newColumns
    });
  }

  addToHistory(newUrl: string, newRules: Nullable<Query>) {
    this.setState({
      newHistoryItem: [newUrl.replace(/\?limit=\d*/g, ""), newRules]
    });
  }

  changeVisibleColumns(newVisibleColumns: Array<string>) {
    this.setState({
      visibleColumns: newVisibleColumns
    });
  }

  handleLogoutClick = () => {
    if (auth) {
      auth.logout();
    }
    this.setState({
      token: null,
      userName: "Unknown username",
      isLoggedIn: false,
      loginError: null
    });
  };

  setUserEmailPassword(email: string, password: string) {
    if (auth) {
      auth.setCredentials(email, password);
      auth.getUserDetails().then(resp => {
        if (resp.isLoggedIn) {
          this.setState({
            token: resp.jwtToken,
            userName: resp.name,
            isLoggedIn: true,
            loginError: null
          });
        } else {
          this.setState({
            isLoggedIn: false,
            token: null,
            userName: "Unknown username",
            loginError: resp.error
          });
        }
        if (
          this.state.rulesFromURL &&
          lib.getDbConfig(this.state.dbIndex, "publicDbAcessType") ===
            "private" &&
          resp.isLoggedIn
        ) {
          this.changeRules(this.state.rulesFromURL);
        }
      });
    }
  }

  componentDidMount() {
    if (
      this.state.rulesFromURL &&
      lib.getDbConfig(this.state.dbIndex, "publicDbAcessType") !== "private"
    ) {
      this.changeRules(this.state.rulesFromURL);
      // setTimeout( ()=> {
      // 	history.pushState('Shared Query', 'Shared Query', 'https://localhost:3000/');
      // }, 1000);
    }

    // TRY TO GET a token usign existing credentials
    if (auth) {
      auth.getUserDetails().then(resp => {
        if (resp.isLoggedIn) {
          this.setState({
            token: resp.jwtToken,
            userName: resp.name,
            isLoggedIn: true,
            loginError: null
          });
        } else if (resp.error) {
          this.setState({ loginError: resp.error });
        }
      });
    }
  }

  dismissLoginError = () => {
    this.setState({ loginError: null });
  };

  render() {
    let publicDBStatus =
      lib.getDbConfig(this.state.dbIndex, "publicDbAcessType") || "read";
    return (
      <ThemeProvider theme={theme}>
        <QueryClientProvider client={queryClient}>
          <Navigation
            {...this.state}
            changeSearchTerm={this.changeSearchTerm}
            toggleLeftPane={this.toggleLeftPane}
            toggleHistoryPane={this.toggleHistoryPane}
            setUserEmailPassword={this.setUserEmailPassword}
            publicDBStatus={publicDBStatus}
            handleLogoutClick={this.handleLogoutClick}
          />

          <div className="bodyDiv">
            <LeftPane
              {...this.state}
              changeSearchTerm={this.changeSearchTerm}
              changeDbIndex={this.changeDbIndex}
              changeTable={this.changeTable}
              changeColumns={this.changeColumns}
              changeDbSchemaDefinitions={this.changeDbSchemaDefinitions}
              changeDbPkInfo={this.changeDbPkInfo}
              changeVisibleColumns={this.changeVisibleColumns}
              publicDBStatus={publicDBStatus}
            />
            <RightPane
              {...this.state}
              changeRules={this.changeRules}
              addToHistory={this.addToHistory}
              publicDBStatus={publicDBStatus}
            />
            <HistoryPane
              {...this.state}
              closeHistoryPane={this.closeHistoryPane}
              changeTable={this.changeTable}
              changeRules={this.changeRules}
              publicDBStatus={publicDBStatus}
            />
          </div>

          {/*
            Bug 1's user-visible half. A failed login now says why -- wrong password,
            unreachable server, or a login() whose response does not carry a usable
            tokenExpiry -- instead of leaving the UI looking logged out for no stated
            reason (or, worse, logged in for an hour it invented itself).
          */}
          <Snackbar
            anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
            open={this.state.loginError !== null}
            onClose={this.dismissLoginError}
            autoHideDuration={12000}
            message={
              <span id="login-error-message">{this.state.loginError}</span>
            }
            slotProps={{
              content: { "aria-describedby": "login-error-message" }
            }}
          />
        </QueryClientProvider>
      </ThemeProvider>
    );
  }
}

// Takes the query part of the URL used to make PostgREST API call and converts to an array object that can be traversed
/*parseURLRules(urlQuery) {
		if (urlQuery === null) {
			return null;
		}

		urlQuery = urlQuery.replace(/not.and=\(/g, "(not.and,").replace(/not.or=\(/g, "(not.or,");
		urlQuery = urlQuery.replace(/not.and\(/g, "(not.and,").replace(/not.or\(/g, "(not.or,");
		urlQuery = urlQuery.replace(/and=\(/g, "(and,").replace(/or=\(/g, "(or,");
		urlQuery = urlQuery.replace(/and\(/g, "(and,").replace(/or\(/g, "(or,");

		urlQuery = urlQuery.replace(/\(/g, "[").replace(/\)\s/g, "], ");
		urlQuery = urlQuery.replace(/\)/g, "]");
		urlQuery = urlQuery.replace(/\s+/, ", ");
		urlQuery = "[" + urlQuery + "]";
		urlQuery = urlQuery.replace(/[^[\],\s]+/g, "\"$&\"");
		urlQuery = urlQuery.replace(/" /g, "\", ");

		urlQuery = JSON.parse(urlQuery);
		if (urlQuery.length === 1 && urlQuery[0] instanceof Array) {
			urlQuery = urlQuery[0];
		}

		return this.recursiveRulesCreation(urlQuery);
	}*/

// Takes a tranversable array object and converts to jQB compliant JSON object
/*recursiveRulesCreation(arrayObj) {
		let rules = {};
		let rulesElement = [];
		for (let i = 0; i < arrayObj.length; i++) {
			if (i === 0) {
				// Condition + Not + Valid
				rules.condition = arrayObj[0].replace("not.","").toUpperCase();
				rules.not = arrayObj[0].replace(".and", "").replace(".or", "") === "not";
				rules.valid = true;
			} else {
				// Rules
				if (arrayObj[i] instanceof Array) {
					rulesElement.push(this.recursiveRulesCreation(arrayObj[i]));
				} else {
					let rule = arrayObj[i].split(".");
					rulesElement.push({
						id: rule[0],
						field: rule[0],
						operator: lib.translateOperatorTojQB(rule[1]),
						value: rule[2]
					});
				}
				rules.rules = rulesElement;
			}
		}
		return rules;
	}*/
