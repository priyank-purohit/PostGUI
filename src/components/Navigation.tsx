/**
 * The application bar: the left-pane toggle, the database title, the search field, the
 * history and help buttons, and the login control.
 *
 * This is `Navigation.js`, rewritten as a function component. The class carried two
 * pieces of machinery this does not need:
 *
 * - **A `getDerivedStateFromProps` whose whole job was a three-state boolean.**
 *   `isLoginFdpOpen` was `null` for "never shown", `true` for "showing" and `false` for
 *   "dismissed", and the lifecycle moved it from `null` to `true` the first time the app
 *   knew the database wanted credentials. What that encodes is one fact -- has the user
 *   dismissed it -- plus a condition that can simply be computed. `publicDBStatus` comes
 *   from `config.json` and never changes during a session, so the "first transition
 *   only" guard was protecting against something that cannot happen.
 * - **Six `this.method.bind(this)` calls in `render`.** Each made a new function
 *   identity on every render, which is what `useCallback` is for.
 *
 * `document.title` moves out of `render` and into an effect. Writing to the document
 * from a render body is a side effect during render -- the thing the React Compiler's
 * lint rules name `purity`, and the reason a component can be called twice under
 * StrictMode without anybody noticing that it does.
 */
import HelpIcon from "@mui/icons-material/HelpOutlineOutlined";
import HistoryIcon from "@mui/icons-material/History";
import MenuIcon from "@mui/icons-material/Menu";
import SearchIcon from "@mui/icons-material/Search";
import AppBar from "@mui/material/AppBar";
import Button from "@mui/material/Button";
import { indigo, pink } from "@mui/material/colors";
import IconButton from "@mui/material/IconButton";
import InputAdornment from "@mui/material/InputAdornment";
import TextField from "@mui/material/TextField";
import Toolbar from "@mui/material/Toolbar";
import Typography from "@mui/material/Typography";
import React, { useCallback, useEffect, useMemo, useState } from "react";

import { debounce } from "../utils/debounce";
import * as lib from "../utils/library";
import FeatureDiscoveryPrompt from "./FeatureDiscoveryPrompt/FeatureDiscoveryPrompt";
import Help from "./Help";
import LoginDialog from "./LoginDialog";

/** How long the search field waits after the last keystroke before it filters. */
const SEARCH_DEBOUNCE_MS = 350;

export interface NavigationProps {
  dbIndex: number;
  table: string;
  isLoggedIn: boolean;
  leftPaneVisibility: boolean;
  /** `read` | `write` | `private`, out of `config.json`. */
  publicDBStatus: string;
  /** The search the schema tree is filtered by. The tree can clear it too. */
  searchTerm: string;
  changeSearchTerm: (term: string) => void;
  toggleLeftPane: () => void;
  toggleHistoryPane: () => void;
  setUserEmailPassword: (email: string, password: string) => void;
  handleLogoutClick: () => void;
}

/** The window title the app bar sets, which is the database title abbreviated. */
function shortTitle(dbTitle: string): string {
  return dbTitle.replace("Database", "db").replace("database", "db");
}

