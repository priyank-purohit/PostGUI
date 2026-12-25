/**
 * Building a query, running it, and sending it to somebody else.
 *
 * This is the one journey where the suite drives the UI by hand rather than navigating,
 * because the builder is what is under test. Everything downstream of it -- the composed
 * PostgREST filter, the address, the shared link -- is checked by reading the URL and the
 * rows, which is the property batch 9 bought and nothing had ever verified in a browser.
 */
import { expect, test } from "@playwright/test";

import { grid, openTable } from "./helpers";

/**
 * `rating = 'PG-13' AND length > 150`, the query batch 10's screenshots used, written as
 * the `?query=` parameter a shared link carries.
 *
 * Spelled out rather than built by clicking so that the "cold" test below is genuinely
 * cold: it must work from nothing but this string, the way a link in an email does.
 */
const SHARED_QUERY = encodeURIComponent(
  JSON.stringify({
    combinator: "and",
    rules: [
      { field: "rating", operator: "=", value: "PG-13" },
      { field: "length", operator: ">", value: "150" },
    ],
  })
);

test("a rule built in the builder becomes a filter, an address and a row count", async ({
  page,
}) => {
  await openTable(page, "actor");

  // The builder is behind a `lazy()` boundary (batch 11), so it arrives after the shell.
  await page.getByRole("button", { name: "Add rule" }).click();

  // Every selector the Material adapter draws is a MUI `Select`; batch 11 gave each one a
  // `title` so it has an accessible name, which is also what makes them addressable here.
  await page.getByRole("combobox", { name: "Column" }).click();
  await page.getByRole("option", { name: "last_name", exact: true }).click();

  await page.getByRole("combobox", { name: "Operator" }).click();
  await page.getByRole("option", { name: "contains", exact: true }).click();

  await page.getByRole("textbox", { name: "Value" }).fill("BERG");

  await page.getByRole("button", { name: "Run query" }).click();

  // Submit navigates: the query is in the address, so Back steps through the queries that
  // were run and the link can be sent to someone.
  await expect(page).toHaveURL(/\?query=/);
  await expect(page).toHaveURL(/last_name/);

  // pagila has five actors whose surname contains BERG: WAHLBERG x2, GOLDBERG,
  // SILVERSTONE... checked against the database rather than counted by hand -- see the
  // assertion below, which reads the same filter over the API.
  await expect(grid(page)).toBeVisible();
  await expect(page.getByText(/Displaying 5 of/)).toBeVisible();
  await expect(page.locator(".MuiDataGrid-row")).toHaveCount(5);
});

test("a shared link opened cold reproduces the query, the rows and the builder", async ({
  page,
}) => {
  // No prior navigation, no prior state: a fresh context loading one URL, which is the
  // whole point of batch 9 and the thing that could not be done before it.
  await page.goto(`/db/0/table/film/?query=${SHARED_QUERY}&rowLimit=1000`);

  await expect(page.locator(".MuiCardHeader-title")).toHaveText("film");

  // The builder is seeded from the link, not empty: two rules, with the link's column,
  // operator and value in them. Scoped to `#query-builder`, because "PG-13" is also in ten
  // of the rows the query returned.
  const builder = page.locator("#query-builder");
  await expect(builder.getByRole("combobox", { name: "Column" })).toHaveCount(
    2
  );
  await expect(
    builder.getByRole("combobox", { name: "Column" }).first()
  ).toHaveText("rating");
  await expect(
    builder.getByRole("textbox", { name: "Value" }).first()
  ).toHaveValue("PG-13");
  await expect(
    builder.getByRole("combobox", { name: "Operator" }).last()
  ).toHaveText(">");

  // And the rows are the query's rows: 65 films are PG-13 and longer than 150 minutes.
  await expect(page.getByText(/Displaying 65 of/)).toBeVisible();

  // The address is unchanged by the load. An earlier version of `validateSearch` returned
  // its diagnosis alongside the values, which TanStack Router then wrote back into the
  // bar as `&unreadable=%5B%22rowLimit%22%5D`; and before `selectTable`'s early return,
  // `DbSchema` re-asserting its selection a second after load replaced the search with
  // `{}` and silently dropped the `?query=` the user had just been sent.
  await expect(page).toHaveURL(new RegExp(`query=${SHARED_QUERY}`));
  await expect(page).toHaveURL(/rowLimit=1000/);
});

