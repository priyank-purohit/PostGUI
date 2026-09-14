import React, { Component, forwardRef } from "react";
import {
  Dialog,
  AppBar,
  Toolbar,
  IconButton,
  Typography,
  Slide,
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import mrClippy from "../resources/mr_clippy.jpeg";

import { amber } from "@mui/material/colors";

/**
 * The dialog's entrance transition.
 *
 * This used to be `transition(props) { return <Slide .../> }`, a plain method on the
 * class handed to `Dialog` as its transition component. `Modal` types its `children` as
 * `elementAcceptingRef` and renders the transition as that child, so a component that
 * cannot take a ref failed the check on every render:
 *
 *   Warning: Invalid prop `children` supplied to `ForwardRef(Modal)`. Expected an
 *   element that can hold a ref. Did you accidentally use a plain function component
 *   for an element instead?  ... at Help
 *
 * followed by React's own `Function components cannot be given refs`. Both were live in
 * the console from batch 2 onwards. Hoisting it out of the class and wrapping it in
 * `forwardRef` is the fix MUI's own examples use, and it is also why the component must
 * be defined at module scope: a new function identity on every render would remount the
 * transition and lose the animation.
 */
const Transition = forwardRef(function Transition(props, ref) {
  return <Slide direction="up" ref={ref} {...props} />;
});

export default class Help extends Component {
  render() {
    return (
      <Dialog
        fullScreen
        open={this.props.open}
        onClose={this.props.handleHelpToggle}
        slots={{ transition: Transition }}
      >
        <AppBar style={styleSheet.appBar}>
          <Toolbar>
            <IconButton
              color="default"
              onClick={this.props.handleHelpToggle}
              aria-label="Close"
              size="large">
              <CloseIcon />
            </IconButton>
            {/*
              `variant="title"` and `color="default"` are both Material-UI *v0/v1*
              spellings that outlived their APIs. v4 already rejected them -- the console
              carried "Invalid prop `variant` of value `title`" and "Invalid prop `color`
              of value `default`" on every Help open -- and fell back to `body1` in
              black, which is what the header has actually rendered as for years. `h6` is
              the v1+ successor of `title` and is what an AppBar title is meant to use,
              so this is a deliberate visual change: the word "Help" gets the 20px
              medium-weight treatment it was always asking for. Colour comes from the
              AppBar's own `color: black` below, so `inherit` reproduces the old result
              exactly.
            */}
            <Typography variant="h6" color="inherit" style={styleSheet.flex}>
              Help
            </Typography>
          </Toolbar>
        </AppBar>
        <img
          src={mrClippy}
          alt="Help section not available yet"
          width={400}
          style={styleSheet.centered}
        />
      </Dialog>
    );
  }
}

const styleSheet = {
  appBar: {
    position: "relative",
    color: "black",
    background: amber[600],
  },
  flex: {
    flex: 1,
  },
  centered: {
    marginLeft: "auto",
    marginRight: "auto",
    marginTop: 20,
  },
};
