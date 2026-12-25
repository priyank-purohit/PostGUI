/**
 * Batch downloads against a real PostgREST.
 *
 * `src/components/Downloads.test.tsx` has the rules, with the server's answers written out
 * by hand. What only the server can confirm is here: that it counts the rows when it is
 * asked to, that it says how many there are when a range starts after the last one, and
 * that the browser lets the page read that header.
 *
 * `rental` has 51,805 rows. The numbers with a `~` are the planner's, so nothing here
 * depends on them.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";

import { openTable } from "./helpers";

const RENTALS = "51,805";

/** The line that says which rows the batch covers. */
function batchWindow(page: Page): Locator {
  return page.getByText(/^[\d,]+ to [\d,]+ of .* rows$/);
}

async function openBatches(
  page: Page,
  table: string,
  search = ""
): Promise<void> {
  await openTable(page, table, search);
  // The grid grows when its rows arrive and pushes this card down, so a click that is
  // already on its way misses. Download waits for the same rows.
  await expect(page.getByRole("button", { name: "Download" })).toBeEnabled();
  // `exact`, because the tooltip on the row limit mentions this option as well.
  await page.getByLabel("Batch download", { exact: true }).check();
  await page.getByRole("button", { name: "25K" }).click();
}

/** Presses Download and returns the `Range` it asked for and the status it got. */
async function download(page: Page): Promise<string> {
  const answered = page.waitForResponse(
    (response) => response.request().headers()["range"] !== undefined
  );
  await page.getByRole("button", { name: "Download" }).click();
  const response = await answered;
  // Enabled again means that the file has been handed to the browser.
  await expect(page.getByRole("button", { name: "Download" })).toBeEnabled();
  return `${String(response.request().headers()["range"])} ${String(response.status())}`;
}

test("a batch past the end leads back to the last one, which is complete", async ({
  page,
}) => {
  await openBatches(page, "rental");
  await expect(batchWindow(page)).toHaveText(/^0 to 25,000 of ~[\d,]+ rows$/);

  for (let step = 0; step < 3; step += 1) {
    await page.getByLabel("Next batch").click();
  }
  await expect(batchWindow(page)).toHaveText(/^75,000 to 100,000 of ~/);
  expect(await download(page)).toBe("75000-99999 416");
  await expect(
    page.getByText(`rental has ${RENTALS} matching rows`)
  ).toBeVisible();
  await expect(batchWindow(page)).toHaveText(
    `50,000 to ${RENTALS} of ${RENTALS} rows`
  );

  expect(await download(page)).toBe("50000-74999 206");
  await expect(page.getByLabel("File name")).toHaveValue(
    "rental-limit-2500000-range-50000-51805-header.csv"
  );
});

test("a download leaves the focus on the button that started it", async ({
  page,
}) => {
  await openBatches(page, "rental");
  const button = page.getByRole("button", { name: "Download" });
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(button).toBeDisabled();
  await expect(button).toBeEnabled();
  await expect(batchWindow(page)).toHaveText(`0 to 25,000 of ${RENTALS} rows`);
  await expect(button).toBeFocused();
});

test("another table starts at its own first batch", async ({ page }) => {
  await openBatches(page, "rental");
  await page.getByLabel("Next batch").click();
  await expect(batchWindow(page)).toHaveText(/^25,000 to 50,000 of ~/);

  await page.locator("#schema-table-film").click();
  await expect(batchWindow(page)).toHaveText(/^0 to 25,000 of ~/);
  expect(await download(page)).toMatch(/^0-24999 20[06]$/);
  await expect(batchWindow(page)).toHaveText("0 to 1,000 of 1,000 rows");
});

test("a query without matches has one empty batch", async ({ page }) => {
  const query = encodeURIComponent(
    JSON.stringify({
      combinator: "and",
      rules: [{ field: "last_name", operator: "=", value: "NOBODY" }],
    })
  );
  await openBatches(
    page,
    "actor",
    `/?query=${query}&rowLimit=10&exactCount=true`
  );
  await expect(batchWindow(page)).toHaveText("0 to 0 of 0 rows");
  await page.getByLabel("Next batch").click();
  await expect(batchWindow(page)).toHaveText("0 to 0 of 0 rows");
  expect(await download(page)).toBe("0-24999 200");
  await expect(page.locator("#message-id")).toHaveCount(0);
});
