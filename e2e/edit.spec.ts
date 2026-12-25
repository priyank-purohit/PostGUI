/**
 * Writing: insert a row, edit a cell, delete the row -- and the audit trail behind all
 * three.
 *
 * This is the journey the programme has been least able to see. Row editing needs a JWT
 * *and* a table with a primary key, so `EditCard` and `NewRow` only mount in a state no
 * unit test was ever in; batch 10 found nine defects in those two files alone, every one
 * of them reachable only from here.
 *
 * It is also where batch 11's backend change is proved. Until this batch the local stack
 * had no `change_log` table, so `DataTable.postReqToChangeLog` 404'd and every *successful*
 * write was followed by the snackbar "Error committing CHANGE LOG!". The assertion below
 * is the negative one -- that message must not appear -- plus the positive one that the
 * audit row actually landed in PostgreSQL.
 */
import { expect, test } from "@playwright/test";

import {
  api,
  apiRows,
  cell,
  enableEditing,
  grid,
  login,
  openTable,
  snackbarsDuring,
} from "./helpers";

/**
 * pagila's `actor_id` sequence is at 200-odd and the highest id in the data is 200, so
 * this range is free and is nobody else's row. Each test cleans up after itself.
 */
const TEST_ACTOR_ID = 9011;

async function deleteTestActor(): Promise<void> {
  await api(`/actor?actor_id=eq.${String(TEST_ACTOR_ID)}`, {
    method: "DELETE",
  });
}

async function changeLogCount(): Promise<number> {
  return (await apiRows("/change_log?select=p_id")).length;
}

test.beforeEach(deleteTestActor);
test.afterEach(deleteTestActor);

test("a new row is inserted, appears in the grid, and is written to the change log", async ({
  page,
}) => {
  const auditBefore = await changeLogCount();

  await openTable(page, "actor");
  await login(page);
  await enableEditing(page);

  await page.getByRole("button", { name: "New Row" }).click();

  // The primary key's label carries MUI's required marker, so it reads "actor_id *".
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(/^actor_id/).fill(String(TEST_ACTOR_ID));
  await dialog.getByLabel(/^first_name/).fill("PLAYWRIGHT");
  await dialog.getByLabel(/^last_name/).fill("BATCHELEVEN");

  const messages = await snackbarsDuring(page, async () => {
    // `useConfirm`: every destructive or irreversible button in this application arms on
    // the first press and commits on the second.
    await dialog.getByRole("button", { name: "Submit" }).click();
    await dialog.getByRole("button", { name: "Are you sure?" }).click();
    // `RightPane.insertNewRow` puts the new row in a new array, which is what makes
    // `DataTable` derive its rows again. Spliced into the old one, as it was until batch 7,
    // the row would never appear.
    await expect(
      page.getByRole("gridcell", { name: "PLAYWRIGHT" })
    ).toBeVisible();
  });

  // **The point of the whole spec.** Batches 4a-10 all saw this message after a write that
  // had in fact succeeded.
  expect(messages).not.toContain("Error committing CHANGE LOG!");

  // In the database, not just on screen.
  const inserted = await apiRows(`/actor?actor_id=eq.${String(TEST_ACTOR_ID)}`);
  expect(inserted).toHaveLength(1);
  expect(inserted[0]?.["first_name"]).toBe("PLAYWRIGHT");

  // And the audit row landed, which is the thing that used to 404.
  expect(await changeLogCount()).toBe(auditBefore + 1);
  const audit = await apiRows(
    "/change_log?order=p_id.desc&limit=1&select=table_changed,user_name,column_changed"
  );
  expect(audit[0]?.["table_changed"]).toBe("actor");
  expect(audit[0]?.["user_name"]).toBe("admin@postgui.local");
});

