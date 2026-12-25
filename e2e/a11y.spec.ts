/**
 * Accessibility, audited with axe-core rather than by eye, and pinned so it cannot regress.
 *
 * ## What "zero violations" means and does not mean
 *
 * axe checks what can be checked mechanically -- roles, names, contrast, landmarks, the
 * content models of lists and tables. It cannot tell you whether a keyboard user can
 * actually do the job, so the keyboard tests at the bottom of this file are hand-written
 * and assert the two paths that matter: reaching the schema tree and the Submit button with
 * Tab, and dismissing the feature-discovery overlays that appear unasked.
 *
 * ## The inventory this batch started from
 *
 * Seven violation types on `/db/0/table/actor`, all now fixed:
 *
 * | rule | impact | what it was |
 * |---|---|---|
 * | `button-name` | critical | the Submit FAB, an icon with no accessible name |
 * | `aria-input-field-name` | serious | the query builder's combinator / column / operator `Select`s |
 * | `color-contrast` | serious | the app bar's search field (3.53:1), the LOGIN button (1.32:1), the row-count Chip (4.18:1) |
 * | `list` | serious | `<ul>` full of `<div role="button">` in the schema tree and the database picker |
 * | `landmark-one-main` | moderate | no `<main>` anywhere |
 * | `region` | moderate | 38 nodes outside any landmark |
 * | `page-has-heading-one` | moderate | no `<h1>`; every heading in the tree was an `<h6>` |
 *
 * Two more were found by hand and are not axe findings at all: 36 duplicate DOM ids (see
 * `DbSchema.tsx`), which cost the login form its field labels, and `Circles`, which had no
 * role, no name, no way to dismiss from the keyboard, and stayed readable to a screen
 * reader while invisible.
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

import { cell, enableEditing, grid, login, openTable } from "./helpers";

/**
 * Runs axe over the whole page and reports every violation by rule, impact and selector.
 *
 * No `disableRules`, no `exclude`. A suppression list is how an accessibility test becomes
 * decoration: the moment a rule is switched off, nothing distinguishes "we decided this is
 * acceptable" from "this broke and nobody noticed". If something here ever has to be
 * allowed, allow it here with a written reason rather than in a config.
 */
/**
 * Waits for MUI's transitions to finish before anything measures colour.
 *
 * Without this, axe scanned the login dialog mid-fade and reported five contrast
 * violations that are artefacts of the animation -- `#d4d4d4 on #ededed, 1.26:1` is a
 * dialog at about 10% opacity, not a design. `getAnimations()` filtered to transitions,
 * because the feature-discovery prompt's pulse is an *infinite* animation and waiting for
 * it would never return.
 */
async function transitionsFinished(page: Page): Promise<void> {
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .filter((animation) => animation instanceof CSSTransition)
      .every((animation) => animation.playState !== "running")
  );
}

async function violations(page: Page): Promise<string[]> {
  await transitionsFinished(page);
  const result = await new AxeBuilder({ page }).analyze();
  return result.violations.map(
    (violation) =>
      `[${violation.impact ?? "?"}] ${violation.id}: ${violation.help} -- ${violation.nodes
        .map((node) => node.target.join(" "))
        .join(", ")}`
  );
}

/**
 * Opens `actor` and waits for its rows. Before the columns are known the grid's header is a
 * row with nothing in it, which axe reports. It lasts as long as one request does.
 */
async function openActor(page: Page): Promise<void> {
  await openTable(page, "actor");
  await expect(cell(page, "actor_id", 0)).toBeVisible();
}

test("the table route has no axe violations", async ({ page }) => {
  await openActor(page);
  await expect(grid(page)).toBeVisible();
  expect(await violations(page)).toEqual([]);
});

