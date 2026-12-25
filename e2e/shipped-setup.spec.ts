/**
 * An installation made by following the README: does it work, and is it safe?
 *
 * `shippedSetup.ts` builds one from README.md and `scripts/` as they are in this checkout, and
 * says why the backend the other specs use cannot answer that.
 */
import { expect, test, type Page } from "@playwright/test";

import { loginResponseSchema } from "../src/api/schemas";
import { enableEditing, login, openTable, snackbarsDuring } from "./helpers";
import {
  EDITOR,
  configure,
  publicReadingSql,
  startShippedSetup,
  stopShippedSetup,
  type ShippedSetup,
} from "./shippedSetup";

/** The other account in `scripts/Authentication.sql` that this uses, spelled as it is there. */
const READER = { email: "read@domain.com", password: "CHANGEME1" };

let setup: ShippedSetup | undefined;

function running(): ShippedSetup {
  if (setup === undefined) throw new Error("The setup did not start.");
  return setup;
}

test.beforeAll(async () => {
  test.setTimeout(150_000);
  setup = await startShippedSetup();
});

test.afterAll(stopShippedSetup);

async function openActor(page: Page): Promise<void> {
  await configure(page, [{ title: "My database", url: running().url }]);
  await openTable(page, "actor");
}

/** The status PostgREST answers with, asked directly: PostGUI offers a visitor no way to write. */
async function statusOf(
  path: string,
  method = "GET",
  headers: Record<string, string> = {}
): Promise<number> {
  return (await fetch(`${running().url}${path}`, { method, headers })).status;
}

const filmsLeft = (): string => running().sql("SELECT count(*) FROM film");

test("a visitor who has not logged in can read nothing and change nothing", async () => {
  expect(await statusOf("/actor")).toBe(401);
  expect(await statusOf("/change_log")).toBe(401);
  expect(await statusOf("/film?film_id=eq.1", "DELETE")).toBe(401);
  expect(filmsLeft()).toBe("1");
  // PostgREST does not serve this one, and there is still no reason to let a visitor read it.
  expect(
    running().sql("SELECT has_table_privilege('anon', 'pg_authid', 'SELECT')")
  ).toBe("f");
});

test("the edit account logs in, deletes a row, and the change is logged", async ({
  page,
}) => {
  await openActor(page);
  await login(page, EDITOR);
  await enableEditing(page);

  await page
    .locator(".MuiDataGrid-row", { hasText: "NICK" })
    .getByRole("checkbox")
    .click();
  const messages = await snackbarsDuring(page, async () => {
    await page.getByRole("button", { name: "Submit", exact: true }).click();
    await page.getByRole("button", { name: "Are you sure?" }).click();
    await expect(page.getByRole("gridcell", { name: "NICK" })).toHaveCount(0);
  });

  expect(messages).not.toContain("Error committing CHANGE LOG!");
  expect(running().sql("SELECT first_name FROM actor ORDER BY actor_id")).toBe(
    "PENELOPE\nED"
  );
  expect(running().sql("SELECT table_changed, user_name FROM change_log")).toBe(
    `actor|${EDITOR.email}`
  );
});

test("the read account logs in, reads, and can change nothing", async ({
  page,
}) => {
  await openActor(page);
  const answer = page.waitForResponse("**/rpc/login");
  await login(page, READER);
  await expect(page.getByRole("gridcell", { name: "PENELOPE" })).toBeVisible();

  const { token } = loginResponseSchema.parse(await (await answer).json());
  const session = { Authorization: `Bearer ${token}` };
  expect(await statusOf("/film?film_id=eq.1", "DELETE", session)).toBe(403);
  expect(filmsLeft()).toBe("1");
});

// Last, because it changes what a visitor may do.
test("the README's statements for public reading open the tables and nothing else", async ({
  page,
}) => {
  running().sql(publicReadingSql());

  await openActor(page);
  await expect(page.getByRole("gridcell", { name: "PENELOPE" })).toBeVisible();

  expect(await statusOf("/change_log")).toBe(401);
  expect(await statusOf("/film?film_id=eq.1", "DELETE")).toBe(401);
  expect(filmsLeft()).toBe("1");
});
