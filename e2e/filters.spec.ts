/**
 * Filters whose values contain characters that a URL, or PostgREST's filter syntax, gives a
 * meaning of its own.
 *
 * `queryRules.test.ts` pins the text for every operator. What it cannot show is what the
 * browser and the server make of that text, so each test here compares the rows the
 * application got with the rows an independent request gets.
 */
import { expect, test, type Page } from "@playwright/test";

import { tableRowsResponseSchema, type TableRow } from "../src/api/schemas";
import { apiRows, openTable } from "./helpers";

interface Rule {
  field: string;
  operator: string;
  value: string;
}

const linkTo = (rule: Rule): string =>
  `?query=${encodeURIComponent(JSON.stringify({ combinator: "and", not: false, rules: [rule] }))}&rowLimit=1000`;

/** The rows the application receives for the filtered request that `run` causes. */
async function rowsDuring(
  page: Page,
  table: string,
  run: () => Promise<void>
): Promise<TableRow[]> {
  const answered = page.waitForResponse((response) =>
    response.url().includes(`/${table}?and=`)
  );
  await run();
  const response = await answered;
  // Not 200: PostgREST answers 206 when its estimate of the total is above the rows sent.
  expect(response.ok()).toBe(true);
  const body: unknown = await response.json();
  return tableRowsResponseSchema.parse(body);
}

/** The same question, asked without the application and encoded by `URLSearchParams`. */
function independently(table: string, filter: string): Promise<TableRow[]> {
  const search = new URLSearchParams({ and: filter, limit: "1000" });
  return apiRows(`/${table}?${search.toString()}`);
}

test("a value with & in it is typed, run, linked to and named as it was typed", async ({
  page,
}) => {
  await openTable(page, "city");
  await page.getByRole("button", { name: "Add rule" }).click();
  await page.getByRole("combobox", { name: "Column" }).click();
  await page.getByRole("option", { name: "city", exact: true }).click();
  await page.getByRole("combobox", { name: "Operator" }).click();
  await page.getByRole("option", { name: "!=", exact: true }).click();
  await page.getByRole("textbox", { name: "Value" }).click();
  await page.keyboard.type("A&B");

  const rows = await rowsDuring(page, "city", () =>
    page.getByRole("button", { name: "Run query" }).click()
  );

  expect(rows).toHaveLength(600);
  await expect(page.getByText(/^Displaying 600 of/)).toBeVisible();
  // The link holds what was typed. Only the request to PostgREST is encoded for it.
  expect(new URL(page.url()).searchParams.get("query")).toContain(
    '"value":"A&B"'
  );
  await expect(page.getByLabel("File name")).toHaveValue(
    'city-and-(city.neq."A-B")-limit-25000-header.csv'
  );
});

test("a timestamp with an offset finds its own row", async ({ page }) => {
  // Read rather than written down: pagila randomises `last_update` when it is loaded.
  const [first] = await apiRows("/city?order=city_id&limit=1");
  const value = first?.["last_update"];
  if (typeof value !== "string" || !value.includes("+00:00")) {
    throw new Error("expected a city whose last_update has an offset");
  }

  const rows = await rowsDuring(page, "city", () =>
    openTable(
      page,
      "city",
      linkTo({ field: "last_update", operator: "=", value })
    )
  );
  expect(rows).toEqual([first]);
});

for (const { rule, table, filter } of [
  {
    table: "city",
    rule: { field: "city", operator: "!=", value: `&#+%25=?;"\\,()é` },
    filter: `(city.neq."&#+%25=?;\\"\\\\,()é")`,
  },
  {
    table: "city",
    rule: { field: "city", operator: ">", value: "Santa Fe, (NM)" },
    filter: `(city.gt."Santa Fe, (NM)")`,
  },
  {
    table: "city",
    rule: {
      field: "city",
      operator: "in",
      value: `"A Corua (La Corua)",Abha,"R&D"`,
    },
    filter: `(city.in.("A Corua (La Corua)",Abha,"R&D"))`,
  },
  {
    table: "film",
    rule: {
      field: "special_features",
      operator: "arrayOverlaps",
      value: "R&D+,Deleted Scenes",
    },
    filter: "(special_features.ov.{R&D+,Deleted Scenes})",
  },
]) {
  test(`${rule.operator} ${rule.value} selects what the same request selects without the application`, async ({
    page,
  }) => {
    const expected = await independently(table, filter);
    expect(expected.length).toBeGreaterThan(0);

    const rows = await rowsDuring(page, table, () =>
      openTable(page, table, linkTo(rule))
    );
    // By count and content, not order: neither request asks for one.
    const sorted = (list: TableRow[]): string[] =>
      list.map((row) => JSON.stringify(row)).sort();
    expect(sorted(rows)).toEqual(sorted(expected));
  });
}

test("a batch download changes the row limit and not a filter that mentions one", async ({
  page,
}) => {
  await openTable(
    page,
    "city",
    linkTo({ field: "city", operator: "!=", value: "limit=5" })
  );
  await expect(page.getByText(/^Displaying 600 of/)).toBeVisible();
  await page.getByRole("checkbox", { name: "Batch download" }).check();
  await expect(page.getByLabel("File name")).toHaveValue(
    "city-and-(vals)-limit-2500000-range-0-100000-header.csv"
  );

  const batch = page.waitForRequest((request) =>
    request.url().includes("limit=2500000")
  );
  await page.getByRole("button", { name: "Download" }).click();
  const { searchParams } = new URL((await batch).url());
  expect(searchParams.get("and")).toBe('(city.neq."limit=5")');
  expect(searchParams.get("limit")).toBe("2500000");
});
