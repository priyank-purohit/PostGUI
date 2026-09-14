import React, { Component } from "react";

import LoginDialog from "./LoginDialog";
import Help from "./Help.js";

import AppBar from "@mui/material/AppBar";
import Toolbar from "@mui/material/Toolbar";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import IconButton from "@mui/material/IconButton";
import InputAdornment from "@mui/material/InputAdornment";

import SearchIcon from "@mui/icons-material/Search";
import MenuIcon from "@mui/icons-material/Menu";
import HistoryIcon from "@mui/icons-material/History";
import HelpIcon from "@mui/icons-material/HelpOutline";

import FeatureDiscoveryPrompt from "./FeatureDiscoveryPrompt/FeatureDiscoveryPrompt";

import Button from "@mui/material/Button";

import _ from "lodash";
import * as lib from "../utils/library";

import { indigo, pink } from '@mui/material/colors';

//join: predicted genes, protein seqs
export default class Navigation extends Component {
  constructor(props) {
    super(props);
    this.state = {
      isSearchBarFdpOpen: false,
      isLoginFdpOpen: null,
      loginDialogOpen: false,
      isHelpOpen: false,
    };
    this.changeSearchTermDebounce = _.debounce((value) => {
      this.props.changeSearchTerm(value);
      this.setState({
        isSearchBarFdpOpen: true,
      });
    }, 350);
  }

  /**
   * Was `componentWillReceiveProps`. Pure derived state -- it opens the login
   * feature-discovery prompt the first time the app knows the database wants
   * credentials -- so it becomes `getDerivedStateFromProps`.
   *
   * `isLoginFdpOpen === null` is doing real work: `null` means "never shown", `false`
   * means "the user dismissed it". Only the first transition may open it, which is why
   * the guard survives verbatim.
   *
   * No `lastProps` identity check is needed here, unlike RightPaneChips. The condition
   * reads only props plus a state value it then leaves non-null forever, so running it
   * again on a self-inflicted re-render cannot change the answer.
   */
  static getDerivedStateFromProps(props, state) {
    if (
      (props.publicDBStatus === "private" || props.publicDBStatus === "read") &&
      !props.isLoggedIn &&
      state.isLoginFdpOpen === null
    ) {
      return { isLoginFdpOpen: true };
    }
    return null;
  }

  changeSearchTerm(e) {
    /*if (e && ((e.key && e.key === 'Enter') || !e.target.value)) {
			this.props.changeSearchTerm(e.target.value);
		}*/
    this.changeSearchTermDebounce(e.target.value);
  }

  handleLoginButtonClick = () => {
    if (this.props.isLoggedIn) {
      // logout the user
      this.props.handleLogoutClick();
    } else {
      this.setState({
        loginDialogOpen: !this.state.loginDialogOpen,
      });
    }
  };

  handleLoginDialogCloseClick = () => {
    this.setState({
      loginDialogOpen: false,
    });
  };

  handleHelpToggle = (e) => {
    this.setState({
      isHelpOpen: !this.state.isHelpOpen,
    });
  };