export default function Navigation(props: NavigationProps): React.ReactElement {
  const {
    changeSearchTerm,
    dbIndex,
    handleLogoutClick,
    isLoggedIn,
    leftPaneVisibility,
    publicDBStatus,
    searchTerm,
    setUserEmailPassword,
    table,
    toggleHistoryPane,
    toggleLeftPane,
  } = props;

  const [isSearchBarFdpOpen, setSearchBarFdpOpen] = useState(false);
  /** Whether the user has dismissed the login prompt. See the note at the top. */
  const [loginFdpDismissed, setLoginFdpDismissed] = useState(false);
  const [loginDialogOpen, setLoginDialogOpen] = useState(false);
  const [isHelpOpen, setHelpOpen] = useState(false);

  /**
   * What is in the search field, which runs ahead of `searchTerm` by the debounce.
   *
   * The field follows the term in one direction only: when the search is cleared somewhere
   * else (the schema tree's chip, or a change of database), the field empties. It must not
   * follow any other change, because a term that arrives while somebody is still typing is
   * older than what they have typed.
   */
  const [searchText, setSearchText] = useState("");
  const [followed, setFollowed] = useState({ searchTerm, dbIndex });
  if (followed.searchTerm !== searchTerm || followed.dbIndex !== dbIndex) {
    setFollowed({ searchTerm, dbIndex });
    if (searchTerm === "" || followed.dbIndex !== dbIndex) {
      setSearchText("");
    }
  }

  const dbTitle = lib.getDbConfig(dbIndex, "title") ?? "Untitled database";
  const windowTitle = shortTitle(dbTitle);

  useEffect(() => {
    document.title = windowTitle;
  }, [windowTitle]);

  /**
   * Memoised on the callback it wraps, and cancelled on the way out.
   *
   * The class created one debounced function in its constructor and never cancelled it,
   * so a keystroke within 350 ms of unmount called `setState` on a dead component. That
   * was invisible in an application that never unmounted its app bar; it is not
   * invisible in a test file that renders the shell three times.
   */
  const changeSearchTermDebounced = useMemo(
    () =>
      debounce((value: string) => {
        changeSearchTerm(value);
        setSearchBarFdpOpen(true);
      }, SEARCH_DEBOUNCE_MS),
    [changeSearchTerm]
  );

  useEffect(() => {
    return () => {
      changeSearchTermDebounced.cancel();
    };
  }, [changeSearchTermDebounced]);

  // A keystroke still waiting when the search is cleared would bring the old search back.
  useEffect(() => {
    if (searchTerm === "") {
      changeSearchTermDebounced.cancel();
    }
  }, [changeSearchTermDebounced, dbIndex, searchTerm]);

  const handleSearchChange = useCallback(
    (event: React.SyntheticEvent) => {
      const target = event.target;
      if (target instanceof HTMLInputElement) {
        setSearchText(target.value);
        changeSearchTermDebounced(target.value);
      }
    },
    [changeSearchTermDebounced]
  );

  const handleLoginButtonClick = useCallback(() => {
    if (isLoggedIn) {
      handleLogoutClick();
    } else {
      setLoginDialogOpen((open) => !open);
    }
  }, [handleLogoutClick, isLoggedIn]);

  const handleLoginDialogCloseClick = useCallback(() => {
    setLoginDialogOpen(false);
  }, []);

  const handleHelpToggle = useCallback(() => {
    setHelpOpen((open) => !open);
  }, []);

  const closeSearchBarFdp = useCallback(() => {
    setSearchBarFdpOpen(false);
  }, []);

  const dismissLoginFdp = useCallback(() => {
    setLoginFdpDismissed(true);
  }, []);

  const searchBarFdpOpenStyles: React.CSSProperties = isSearchBarFdpOpen
    ? {
        backgroundColor: "white",
        border: "1px solid grey",
        width: "325px",
        minWidth: "inherit",
      }
    : {
        backgroundColor: "rgba(255, 255, 255, 0.1)",
        border: "none",
        width: "45%",
        maxWidth: "525px",
        minWidth: "325px",
      };

  /** The "choose a table" prompt: nothing selected and no schema on screen to pick from. */
  const welcomeFdpOpen =
    !leftPaneVisibility && table === "" && !isSearchBarFdpOpen;

  /**
   * The login prompt. The class's `isLoginFdpOpen === null` sentinel is this condition
   * plus `loginFdpDismissed`; the two prompts are mutually exclusive, as they were.
   */
  const loginFdpOpen =
    (publicDBStatus === "private" || publicDBStatus === "read") &&
    !isLoggedIn &&
    !loginFdpDismissed &&
    !isSearchBarFdpOpen &&
    !welcomeFdpOpen;

  return (
    <AppBar position="absolute">
      <Toolbar>
        <FeatureDiscoveryPrompt
          onClose={closeSearchBarFdp}
          open={welcomeFdpOpen}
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
            onClick={toggleLeftPane}
            size="large"
          >
            <MenuIcon />
          </IconButton>
        </FeatureDiscoveryPrompt>

        {/*
          `component="h1"`, `variant="h6"`. The application had no level-one heading at
          all -- axe's `page-has-heading-one` -- and every heading in the tree came out as
          an `<h6>`, because MUI's default variant mapping sends both `h6` and `subtitle1`
          there. The document outline was eight sibling h6s and nothing above them.
          Nothing moves visually: `variant` still decides the type scale.
        */}
        <Typography
          variant="h6"
          component="h1"
          style={styleSheet.dbTitleFlex}
          sx={{ color: "inherit" }}
        >
          {dbTitle}
        </Typography>

        <div style={styleSheet.searchBarFlex}>
          <FeatureDiscoveryPrompt
            onClose={closeSearchBarFdp}
            open={isSearchBarFdpOpen}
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
              value={searchText}
              onKeyUp={handleSearchChange}
              onChange={handleSearchChange}
              onFocus={handleSearchChange}
              type="search"
              style={{ ...styleSheet.searchBar, ...searchBarFdpOpenStyles }}
              /*
                The app bar is indigo and this input was rendering MUI's default
                `text.primary` -- near-black on #5262bc, which axe measured at 3.53:1.
                `color: inherit` takes the AppBar's own contrast text (white, 8.6:1), and
                the placeholder's opacity goes up from MUI's 0.42, which would put the
                word "Search" at 2.9:1 even in white.

                While the hint is open the field is white instead, so there the text has to
                be dark. White on both was batch 11's mistake: what you typed disappeared.
              */
              sx={{
                // On `.MuiInputBase-root`, which is where the colour actually comes
                // from: MUI sets `color: text.primary` there and the `<input>` inside is
                // `color: currentColor`, so `sx={{ color }}` on the `TextField` (the
                // `FormControl` root, one level further out) is overridden, and so is a
                // colour put directly on the input -- it just inherits the same wrong
                // value one step later. Measured, not guessed: axe kept reporting
                // rgba(0, 0, 0, 0.87) through both of those attempts.
                "& .MuiInputBase-root": {
                  color: isSearchBarFdpOpen ? "text.primary" : "inherit",
                },
                "& .MuiInputBase-input::placeholder": {
                  color: "inherit",
                  opacity: 0.85,
                },
              }}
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
                          isSearchBarFdpOpen
                            ? { fill: "rgba(0,0,0,0.5)" }
                            : { fill: "rgba(255,255,255,0.75)" }
                        }
                      />
                    </InputAdornment>
                  ),
                },
              }}
            />
          </FeatureDiscoveryPrompt>
        </div>

        <IconButton
          style={styleSheet.rightIconsFlex}
          color="inherit"
          aria-label="History"
          onClick={toggleHistoryPane}
          size="large"
        >
          <HistoryIcon style={styleSheet.floatRight} />
        </IconButton>
        <IconButton
          style={styleSheet.rightIconsFlex}
          color="inherit"
          aria-label="Help"
          onClick={handleHelpToggle}
          size="large"
        >
          <HelpIcon style={styleSheet.floatRight} />
        </IconButton>

        <FeatureDiscoveryPrompt
          onClose={dismissLoginFdp}
          open={loginFdpOpen}
          backgroundColor={pink[500]}
          title="Private Database"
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
            onClick={handleLoginButtonClick}
            color="inherit"
            variant="contained"
            style={styleSheet.rightIconsFlex}
            /*
              ...and the comment above is only three quarters true since MUI 7. v4's
              `default` was grey[300] with *dark* contrast text; MUI 7's `colorInherit`
              resolves the foreground to `inherit`, which inside an AppBar is white. So
              this button has been rendering white-on-#e0e0e0 -- 1.32:1, the worst
              contrast in the application, and the control a first-time visitor needs
              most. `text.primary` is what `getContrastText(grey[300])` answers and what
              v4 drew.
            */
            sx={{ color: "text.primary" }}
          >
            {isLoggedIn ? "Logout" : "Login"}
          </Button>
        </FeatureDiscoveryPrompt>
      </Toolbar>

      <LoginDialog
        dbName={windowTitle}
        setUserEmailPassword={setUserEmailPassword}
        open={loginDialogOpen}
        handleLoginDialogCloseClick={handleLoginDialogCloseClick}
      />
      <Help open={isHelpOpen} handleHelpToggle={handleHelpToggle} />
    </AppBar>
  );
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
} as const;
