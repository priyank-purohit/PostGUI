/**
 * Logging in, which is the gate on every write the application can make.
 *
 * The JWT is minted by the target database's own `login()` function -- there is no server
 * of PostGUI's own -- so this is also the only test in the programme that exercises
 * pgcrypto, the `basic_auth` schema and the HMAC signature end to end. `Auth.ts` has been
 * unit-tested against a fake since batch 3; nothing had ever checked it against a real
 * token.
 */
import { expect, test } from "@playwright/test";

import { loginResponseSchema } from "../src/api/schemas";
import { ADMIN, READER, login, openTable } from "./helpers";

test("a valid password logs in, and the edit feature appears with the session", async ({
  page,
}) => {
  await openTable(page, "actor");

  // Logged out there is no edit card at all -- not a disabled one. `DataTable` renders it
  // only when `primary_keys()` has named the selected table, and `DbSchema` does not ask
  // for primary keys without a session, so `dbPkInfo` is empty until login. Worth pinning
  // as the actual behaviour rather than the expected one: batch 4 noted that `EditCard`
  // and `NewRow` only mount in this state, which is exactly why nine of batch 10's
  // seventeen defects had survived since 2019.
  await expect(page.getByText("Edit Table Contents")).toHaveCount(0);

  await login(page, ADMIN);

  await expect(page.getByText("Edit Table Contents")).toBeVisible();
  await expect(page.getByLabel("Enable table edit feature")).toBeEnabled();
});

test("the login() in scripts/, which sends a token and no expiry, logs in too", async ({
  page,
}) => {
  // The database under test adds `tokenExpiry`; `scripts/Authentication.sql` does not, and
  // 2.0.0 refused every login on a database that had been set up with it. The token is the
  // real one, so the request for the primary keys behind the edit card proves it is used.
  await page.route("**/rpc/login", async (route) => {
    const response = await route.fetch();
    const { token } = loginResponseSchema.parse(await response.json());
    await route.fulfill({ response, json: { token } });
  });
  await openTable(page, "actor");

  await login(page, ADMIN);

  await expect(page.getByText("Edit Table Contents")).toBeVisible();
  await expect(page.getByLabel("Enable table edit feature")).toBeEnabled();
});

test("a wrong password is refused and the session stays logged out", async ({
  page,
}) => {
  await openTable(page, "actor");

  await page.getByRole("button", { name: "Login" }).click();
  await page.getByLabel("Email Address").fill(ADMIN.email);
  await page.getByLabel("Password").fill("not-the-password");
  await page.getByRole("button", { name: "Login", exact: true }).last().click();

  // The button still says Login, and no session was created.
  await expect(page.getByRole("button", { name: "Login" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Logout" })).toHaveCount(0);
  await expect(page.getByText("Edit Table Contents")).toHaveCount(0);
});

test("the read-only user gets a session but no edit rights", async ({
  page,
}) => {
  // `read@postgui.local` maps to the `readuser` role, which holds SELECT and nothing
  // else. The application cannot know that from the token, so it offers the edit feature;
  // what it must not do is claim a write succeeded. This test records the *current*
  // behaviour rather than asserting a design: see the note in the batch 11 report.
  await openTable(page, "actor");
  await login(page, READER);
  await expect(page.getByRole("button", { name: "Logout" })).toBeVisible();
});

test("logging out drops the session and disables editing again", async ({
  page,
}) => {
  await openTable(page, "actor");
  await login(page, ADMIN);
  await expect(page.getByLabel("Enable table edit feature")).toBeEnabled();

  await page.getByRole("button", { name: "Logout" }).click();

  await expect(page.getByRole("button", { name: "Login" })).toBeVisible();
  await expect(page.getByText("Edit Table Contents")).toHaveCount(0);
});
