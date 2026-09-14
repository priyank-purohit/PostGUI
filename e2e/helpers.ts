/**
 * The shared vocabulary of the end-to-end suite: how to reach PostgREST directly, and how
 * to drive the three things every journey needs (open a table, log in, switch on editing).
 *
 * **Navigating beats clicking.** Batch 9 gave every view a real address, and that changed
 * what an end-to-end test costs: reaching `actor` with a two-rule filter used to mean
 * opening the schema tree, finding the table, adding a rule, choosing a field, choosing an
 * operator, typing a value and pressing Submit. It is now one `page.goto`. The suite still
 * drives the builder by hand where the builder is *what is under test* -- `query.spec.ts`
 * does -- and navigates everywhere else.
 */
import { expect, type Locator, type Page } from "@playwright/test";

import {
  loginResponseSchema,
  tableRowsResponseSchema,
  type TableRow,
} from "../src/api/schemas";
import { POSTGREST_URL } from "../playwright.config";

export const ADMIN = { email: "admin@postgui.local", password: "postgui" };
export const READER = { email: "read@postgui.local", password: "postgui" };

/**
 * A JWT for the edit user, minted by the database's own `login()`.
 *
 * Parsed with the *application's* `loginResponseSchema` rather than a hand-rolled shape
 * check. That is worth doing rather than convenient: the schema is what batch 3 wrote to
 * accept both wire shapes PostgREST produces (`{token}` and `[{token}]`), so this helper
 * is also a small ongoing check that the schema still matches the live server.
 */
export async function adminToken(): Promise<string> {
  const response = await fetch(`${POSTGREST_URL}/rpc/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: ADMIN.email, pass: ADMIN.password }),
  });
  const body: unknown = await response.json();
  return loginResponseSchema.parse(body).token;
}

/** A PostgREST request as the edit user, for arranging and checking state around a test. */
export async function api(
  path: string,
  init: {
    method?: string;
    body?: string;
    headers?: Record<string, string>;
  } = {}
): Promise<Response> {
  const token = await adminToken();
  return fetch(`${POSTGREST_URL}${path}`, {
    method: init.method,
    body: init.body,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...init.headers,
    },
  });
}

/** Rows from a PostgREST read, validated with the application's own row schema. */
export async function apiRows(path: string): Promise<TableRow[]> {
  const response = await api(path);
  const body: unknown = await response.json();
  return tableRowsResponseSchema.parse(body);
}

/**
 * Opens a table by address.
 *
 * The trailing route is `/db/$dbIndex/table/$table`, and with no search parameters the
 * pane shows the ten-row preview -- "the state the URL expresses by saying nothing".
 */
export async function openTable(
  page: Page,
  table: string,
  search = ""
): Promise<void> {
  await page.goto(`/db/0/table/${table}${search}`);
  // The card's title, which is a `<span>` inside MUI's `CardHeader` rather than a
  // heading: `getTableConfig(..., "rename")` can replace it per database, so it is the
  // table's *display* name and not a heading in the document outline.
  await expect(page.locator(".MuiCardHeader-title")).toHaveText(table);
}

/** The MUI data grid, once its chunk has landed. */
export function grid(page: Page): Locator {
  return page.locator(".MuiDataGrid-root");
}

/** A cell in the grid, addressed the way the grid labels it. */
export function cell(page: Page, field: string, rowIndex: number): Locator {
  return page
    .locator(`.MuiDataGrid-row[data-rowindex="${String(rowIndex)}"]`)
    .locator(`[data-field="${field}"]`);
}

/** Logs in through the dialog, as a user would. */
export async function login(
  page: Page,
  who: { email: string; password: string } = ADMIN
): Promise<void> {
  await page.getByRole("button", { name: "Login" }).click();
  await page.getByLabel("Email Address").fill(who.email);
  await page.getByLabel("Password").fill(who.password);
  await page.getByRole("button", { name: "Login", exact: true }).last().click();
  await expect(page.getByRole("button", { name: "Logout" })).toBeVisible();
}

/**
 * Ticks "Enable table edit feature", which is what puts the checkbox column on the grid
 * and enables Submit / New Row / Remove All.
 *
 * It is only offered once the session has a JWT *and* `primary_keys()` has named the
 * table, which is why every write test logs in first.
 */
export async function enableEditing(page: Page): Promise<void> {
  const toggle = page.getByLabel("Enable table edit feature");
  await expect(toggle).toBeEnabled();
  await toggle.check();
  await expect(page.getByRole("button", { name: "New Row" })).toBeEnabled();
}

/**
 * Collects every snackbar message the page shows while `run` is in flight.
 *
 * A MUI `Snackbar` auto-hides, so polling for one is a race. A `MutationObserver` armed
 * before the action is not -- it is the same technique batch 10 used to measure the
 * `EditCard` warning flash. The reason this exists is the change-log assertion: proving
 * that "Error committing CHANGE LOG!" *does not* appear needs a record of everything that
 * did.
 */
export async function snackbarsDuring(
  page: Page,
  run: () => Promise<void>
): Promise<string[]> {
  await page.evaluate(() => {
    const seen: string[] = [];
    const record = (): void => {
      for (const node of document.querySelectorAll("#message-id")) {
        const text = node.textContent.trim();
        if (text !== "" && !seen.includes(text)) {
          seen.push(text);
          // `dataset` rather than a property invented on `window`: it is typed
          // (`DOMStringMap`), so this file needs no `as` and no ambient declaration for a
          // global that exists only while one action is in flight.
          document.documentElement.dataset["postguiSnackbars"] =
            JSON.stringify(seen);
        }
      }
    };
    document.documentElement.dataset["postguiSnackbars"] = "[]";
    new MutationObserver(record).observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    record();
  });

  await run();

  const raw = await page.evaluate(
    () => document.documentElement.dataset["postguiSnackbars"] ?? "[]"
  );
  const parsed: unknown = JSON.parse(raw);
  return Array.isArray(parsed)
    ? parsed.filter((text) => typeof text === "string")
    : [];
}
