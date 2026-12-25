/**
 * What can be pressed before the database has said which tables and columns it has.
 *
 * The page is drawn before that answer arrives, and the answer starts the query builder and
 * the batch window again. So a rule that was added in between disappeared, "Next batch" went
 * back to the first batch, and Download saved a file with nothing in it. On the development
 * machine the answer takes 0.2 seconds and nobody noticed; the first run on GitHub took
 * three times as long, and five tests failed.
 *
 * The answers are held here until the test lets them go, so this does not depend on how fast
 * anything is.
 */
import { expect, test, type Page } from "@playwright/test";

import { POSTGREST_URL } from "../playwright.config";
import { cell, openTable } from "./helpers";

/** Holds every answer from this path of PostgREST, and returns what lets them go. */
async function hold(page: Page, pathname: string): Promise<() => void> {
  let letGo: () => void = () => undefined;
  const released = new Promise<void>((resolve) => {
    letGo = resolve;
  });
  await page.route(
    (url) => url.origin === POSTGREST_URL && url.pathname === pathname,
    async (route) => {
      await released;
      await route.continue();
    }
  );
  return letGo;
}

test("the builder waits for the table's columns, and then keeps what is built", async ({
  page,
}) => {
  const answer = await hold(page, "/");
  await openTable(page, "actor");

  const addRule = page.getByRole("button", { name: "Add rule" });
  await expect(addRule).toBeVisible();
  await expect(addRule).toBeDisabled();
  await expect(page.getByRole("button", { name: "Add group" })).toBeDisabled();

  answer();
  await addRule.click();
  await page.getByRole("combobox", { name: "Column" }).click();
  await page.getByRole("option", { name: "last_name", exact: true }).click();
  await expect(cell(page, "actor_id", 0)).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Column" })).toHaveText(
    "last_name"
  );
});

test("the downloads pane waits for the columns, and Download for the rows", async ({
  page,
}) => {
  const answerSchema = await hold(page, "/");
  const answerRows = await hold(page, "/rental");
  await openTable(page, "rental");

  const download = page.getByRole("button", { name: "Download" });
  const next = page.getByLabel("Next batch");
  const batches = page.getByLabel("Batch download", { exact: true });
  await expect(download).toBeDisabled();
  await batches.check();
  await expect(next).toBeDisabled();
  await expect(page.getByLabel("File name")).toBeDisabled();

  answerSchema();
  // A batch is asked for by its own request, so it does not need the rows on screen.
  await expect(next).toBeEnabled();
  await expect(download).toBeEnabled();
  await batches.uncheck();
  await expect(download).toBeDisabled();

  answerRows();
  await expect(cell(page, "rental_id", 0)).toBeVisible();
  await expect(download).toBeEnabled();
});