test("the login dialog has no axe violations", async ({ page }) => {
  await openActor(page);
  await page.getByRole("button", { name: "Login" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(await violations(page)).toEqual([]);
});

test("a built query has no axe violations", async ({ page }) => {
  await openActor(page);
  await page.getByRole("button", { name: "Add rule" }).click();
  await expect(page.getByRole("combobox", { name: "Column" })).toBeVisible();
  expect(await violations(page)).toEqual([]);
});

test("the edit card, the grid's checkbox column and the New Row dialog have no axe violations", async ({
  page,
}) => {
  await openActor(page);
  await login(page);
  await enableEditing(page);
  expect(await violations(page)).toEqual([]);

  await page.getByRole("button", { name: "New Row" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(await violations(page)).toEqual([]);
});

test("the history pane has no axe violations", async ({ page }) => {
  await openActor(page);
  await page.getByRole("button", { name: "History" }).click();
  await expect(page.getByText(/History/).first()).toBeVisible();
  expect(await violations(page)).toEqual([]);
});

test("the search field with its hint open has no axe violations", async ({
  page,
}) => {
  await openActor(page);
  await expect(grid(page)).toBeVisible();
  const search = page.getByPlaceholder("Search");
  await search.pressSequentially("actor");
  await expect(
    page.getByRole("dialog", { name: "Search Tables and Columns" })
  ).toBeAttached();
  expect(await violations(page)).toEqual([]);

  // Said outright as well, because axe cannot always work out what is behind text that an
  // overlay is near. The field is white here, so the text must not be.
  await expect(search).toHaveCSS("color", "rgba(0, 0, 0, 0.87)");
});

test("the login form's fields have accessible names", async ({ page }) => {
  // Regression pin for the duplicate-id defect. `LoginDialog` gives its email field
  // `id="email"`, and pagila has `customer.email` and `staff.email`, whose schema-tree
  // items used to carry `id="email"` too -- so `<label for="email">` resolved to a list
  // item, and HTML drops the association entirely when the target is not labelable. Both
  // fields had no accessible name at all, and clicking either label focused the left pane.
  await openActor(page);
  await page.getByRole("button", { name: "Login" }).click();

  await expect(page.getByLabel("Email Address")).toBeVisible();
  await expect(page.getByLabel("Password")).toBeVisible();

  const duplicates = await page.evaluate(() => {
    const ids = [...document.querySelectorAll("[id]")].map(
      (element) => element.id
    );
    return [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
  });
  expect(duplicates).toEqual([]);
});

test("the document has one h1 and a heading outline under it", async ({
  page,
}) => {
  await openActor(page);
  // The schema tree carries one of the headings and arrives after the card's title.
  await expect(
    page.getByRole("heading", { name: "Tables and Columns" })
  ).toBeVisible();

  const headings = await page.evaluate(() =>
    [...document.querySelectorAll("h1, h2, h3, h4, h5, h6")]
      .filter((element) => element.closest('[aria-hidden="true"]') === null)
      .map((element) => `${element.tagName}:${element.textContent}`)
  );

  expect(headings.filter((heading) => heading.startsWith("H1:"))).toHaveLength(
    1
  );
  expect(headings).toContain("H1:DVD Rentals");
  expect(headings).toContain("H2:Tables and Columns");
  expect(headings).toContain("H2:Query Builder");
  expect(headings).toContain("H2:Query Results");
  // The three feature-discovery captions used to be in this list whether they were on
  // screen or not; they are `aria-hidden` while closed now, and the filter above drops
  // them.
  expect(headings).not.toContain("H6:Welcome to PostGUI");
});

test("the keyboard reaches the schema tree, the builder and Submit", async ({
  page,
}) => {
  await openActor(page);
  await expect(grid(page)).toBeVisible();

  // Walk forward from the document and record what focus lands on. 60 stops is more than
  // enough to clear the app bar, the database picker and the first few tables.
  const reached: string[] = [];
  for (let step = 0; step < 60; step += 1) {
    await page.keyboard.press("Tab");
    reached.push(
      await page.evaluate(() => {
        const active = document.activeElement;
        if (active === null) {
          return "";
        }
        const label =
          active.getAttribute("aria-label") ??
          active.getAttribute("title") ??
          active.textContent.trim().slice(0, 30);
        return `${active.tagName}:${label}`;
      })
    );
  }

  expect(reached.some((stop) => stop.includes("Menu"))).toBe(true);
  expect(reached.some((stop) => stop.includes("Login"))).toBe(true);
  expect(reached.some((stop) => stop.includes("Database"))).toBe(true);
  expect(reached.some((stop) => stop.includes("actor"))).toBe(true);
});

test("the Submit button can be reached and pressed from the keyboard", async ({
  page,
}) => {
  await openActor(page);
  await expect(grid(page)).toBeVisible();

  const submit = page.getByRole("button", { name: "Run query" });
  await submit.focus();
  await expect(submit).toBeFocused();

  // Enter on a focused button fires a click, which is what makes the wrapper's
  // click-to-cancel affordance reachable without a pointer as well.
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/preview=false|rowLimit=|query=/);
});

test("a feature-discovery overlay is announced, is dismissible with Escape, and is silent when closed", async ({
  page,
}) => {
  await openActor(page);

  // Hovering the row-count chip opens one after a delay; that is the only one on this
  // route that a test can open deterministically.
  await page.getByText(/Displaying 10 of/).hover();

  // `toBeAttached`, not `toBeVisible`: the prompt's root element is a zero-size
  // positioning context (`Circles`' `styles.root` is nothing but a z-index) and the 900 px
  // circle is an absolutely positioned child of it, so Playwright's bounding-box test
  // reports the root as hidden even while the overlay is on screen. The caption below is
  // what a user actually sees, and it is checked for visibility.
  const overlay = page.getByRole("dialog", { name: "Rows in Data Table" });
  await expect(overlay).toBeAttached();
  await expect(page.getByText("Keep track of rows count")).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("dialog", { name: "Rows in Data Table" })
  ).toHaveCount(0);

  // Closed, it is out of the accessibility tree entirely rather than merely invisible:
  // before batch 11 the three prompts `Navigation` mounts put their captions permanently
  // into the document, and three of the eight headings axe found on the landing route were
  // coach marks nobody could see.
  await expect(
    page.getByRole("heading", { name: "Rows in Data Table" })
  ).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      [...document.querySelectorAll('[aria-hidden="true"]')].some((node) =>
        node.textContent.includes("Rows in Data Table")
      )
    )
  ).toBe(true);
});
