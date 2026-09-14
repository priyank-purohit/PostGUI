/**
 * The credentials dialog.
 *
 * One of the three pre-2026 TypeScript files that carried a warning-level grace period
 * from batch 2. What it tripped, in order of how much it mattered:
 *
 * - `setUserEmailPassword: Function`, so every call through it was untyped. `Screen`
 *   declares `(email: string, password: string) => void`; this now says so too.
 * - `[x: number]: any` on the state interface, which existed for one reason: the change
 *   handler was `setState({ [e.target.id]: e.target.value })`, keyed on a DOM id. An
 *   index signature that accepts anything is what you write when the shape is decided
 *   at runtime by a string out of the DOM. Two `useState` calls and two handlers say the
 *   same thing and can be checked.
 * - `React.ReactEventHandler<{}>` for the close handler, and `e: any` twice.
 *
 * The `autoFocus` on the email field started working in MUI v5: v4's `TrapFocus` took
 * focus to the dialog paper after mount and defeated it. That is upstream behaviour and
 * was deliberately not worked around -- see the MUI section of CLAUDE.md.
 */
import { Divider } from "@mui/material";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogContentText from "@mui/material/DialogContentText";
import DialogTitle from "@mui/material/DialogTitle";
import TextField from "@mui/material/TextField";
import React, { useCallback, useState } from "react";

export interface LoginDialogProps {
  dbName: string;
  open: boolean;
  setUserEmailPassword: (email: string, password: string) => void;
  handleLoginDialogCloseClick: () => void;
}

export default function LoginDialog(
  props: LoginDialogProps,
): React.ReactElement {
  const { dbName, handleLoginDialogCloseClick, open, setUserEmailPassword } =
    props;

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const handleLoginClick = useCallback(() => {
    // Both non-empty, which is what `this.state.email && this.state.password` tested
    // when both started as `null`. A blank field is not a credential.
    if (email !== "" && password !== "") {
      setUserEmailPassword(email, password);
      handleLoginDialogCloseClick();
    }
  }, [email, handleLoginDialogCloseClick, password, setUserEmailPassword]);

  const handleEmailChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      setEmail(event.target.value);
    },
    [],
  );

  const handlePasswordChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      setPassword(event.target.value);
    },
    [],
  );

  return (
    <Dialog
      open={open}
      onClose={handleLoginDialogCloseClick}
      aria-labelledby="form-dialog-title"
    >
      <DialogTitle id="form-dialog-title">
        PostGUI Login{dbName ? ` - ${dbName}` : ""}
      </DialogTitle>
      <DialogContent>
        <DialogContentText>
          Provide your credentials for this database, it may allow you more
          privileges.
        </DialogContentText>
        <TextField
          variant="standard"
          autoFocus
          required
          margin="dense"
          id="email"
          label="Email Address"
          type="email"
          onChange={handleEmailChange}
          fullWidth
        />
        <TextField
          variant="standard"
          required
          margin="dense"
          id="password"
          label="Password"
          type="password"
          onChange={handlePasswordChange}
          fullWidth
        />
      </DialogContent>
      <Divider />
      <DialogActions>
        {/* Was `color="default"`; see the note in Navigation.tsx. On a text Button
            `inherit` keeps the near-black label v4 produced, where the codemod's
            bare Button would have rendered it in the primary indigo. */}
        <Button onClick={handleLoginDialogCloseClick} color="inherit">
          Cancel
        </Button>
        <Button onClick={handleLoginClick} color="secondary">
          Login
        </Button>
      </DialogActions>
    </Dialog>
  );
}