test("a cell edit reaches PostgreSQL, and is audited with its old and new value", async ({
  page,
}) => {
  await api("/actor", {
    method: "POST",
    body: JSON.stringify({
      actor_id: TEST_ACTOR_ID,
      first_name: "BEFORE",
      last_name: "BATCHELEVEN",
    }),
  });
  const auditBefore = await changeLogCount();

  // Straight to the one row, by address. The filter is the same shape a shared link
  // carries, so this also exercises `?query=` on the way in.
  const query = encodeURIComponent(
    JSON.stringify({
      combinator: "and",
      rules: [
        { field: "actor_id", operator: "=", value: String(TEST_ACTOR_ID) },
      ],
    })
  );
  await openTable(page, "actor", `/?query=${query}`);
  await login(page);
  await enableEditing(page);

  await expect(grid(page)).toBeVisible();
  await expect(page.getByRole("gridcell", { name: "BEFORE" })).toBeVisible();

  // Double-click is how `@mui/x-data-grid` enters cell edit mode.
  const firstName = cell(page, "first_name", 0);
  await firstName.dblclick();
  await page.locator(".MuiDataGrid-cell--editing input").fill("AFTER");
  await page.keyboard.press("Enter");

  // The change is *staged*, not written: the edit card below lists it, with the old value,
  // the new value and the primary key of the row it belongs to, until Submit.
  await expect(page.getByText("first_name column changed")).toBeVisible();
  await expect(
    page.getByText(
      `From 'BEFORE' to 'AFTER' where actor_id = ${String(TEST_ACTOR_ID)}`
    )
  ).toBeVisible();

  const messages = await snackbarsDuring(page, async () => {
    await page.getByRole("button", { name: "Submit", exact: true }).click();
    // `useConfirm`: the first press arms, the second commits.
    await page.getByRole("button", { name: "Are you sure?" }).click();
    await expect(page.getByText("first_name column changed")).toHaveCount(0);
  });

  expect(messages).not.toContain("Error committing CHANGE LOG!");

  const after = await apiRows(`/actor?actor_id=eq.${String(TEST_ACTOR_ID)}`);
  expect(after[0]?.["first_name"]).toBe("AFTER");

  expect(await changeLogCount()).toBe(auditBefore + 1);
  const audit = await apiRows(
    "/change_log?order=p_id.desc&limit=1&select=column_changed,old_value,new_value"
  );
  expect(audit[0]?.["column_changed"]).toBe("first_name");
  expect(audit[0]?.["old_value"]).toBe("BEFORE");
  expect(audit[0]?.["new_value"]).toBe("AFTER");
});

test("an edit of a row that has gone says so, and is not written to the change log", async ({
  page,
}) => {
  await api("/actor", {
    method: "POST",
    body: JSON.stringify({
      actor_id: TEST_ACTOR_ID,
      first_name: "BEFORE",
      last_name: "BATCHELEVEN",
    }),
  });

  const query = encodeURIComponent(
    JSON.stringify({
      combinator: "and",
      rules: [
        { field: "actor_id", operator: "=", value: String(TEST_ACTOR_ID) },
      ],
    })
  );
  await openTable(page, "actor", `/?query=${query}`);
  await login(page);
  await enableEditing(page);
  await expect(page.getByRole("gridcell", { name: "BEFORE" })).toBeVisible();

  await cell(page, "first_name", 0).dblclick();
  await page.locator(".MuiDataGrid-cell--editing input").fill("AFTER");
  await page.keyboard.press("Enter");
  await expect(page.getByText("first_name column changed")).toBeVisible();

  // Somebody else deletes the row while the change waits for Submit. PostgREST answers a
  // PATCH that matches no row with 200 and an empty list, which is not an error, and until
  // the answer was read the application took it for success: no message, and an audit row
  // for a change the database never made.
  await deleteTestActor();
  const auditBefore = await changeLogCount();

  const messages = await snackbarsDuring(page, async () => {
    await page.getByRole("button", { name: "Submit", exact: true }).click();
    await page.getByRole("button", { name: "Are you sure?" }).click();
    // The change stays in the card, marked, with the same sentence under it.
    await expect(page.getByText("Not done as asked")).toBeVisible();
  });

  expect(messages).toContainEqual(
    expect.stringContaining(
      `Nothing was changed: the database reported no row changed where actor_id = ${String(TEST_ACTOR_ID)}.`
    )
  );
  expect(await changeLogCount()).toBe(auditBefore);
});

test("a row selected for deletion is deleted on Submit", async ({ page }) => {
  await api("/actor", {
    method: "POST",
    body: JSON.stringify({
      actor_id: TEST_ACTOR_ID,
      first_name: "DOOMED",
      last_name: "BATCHELEVEN",
    }),
  });

  const query = encodeURIComponent(
    JSON.stringify({
      combinator: "and",
      rules: [
        { field: "actor_id", operator: "=", value: String(TEST_ACTOR_ID) },
      ],
    })
  );
  await openTable(page, "actor", `/?query=${query}`);
  await login(page);
  await enableEditing(page);
  await expect(page.getByRole("gridcell", { name: "DOOMED" })).toBeVisible();

  // "The grid's checkbox column is the selection; the selection is the delete set." The
  // row is struck through rather than removed until Submit.
  // `.click()` rather than `.check()`: the grid's checkbox is controlled by
  // `rowSelectionModel`, which `DataTable` derives from its own change set, so Playwright's
  // `check()` assertion about the input's own `checked` property races the round trip
  // through React. The class on the row is the state that matters and is asserted next.
  await page
    .locator(".MuiDataGrid-row .MuiCheckbox-root input")
    .first()
    .click();
  await expect(
    page.locator(".MuiDataGrid-row.postgui-row--deleting")
  ).toHaveCount(1);

  const messages = await snackbarsDuring(page, async () => {
    await page.getByRole("button", { name: "Submit", exact: true }).click();
    await page.getByRole("button", { name: "Are you sure?" }).click();
    await expect(page.getByRole("gridcell", { name: "DOOMED" })).toHaveCount(0);
  });

  expect(messages).not.toContain("Error committing CHANGE LOG!");
  expect(
    await apiRows(`/actor?actor_id=eq.${String(TEST_ACTOR_ID)}`)
  ).toHaveLength(0);
});
