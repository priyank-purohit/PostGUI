/**
 * The Submit FAB: an arrow, a spinner, a tick or a cross.
 *
 * The last of the three pre-2026 TypeScript files on the warning-level grace list. It
 * tripped two `any`s, and the second is the interesting one: `const styleSheet: any`
 * turned every read of it into an unsafe member access, so the four style objects below
 * -- which are handed straight to `style` props -- were unchecked. Dropping the
 * annotation is the whole fix; `as const` narrows the literals instead, which is what
 * every other `styleSheet` in this tree does.
 *
 * The other was `getRules: React.EventHandler<any>`. It takes no event: `RightPane`
 * passes `handleSubmit`, which reads the builder's query out of component state.
 */
import ArrowForwardIcon from "@mui/icons-material/ArrowForward";
import CheckIcon from "@mui/icons-material/Check";
import CloseIcon from "@mui/icons-material/Close";
import CircularProgress from "@mui/material/CircularProgress";
import { green, red } from "@mui/material/colors";
import Fab from "@mui/material/Fab";
import React from "react";

export interface SubmitButtonProps {
  loading: boolean;
  success: boolean;
  error: boolean;
  /** Runs the query. Named for the jQuery-QueryBuilder call it used to make. */
  getRules: () => void;
}

export function SubmitButton(props: SubmitButtonProps): React.ReactElement {
  const { error, getRules, loading, success } = props;

  const buttonStyle: React.CSSProperties | undefined = !success
    ? undefined
    : error
      ? styleSheet.errorButton
      : styleSheet.successButton;

  /**
   * The only accessible name this button has ever had is the one below.
   *
   * It is an icon-only FAB, and axe rated its namelessness `critical`: the control that
   * runs the query announced as "button". The label follows the state the icon already
   * shows, so a screen reader gets the same four-way distinction a sighted user does --
   * and `aria-live` on the wrapper is deliberately *not* used, because `RightPane` already
   * announces the outcome through its snackbar and two announcements of one event is
   * worse than one.
   */
  const label = loading
    ? "Running query"
    : success
      ? error
        ? "Query failed. Run query again"
        : "Query succeeded. Run query again"
      : "Run query";

  return (
    <div style={styleSheet.wrapper}>
      <Fab
        color="secondary"
        style={buttonStyle}
        onClick={getRules}
        aria-label={label}
      >
        {success ? error ? <CloseIcon /> : <CheckIcon /> : <ArrowForwardIcon />}
      </Fab>
      {loading && (
        <CircularProgress
          size={68}
          style={styleSheet.progress}
          aria-hidden="true"
        />
      )}
    </div>
  );
}

const styleSheet = {
  wrapper: {
    marginRight: "5%",
    position: "relative",
  },
  successButton: {
    backgroundColor: green[500],
    "&:hover": {
      backgroundColor: green[700],
    },
  },
  errorButton: {
    backgroundColor: red[500],
    "&:hover": {
      backgroundColor: red[700],
    },
  },
  progress: {
    color: green[500],
    position: "absolute",
    top: -6,
    left: -6,
    zIndex: 5,
  },
} as const;
