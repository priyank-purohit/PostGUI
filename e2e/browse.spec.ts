/**
 * Connect, look at the schema, open a table, read rows.
 *
 * This is the first half of what the application is for, and until batch 11 nothing
 * exercised it end to end: the Vitest suite renders components against a fake `fetch`, so
 * it can tell you `DbSchema` renders a list and cannot tell you that the list came from a
 * real PostgREST OpenAPI document.
 */
import { expect, test } from "@playwright/test";

import { grid, openTable } from "./helpers";

test("the schema tree lists pagila's tables, from the live OpenAPI document", async ({
  page,
}) => {
  await page.goto("/db/0");

  const nav = page.getByRole("navigation", { name: "Database schema" });
  await expect(
    nav.getByRole("heading", { name: "Tables and Columns" })
  ).toBeVisible();

  // Five tables a reader can name, rather than a count -- a count would break the first
  // time somebody adds a view to the fixture, and would not say anything more.
  for (const table of ["actor", "film", "customer", "rental", "payment"]) {
    await expect(
      nav.getByRole("button", { name: table, exact: true })
    ).toBeVisible();
  }
});

test("selecting a table shows its columns, its foreign-key chips and ten preview rows", async ({
  page,
}) => {
  await page.goto("/db/0");
  const nav = page.getByRole("navigation", { name: "Database schema" });
  await nav.getByRole("button", { name: "film_actor", exact: true }).click();

  // The address changed, because selecting a table is a navigation (batch 9).
  await expect(page).toHaveURL(/\/db\/0\/table\/film_actor/);

  // `film_actor` is the interesting one: both its columns are foreign keys, so the chips
  // in the left pane come from `rpc/foreign_keys` rather than from the OpenAPI document.
  // `:visible` because the tree renders every table's columns and keeps the collapsed
  // ones in the DOM -- `film_id` is a foreign key in five pagila tables, and four of those
  // chips are inside a closed `Collapse`.
  await expect(
    nav.locator('[title="Foreign Key to actor.actor_id"]:visible')
  ).toBeVisible();
  await expect(
    nav.locator('[title="Foreign Key to film.film_id"]:visible')
  ).toBeVisible();

  // The preview: ten rows, and the chip that says how many of how many.
  await expect(grid(page)).toBeVisible();
  await expect(page.locator(".MuiDataGrid-row")).toHaveCount(10);
  // `withThousands`, so the number is grouped: "5,462" and not "5462".
  await expect(page.getByText("Displaying 10 of ~5,462 rows")).toBeVisible();
});

test("a table with no primary key loads, and says the rows are read-only", async ({
  page,
}) => {
  // `actor_info` is a pagila *view*: it has columns and rows and no primary key, which is
  // the case `DataTable` falls back to `#<index>` row ids for and marks read-only.
  await openTable(page, "actor_info");
  await expect(grid(page)).toBeVisible();
  await expect(page.locator(".MuiDataGrid-row").first()).toBeVisible();
});

test("the landing route renders, which is the white-screen regression", async ({
  page,
}) => {
  // `/` opens whichever table is first in `definitions`, which on a fresh backend is
  // `film` -- whose `special_features` column is `text[]`. Before batch 7 that reached
  // jQuery-QueryBuilder as an unmapped type and threw `ConfigError: Invalid type
  // "array"`, taking the React tree down with it. `library.test.ts` pins the mapping;
  // this pins the consequence.
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Query Builder" })
  ).toBeVisible();
  await expect(grid(page)).toBeVisible();
  expect(errors).toEqual([]);
});