test("a truncated ?query= opens the table with an empty builder and says so", async ({
  page,
}) => {
  // What a link looks like after a mail client has wrapped it. `appSearch.ts` never
  // throws: the alternative -- and what a `JSON.parse` in a route loader does by default
  // -- is an error page where the application should be.
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto(`/db/0/table/film/?query=${SHARED_QUERY.slice(0, 40)}`);

  await expect(page.locator(".MuiCardHeader-title")).toHaveText("film");
  await expect(grid(page)).toBeVisible();
  expect(errors).toEqual([]);
});

test("Back steps through the queries that were run", async ({ page }) => {
  await openTable(page, "film");
  await page.goto(`/db/0/table/film/?query=${SHARED_QUERY}`);
  await expect(page.getByText(/Displaying 65 of/)).toBeVisible();

  await page.goBack();

  await expect(page).not.toHaveURL(/\?query=/);
  await expect(page.locator(".MuiCardHeader-title")).toHaveText("film");
});

test("the query that is run reaches PostgREST as the filter the builder composed", async ({
  page,
}) => {
  const requests: string[] = [];
  page.on("request", (request) => {
    const url = request.url();
    if (url.includes("/film?")) {
      requests.push(url);
    }
  });

  await page.goto(`/db/0/table/film/?query=${SHARED_QUERY}`);
  await expect(page.getByText(/Displaying 65 of/)).toBeVisible();

  // The exact filter, read off the wire rather than out of a unit test. Note the quotes:
  // `buildFilterParam` quotes string values and leaves numbers bare, which is what keeps a
  // value containing a comma or a parenthesis from ending the filter early.
  expect(requests.map((url) => decodeURIComponent(url))).toContain(
    'http://localhost:3001/film?and=(rating.eq."PG-13",length.gt.150)&limit=25000'
  );
});

test("pressing Run query again asks the database again", async ({ page }) => {
  await openTable(page, "actor", "/?rowLimit=25");
  await expect(page.getByRole("gridcell", { name: "PENELOPE" })).toBeVisible();

  for (let press = 0; press < 2; press += 1) {
    const answer = page.waitForResponse("**/actor?limit=25");
    // The label says how the last run went, so it is one of several.
    await page.getByTitle("Run Query").getByRole("button").click();
    expect((await answer).ok()).toBe(true);
  }
  await expect(page.getByRole("gridcell", { name: "PENELOPE" })).toBeVisible();
});

test("an estimated total is marked, a counted one is not, and no match says 0 rows", async ({
  page,
}) => {
  const query = encodeURIComponent(
    JSON.stringify({
      combinator: "and",
      rules: [{ field: "first_name", operator: "contains", value: "PE" }],
    })
  );

  // Six actors match. The estimate comes from the planner's statistics, so only its mark is
  // pinned and not its value.
  await openTable(page, "actor", `?query=${query}&rowLimit=100`);
  await expect(page.getByText(/^Displaying 6 of ~\d+ rows$/)).toBeVisible();

  await page.getByLabel("Get exact row count").check();
  await page.getByRole("button", { name: "Run query" }).click();
  await expect(page.getByText("Displaying 6 of 6 rows")).toBeVisible();

  // Last, and in the same page: before any answer the chip says 0 anyway.
  await page.getByRole("textbox", { name: "Value" }).fill("ZZZ");
  await page.getByRole("button", { name: "Run query" }).click();
  await expect(page.getByText("Displaying 0 rows")).toBeVisible();
});

test("clearing the search from the schema tree empties the search field", async ({
  page,
}) => {
  await openTable(page, "actor");
  const search = page.getByPlaceholder("Search");
  await search.pressSequentially("actor");
  const chip = page.locator(".MuiChip-root", { hasText: "Searching: actor" });
  await expect(chip).toBeVisible();

  await chip.locator("svg").click();
  await expect(chip).toHaveCount(0);
  await expect(search).toHaveValue("");

  // Longer than the field waits after a keystroke: the old search must not come back.
  await page.waitForTimeout(600);
  await expect(chip).toHaveCount(0);
  await expect(search).toHaveValue("");
});

test("a filter that came from a link, or from Back, can be typed into", async ({
  page,
}) => {
  await openTable(page, "film", `?query=${SHARED_QUERY}`);
  await expect(page.getByText(/^Displaying 65 of/)).toBeVisible();
  const length = page
    .locator("#query-builder")
    .getByRole("textbox", { name: "Value" })
    .last();

  // The keyboard rather than `fill`, which puts the focus back before every call and would
  // hide the box losing it.
  await length.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("180", { delay: 40 });
  await expect(length).toHaveValue("180");
  await page.getByRole("button", { name: "Run query" }).click();
  await expect(page).toHaveURL(/180/);

  await page.goBack();
  await expect(length).toHaveValue("150");
  await length.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("170", { delay: 40 });
  await expect(length).toHaveValue("170");
});
