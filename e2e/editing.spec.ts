/**
 * Editing in a database of this file's own, where rows may be changed for good.
 *
 * `edit.spec.ts` is the journey, on the sample database everybody shares. What is here needs
 * columns that database has not got, or a second database beside it.
 */
import { expect, test, type Page } from "@playwright/test";

import { POSTGREST_URL } from "../playwright.config";
import { ADMIN, cell, enableEditing, login, openTable } from "./helpers";
import {
  EDITOR,
  configure,
  publicReadingSql,
  startShippedSetup,
  stopShippedSetup,
  type ShippedSetup,
} from "./shippedSetup";

/** A column of each kind that cannot be sent as the text somebody typed. */
const SAMPLE = `
  CREATE TABLE sample (sample_id serial PRIMARY KEY, active boolean, amount numeric,
                       tags text[], doc jsonb);
  INSERT INTO sample (active, amount, tags, doc)
    VALUES (true, 12.5, '{a,"b,c"}', '{"colour": "red"}');
`;

let setup: ShippedSetup | undefined;

function running(): ShippedSetup {
  if (setup === undefined) throw new Error("The setup did not start.");
  return setup;
}

test.beforeAll(async () => {
  test.setTimeout(150_000);
  setup = await startShippedSetup(SAMPLE);
  // So that a page opened at a table is still at it after the login.
  setup.sql(publicReadingSql());
});

test.afterAll(stopShippedSetup);

/** Types over a cell and commits it, with the keys a person would use. */
async function typeInto(
  page: Page,
  field: string,
  text: string
): Promise<void> {
  await cell(page, field, 0).dblclick();
  await page.locator(".MuiDataGrid-cell--editing input").fill(text);
  await page.keyboard.press("Enter");
}

/** By clicking. Loading the page again would lose a staged change all by itself. */
async function openFromTree(page: Page, table: string): Promise<void> {
  const title = page.locator(".MuiCardHeader-title");
  await expect(title).not.toHaveText("");
  if ((await title.textContent()) !== table) {
    await page.locator(`#schema-table-${table}`).click();
  }
  await expect(title).toHaveText(table);
}

test("each kind of value is saved as what was typed", async ({ page }) => {
  await configure(page, [{ title: "My database", url: running().url }]);
  await openTable(page, "sample");
  await login(page, EDITOR);
  await enableEditing(page);

  // A slip of the finger changes nothing, and says so.
  await typeInto(page, "amount", "1O");
  await expect(
    page.getByText('Not changed. "1O" is not a number.')
  ).toBeVisible();
  await expect(cell(page, "amount", 0)).toHaveText("12.5");

  await typeInto(page, "active", "false");
  await typeInto(page, "amount", "13.75");
  await typeInto(page, "tags", '["x", "y,z"]');
  await typeInto(page, "doc", '{"colour": "blue", "sizes": [1, 2]}');
  await expect(page.getByText(/column changed$/)).toHaveCount(4);

  await page.getByRole("button", { name: "Submit", exact: true }).click();
  await page.getByRole("button", { name: "Are you sure?" }).click();
  await expect(page.getByText(/column changed$/)).toHaveCount(0);

  expect(
    running().sql(
      "SELECT active, amount, tags[2], jsonb_typeof(doc), doc->'sizes'->1 FROM sample"
    )
  ).toBe("f|13.75|y,z|object|2");
});

test("a new row is saved as what was typed", async ({ page }) => {
  await configure(page, [{ title: "My database", url: running().url }]);
  await openTable(page, "sample");
  await login(page, EDITOR);
  await enableEditing(page);
  await page.getByRole("button", { name: "New Row" }).click();

  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(/^sample_id/).fill("9O");
  await dialog.getByLabel("active").fill("no");
  await dialog.getByLabel("tags").fill('["x"]');
  await dialog.getByLabel("doc").fill('{"colour": "green"}');
  await dialog.getByRole("button", { name: "Submit" }).click();
  await expect(dialog.getByText(/"9O" is not a number\./)).toBeVisible();

  await dialog.getByLabel(/^sample_id/).fill("90");
  await dialog.getByRole("button", { name: "Submit" }).click();
  await dialog.getByRole("button", { name: "Are you sure?" }).click();
  await expect(dialog).toBeHidden();

  expect(
    running().sql(
      "SELECT active, tags[1], doc->>'colour' FROM sample WHERE sample_id = 90"
    )
  ).toBe("f|x|green");
});

test("changes staged in one database are not offered in another", async ({
  page,
}) => {
  // Both have a table called `actor` with a row 1. Nothing is submitted to either.
  await configure(page, [
    { title: "My database", url: running().url },
    { title: "Sample", url: POSTGREST_URL },
  ]);
  await openTable(page, "actor");
  await login(page, EDITOR);
  await enableEditing(page);
  await typeInto(page, "first_name", "STAGED");
  await expect(page.getByText("first_name column changed")).toBeVisible();

  await page.getByText("Database", { exact: true }).click();
  await page.getByRole("menuitem", { name: "Sample" }).click();
  await expect(page).toHaveURL(/\/db\/1\/table\//);
  await openFromTree(page, "actor");
  await login(page, ADMIN);
  await enableEditing(page);
  await expect(page.getByText("No unsubmitted changes found...")).toBeVisible();
  await expect(page.getByText("first_name column changed")).toHaveCount(0);

  // It waits in the one it was made in.
  await page.getByText("Database", { exact: true }).click();
  await page.getByRole("menuitem", { name: "My database" }).click();
  await expect(page).toHaveURL(/\/db\/0\/table\//);
  await openFromTree(page, "actor");
  // A session belongs to a database, and leaving the database ends it.
  await login(page, EDITOR);
  await enableEditing(page);
  await expect(page.getByText("first_name column changed")).toBeVisible();
});
