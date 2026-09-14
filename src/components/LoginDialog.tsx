import React, { Component } from 'react';

import { Divider } from '@mui/material';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import TextField from '@mui/material/TextField';


interface ILoginDialogProps {
  dbName: string;
  open: boolean;

  setUserEmailPassword: Function;
  handleLoginDialogCloseClick: React.ReactEventHandler<{}>;
}
interface ILoginDialogState {
  email: Nullable<string>;
  password: Nullable<string>;
  [x: number]: any;
}

export default class LoginDialog extends Component<
  ILoginDialogProps,
  ILoginDialogState
> {
  constructor(props: ILoginDialogProps) {
    super(props);
    this.state = {
      email: null,
      password: null
    };

    this.onChangeHandler = this.onChangeHandler.bind(this);
    this.handleLoginClick = this.handleLoginClick.bind(this);
  }

  handleLoginClick(e: any) {
    if (this.state.email && this.state.password) {
      this.props.setUserEmailPassword(this.state.email, this.state.password);
      this.props.handleLoginDialogCloseClick(e);
    }
  }

  onChangeHandler(e: any) {
    this.setState({
      [e.target.id]: e.target.value
    });
  }

  render() {
    return (
      <Dialog
        open={this.props.open || false}
        onClose={this.props.handleLoginDialogCloseClick}
        aria-labelledby="form-dialog-title"
      >
        <DialogTitle id="form-dialog-title">
          PostGUI Login{this.props.dbName ? " - " + this.props.dbName : ""}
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
            onChange={this.onChangeHandler}
            fullWidth />
          <TextField
            variant="standard"
            required
            margin="dense"
            id="password"
            label="Password"
            type="password"
            onChange={this.onChangeHandler}
            fullWidth />
        </DialogContent>
        <Divider />
        <DialogActions>
          {/* Was `color="default"`; see the note in Navigation.js. On a text Button
              `inherit` keeps the near-black label v4 produced, where the codemod's
              bare Button would have rendered it in the primary indigo. */}
          <Button
            onClick={this.props.handleLoginDialogCloseClick}
            color="inherit"
          >
            Cancel
          </Button>
          <Button onClick={this.handleLoginClick} color="secondary">
            Login
          </Button>
        </DialogActions>
      </Dialog>
    );
  }
}
