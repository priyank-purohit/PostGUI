/**
 * The database chooser at the top of the left pane.
 *
 * One of the three pre-2026 TypeScript files that carried a warning-level grace period
 * from batch 2 -- see `legacyTypeScriptFiles` in `eslint.config.js`, now deleted. What
 * it tripped was the `any` family: `changeDbIndex: Function`, two `event: any`
 * parameters and an `option: any` in the `map`, which between them made every call
 * through this component untyped at its call site. `LeftPane` has declared
 * `changeDbIndex: (index: number) => void` since batch 3; this now says the same thing.
 *
 * It is also a function component now, and the state went with the class. The list of
 * databases came from `componentDidMount` calling `lib.getDatabases()` -- a synchronous
 * read of `config.json` -- into `state.databases`, so the first render always showed an
 * empty name under "Database" before the second one filled it in.
 */
import List from "@mui/material/List";
import ListItem from "@mui/material/ListItem";
import ListItemButton from "@mui/material/ListItemButton";
import ListItemText from "@mui/material/ListItemText";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import React, { useCallback, useState } from "react";

import * as lib from "../utils/library";

export interface DbPickerProps {
  changeDbIndex: (index: number) => void;
  dbIndex: number;
}

export default function DbPicker(props: DbPickerProps): React.ReactElement {
  const { changeDbIndex, dbIndex } = props;

  const [anchorEl, setAnchorEl] = useState<Nullable<HTMLElement>>(null);

  /**
   * `database.title || "Untitled database"` in the original. `configModel.ts` has
   * `title: z.string()` -- required, validated at load -- so the fallback could only
   * ever fire for the empty string, and a database configured with an empty title is a
   * `config.json` that should be fixed rather than papered over. `Navigation` keeps its
   * own fallback because `lib.getDbConfig` returns `undefined` for an index that is not
   * configured at all, which is a different question.
   */
  const databases = lib.getDatabases().map((database) => database.title);

  const handleClickListItem = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      setAnchorEl(event.currentTarget);
    },
    []
  );

  const handleRequestClose = useCallback(() => {
    setAnchorEl(null);
  }, []);

  const handleMenuItemClick = useCallback(
    (index: number) => {
      setAnchorEl(null);
      changeDbIndex(index);
    },
    [changeDbIndex]
  );

  return (
    <>
      <List>
        {/*
          Wrapped in a `ListItem`, not spelled `component="li"`.
          MUI's `ListItemButton` renders a `<div role="button">` and `List` renders a
          `<ul>`, so this used to be `<ul><div role=button>` -- axe's `list` rule, serious,
          the same content-model mistake batch 10 fixed in `EditCard` (`<ul><span><li>`).
          Making the button itself the `<li>` trades one violation for two: an
          `<li role="button">` is no longer a list item, so `list` still fails *and*
          `aria-allowed-role` starts failing. The wrapper is the fix -- a real `<li>`
          containing a real button -- and `disablePadding` keeps the geometry identical.

          No `aria-label`. The button's text is its name: "Database", then the title of the
          selected one. `aria-label="Database"` replaced both, so the selection was visible
          and never announced -- axe's `label-content-name-mismatch`, found in batch 14.
        */}
        <ListItem disablePadding>
          <ListItemButton
            aria-haspopup="true"
            aria-controls="lock-menu"
            onClick={handleClickListItem}
          >
            <ListItemText primary="Database" secondary={databases[dbIndex]} />
          </ListItemButton>
        </ListItem>
      </List>
      <Menu
        id="lock-menu"
        anchorEl={anchorEl}
        open={anchorEl !== null}
        onClose={handleRequestClose}
      >
        {databases.map((option, index) => (
          <MenuItem
            key={option}
            selected={index === dbIndex}
            onClick={() => {
              handleMenuItemClick(index);
            }}
          >
            {option}
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}