  render() {
    let dbTitle =
      lib.getDbConfig(this.props.dbIndex, "title") || "Untitled database";
    let searchBarFdpOpenStyles = null;
    if (this.state.isSearchBarFdpOpen) {
      searchBarFdpOpenStyles = {
        backgroundColor: "white",
        border: "1px solid grey",
        width: 325 + "px",
        minWidth: "inherit",
      };
    } else {
      searchBarFdpOpenStyles = {
        backgroundColor: "rgba(255, 255, 255, 0.1)",
        border: "none",
        width: 45 + "%",
        maxWidth: 525 + "px",
        minWidth: 325 + "px",
      };
    }

    // Set a short window title
    document.title = dbTitle
      .replace("Database", "db")
      .replace("database", "db");

    return (
      <>
        <AppBar position="absolute">
          <Toolbar>
            <FeatureDiscoveryPrompt
              onClose={() => this.setState({ isSearchBarFdpOpen: false })}
              open={
                !this.props.leftPaneVisibility &&
                this.props.table === "" &&
                !this.state.isSearchBarFdpOpen
              }
              backgroundColor={pink[500]}
              title="Welcome to PostGUI"
              customPaddingLeft={8.5}
              subtractFromTopPos={0}
              opacity={0.95}
              description="Choose a table to query from the database schema."
            >
              <IconButton
                color="inherit"
                aria-label="Menu"
                onClick={this.props.toggleLeftPane.bind(this)}
                size="large">
                <MenuIcon />
              </IconButton>
            </FeatureDiscoveryPrompt>

            <Typography
              variant="h6"
              color="inherit"
              style={styleSheet.dbTitleFlex}
            >
              {dbTitle}
            </Typography>

            <div style={styleSheet.searchBarFlex}>
              <FeatureDiscoveryPrompt
                onClose={() => this.setState({ isSearchBarFdpOpen: false })}
                open={this.state.isSearchBarFdpOpen}
                backgroundColor={indigo[500]}
                title="Search Tables and Columns"
                customPaddingLeft={2}
                subtractFromTopPos={200}
                opacity={0.95}
                description="Can also tag each term with '[table]' or '[column]'. For example, people[table] firstname[column]."
              >
                <TextField
                  variant="standard"
                  id="search"
                  placeholder="Search"
                  onKeyPress={this.changeSearchTerm.bind(this)}
                  onChange={this.changeSearchTerm.bind(this)}
                  onFocus={this.changeSearchTerm.bind(this)}
                  type="search"
                  style={{ ...styleSheet.searchBar, ...searchBarFdpOpenStyles }}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck="false"
                  slotProps={{
                    input: {
                      startAdornment: (
                        <InputAdornment position="start">
                          <SearchIcon
                            style={
                              this.state.isSearchBarFdpOpen
                                ? { fill: "rgba(0,0,0,0.5)" }
                                : { fill: "rgba(255,255,255,0.75)" }
                            }
                          />
                        </InputAdornment>
                      ),
                    }
                  }} />
              </FeatureDiscoveryPrompt>
            </div>
            <IconButton
              style={styleSheet.rightIconsFlex}
              color="inherit"
              aria-label="History"
              onClick={this.props.toggleHistoryPane.bind(this)}
              size="large">
              <HistoryIcon style={styleSheet.floatRight} />
            </IconButton>
            <IconButton
              style={styleSheet.rightIconsFlex}
              color="inherit"
              aria-label="Help"
              onClick={this.handleHelpToggle}
              size="large">
              <HelpIcon style={styleSheet.floatRight} />
            </IconButton>
            <FeatureDiscoveryPrompt
              onClose={() => {
                this.setState({ isLoginFdpOpen: false });
              }}
              open={
                (!this.props.isLoggedIn &&
                  this.state.isLoginFdpOpen &&
                  !this.state.isSearchBarFdpOpen &&
                  !(
                    !this.props.leftPaneVisibility &&
                    this.props.table === "" &&
                    !this.state.isSearchBarFdpOpen
                  )) ||
                false
              }
              backgroundColor={pink[500]}
              title={"Private Database"}
              subtractFromTopPos={50}
              opacity={0.95}
              description="Provide your credentials for full access."
            >
              {/*
                This was `color="default"`, which v5 removed. The v5 codemod deletes the
                prop, which is wrong here: without it a contained Button falls back to
                `color="primary"` and the LOGIN chip in the indigo app bar turns indigo
                too. `color="inherit"` is the documented replacement and MUI reproduces
                the old look for it exactly -- Button's `containedInherit` variant is
                `backgroundColor: theme.palette.grey[300]` with a contrast-text
                foreground, which is what v4's `default` resolved to.
              */}
              <Button
                onClick={() => {
                  this.handleLoginButtonClick();
                }}
                color="inherit"
                variant="contained"
                style={styleSheet.rightIconsFlex}>
                {this.props.isLoggedIn ? "Logout" : "Login"}
              </Button>
            </FeatureDiscoveryPrompt>
          </Toolbar>
          <LoginDialog
            dbName={dbTitle.replace("Database", "db").replace("database", "db")}
            setUserEmailPassword={this.props.setUserEmailPassword}
            open={this.state.loginDialogOpen}
            handleLoginDialogCloseClick={this.handleLoginDialogCloseClick}
          />
          <Help
            open={this.state.isHelpOpen}
            handleHelpToggle={this.handleHelpToggle}
          />
        </AppBar>
      </>
    );
  }
}

const styleSheet = {
  dbTitleFlex: {
    flex: 0.3,
  },
  searchBarFlex: {
    flex: 0.6,
    display: "block",
    marginLeft: 5,
    marginRight: 5,
    marginTop: 0,
  },
  searchBar: {
    marginLeft: 5,
    marginRight: 5,
    background: "white",
    padding: 10,
    paddingBottom: 5,
    borderRadius: 3,
    float: "right",
    transition: "all 0.2s",
  },
  rightIconsFlex: {
    flex: 0.05,
    display: "block",
  },
  floatRight: {
    float: "right",
  },
  floatRightPadded: {
    float: "right",
    marginRight: 5,
  },
  button: {
    margin: 15,
  },
};
