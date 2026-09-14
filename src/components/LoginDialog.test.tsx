import { render, screen } from "@testing-library/react";
import React from "react";

import LoginDialog from "./LoginDialog";

const noop = () => undefined;

it("renders nothing while closed", () => {
  render(
    <LoginDialog
      dbName="DVD Rentals"
      open={false}
      setUserEmailPassword={noop}
      handleLoginDialogCloseClick={noop}
    />
  );

  expect(screen.queryByText(/PostGUI Login/)).toBeNull();
});

it("renders the credential fields when open", () => {
  render(
    <LoginDialog
      dbName="DVD Rentals"
      open={true}
      setUserEmailPassword={noop}
      handleLoginDialogCloseClick={noop}
    />
  );

  // MUI renders the dialog in a portal, so this also proves the portal mounted.
  // The label queries use regexes because MUI appends a "*" to required labels.
  expect(screen.getByText(/PostGUI Login - DVD Rentals/)).toBeDefined();
  expect(screen.getByLabelText(/Email Address/)).toBeDefined();
  expect(screen.getByLabelText(/Password/)).toBeDefined();
  expect(screen.getByText("Login")).toBeDefined();
});
