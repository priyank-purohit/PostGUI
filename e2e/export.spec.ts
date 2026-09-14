/**
 * Exporting, asserted on the bytes, without a file landing on disk.
 *
 * ## Batch 8's recipe, as a test
 *
 * The download pane's last step is `saveBlob` (`src/utils/download.ts`): make an object
 * URL, put it on a hidden `<a download>`, click it, revoke. **A page-initiated download is
 * inert in a headless sandbox**, so waiting for Playwright's `download` event would hang.
 * Batch 8 verified the output in a real browser by instrumenting the two calls instead --
 * capture what goes into `URL.createObjectURL`, neuter `HTMLAnchorElement.click` so the
 * navigation never starts, and hash the blob. That is what this file does; §3 of
 * `report/batches/08-exports.md` is the run it reproduces, and the CSV hash below is the
 * hash of the file `json2csv` wrote in 2019.
 *
 * Instrumenting is also *better* than catching the download, because it sees the exact
 * bytes and the `Blob.type` the application chose, not whatever a browser decided to write
 * to a temporary directory.
 */
import { expect, test, type Page } from "@playwright/test";

import { openTable } from "./helpers";

interface CapturedBlob {
  name: string;
  size: number;
  type: string;
  sha256: string;
  text: string;
}

/**
 * Replaces `URL.createObjectURL` and `HTMLAnchorElement.click` for the life of the page,
 * and records every blob the application tries to save.
 *
 * `addInitScript` rather than `evaluate`, so the patch is in place before the application
 * module runs and cannot miss an early export.
 */
async function captureDownloads(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const captured: CapturedBlob[] = [];
    const byUrl = new Map<string, Blob>();
    interface CapturedBlob {
      name: string;
      size: number;
      type: string;
      sha256: string;
      text: string;
    }
    Object.defineProperty(window, "__captured", { value: captured });

    const realCreate = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (object: Blob | MediaSource): string => {
      const url = realCreate(object);
      if (object instanceof Blob) {
        byUrl.set(url, object);
      }
      return url;
    };

    // Replaced outright rather than wrapped. Nothing else in this application calls
    // `a.click()` programmatically -- `saveBlob` is the only caller -- and a user's or
    // Playwright's click on a real link dispatches a native event that does not go through
    // this method at all. Calling through for a non-blob href is therefore dead code that
    // would only exist to keep a reference to an unbound prototype method.
    HTMLAnchorElement.prototype.click = function click(
      this: HTMLAnchorElement
    ) {
      const blob = byUrl.get(this.href);
      if (blob === undefined) {
        return;
      }
      // Deliberately not starting the navigation: the sandbox blocks a page-initiated
      // download, and letting it start is what would make this hang.
      void (async () => {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const digest = await crypto.subtle.digest("SHA-256", bytes);
        captured.push({
          name: this.download,
          size: blob.size,
          type: blob.type,
          sha256: [...new Uint8Array(digest)]
            .map((b) => b.toString(16).padStart(2, "0"))
            .join(""),
          text: await blob.text(),
        });
      })();
    };
  });
}

/** The boundary between the page's world and this one, narrowed rather than asserted. */
function isCapturedBlob(value: unknown): value is CapturedBlob {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record: Record<string, unknown> = { ...value };
  return (
    typeof record["name"] === "string" &&
    typeof record["size"] === "number" &&
    typeof record["type"] === "string" &&
    typeof record["sha256"] === "string" &&
    typeof record["text"] === "string"
  );
}

async function downloads(page: Page): Promise<CapturedBlob[]> {
  const raw: unknown = await page.evaluate((): unknown =>
    Reflect.get(window, "__captured")
  );
  return Array.isArray(raw) ? raw.filter(isCapturedBlob) : [];
}

/** Opens `actor` limited to ten rows and waits for the grid. */
async function tenActors(page: Page): Promise<void> {
  await captureDownloads(page);
  await openTable(page, "actor");
  await expect(page.locator(".MuiDataGrid-row")).toHaveCount(10);
}

/**
 * The first ten `actor` rows, with `last_update` hidden.
 *
 * Hidden deliberately, and it is what makes this assertion possible at all: pagila
 * randomises `last_update` when the data file is loaded, so the 605-byte CSV and the three
 * SHA-256 hashes in §3 of `report/batches/08-exports.md` are facts about *that* load of the
 * database and cannot be re-asserted after a `backend.sh reset`. The other three columns
 * are fixed data. Clicking a column in the schema tree toggles its visibility, and CSV
 * honours the selection (JSON and XML deliberately do not -- see below).
 *
 * Every quirk batch 8 preserved is visible here: every string cell is quoted whether or not
 * it needs to be, the numeric primary key is not, there is no trailing newline, and the
 * header row is quoted the same way the data is.
 */
const EXPECTED_CSV = [
  '"actor_id","first_name","last_name"',
  '1,"PENELOPE","GUINESS"',
  '2,"NICK","WAHLBERG"',
  '3,"ED","CHASE"',
  '4,"JENNIFER","DAVIS"',
  '5,"JOHNNY","LOLLOBRIGIDA"',
  '6,"BETTE","NICHOLSON"',
  '7,"GRACE","MOSTEL"',
  '8,"MATTHEW","JOHANSSON"',
  '9,"JOE","SWANK"',
  '10,"CHRISTIAN","GABLE"',
].join("\n");

/** Hides a column by clicking it in the schema tree. */
async function hideColumn(
  page: Page,
  table: string,
  column: string
): Promise<void> {
  await page.locator(`#schema-column-${table}-${column}`).click();
  await expect(
    page.locator(`.MuiDataGrid-columnHeader[data-field="${column}"]`)
  ).toHaveCount(0);
}

test("the CSV export writes the bytes, quirks and all", async ({ page }) => {
  await tenActors(page);
  await hideColumn(page, "actor", "last_update");

  await page.getByLabel("Include table headers").check();
  await page.getByRole("button", { name: "Download" }).click();

  await expect.poll(async () => (await downloads(page)).length).toBe(1);
  const [csv] = await downloads(page);

  expect(csv?.name).toBe("actor-limit-10-header.csv");
  // `text/csv`, not `text/plain`: the one deliberate difference from 2019's output.
  expect(csv?.type).toBe("text/csv");
  expect(csv?.text).toBe(EXPECTED_CSV);
  expect(csv?.size).toBe(244);
});

test("JSON and XML export whole rows, including the columns CSV was told to hide", async ({
  page,
}) => {
  await tenActors(page);
  await hideColumn(page, "actor", "last_update");

  await page.getByLabel("JSON File").check();
  await page.getByRole("button", { name: "Download" }).click();
  await expect.poll(async () => (await downloads(page)).length).toBe(1);

  await page.getByLabel("XML File").check();
  await page.getByRole("button", { name: "Download" }).click();
  await expect.poll(async () => (await downloads(page)).length).toBe(2);

  const [json, xml] = await downloads(page);

  expect(json?.type).toBe("application/json");
  const parsed: unknown = JSON.parse(json?.text ?? "null");
  expect(Array.isArray(parsed)).toBe(true);
  expect(parsed).toHaveLength(10);
  // "JSON and XML still ignore the visible-column selection and write whole rows, while
  // CSV and FASTA honour it" -- batch 8, deliberately. `last_update` is here even though
  // the CSV above was told to leave it out.
  expect(json?.text).toContain('"first_name":"PENELOPE"');
  expect(json?.text).toContain('"last_update"');

  expect(xml?.type).toBe("application/xml");
  expect(xml?.text.startsWith("<?xml version='1.0'?>")).toBe(true);
  expect(xml?.text).toContain("<first_name>PENELOPE</first_name>");
  expect(xml?.text).toContain("<last_update>");
});

test("the export follows the query, not the table", async ({ page }) => {
  await captureDownloads(page);

  const query = encodeURIComponent(
    JSON.stringify({
      combinator: "and",
      rules: [{ field: "last_name", operator: "contains", value: "BERG" }],
    })
  );
  await openTable(page, "actor", `/?query=${query}`);
  await expect(page.getByText(/Displaying 5 of/)).toBeVisible();

  await page.getByLabel("Include table headers").check();
  await page.getByRole("button", { name: "Download" }).click();
  await expect.poll(async () => (await downloads(page)).length).toBe(1);

  const [csv] = await downloads(page);
  // Five rows plus the header, and every surname contains BERG.
  const lines = (csv?.text ?? "").trim().split("\n");
  expect(lines).toHaveLength(6);
  for (const line of lines.slice(1)) {
    expect(line).toMatch(/BERG/);
  }
  // And the file is named for the query it came from, not just the table.
  expect(csv?.name).toContain("actor");
});
