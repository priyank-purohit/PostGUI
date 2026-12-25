/**
 * The downloads pane's two handlers, `Download` and `Copy` -- what each does on the way
 * in, and all four ways it can end.
 *
 * ## Why this file exists
 *
 * Batch 8 pinned the *bytes* (`utils/exportFormats.test.ts`, 34 tests) and the browser
 * APIs (`utils/download.test.ts`, 8), and batch 11's `e2e/export.spec.ts` pins the happy
 * path against a real database. Nothing pinned the component in between: that the busy
 * indicator comes down whichever way an export ends, that a failure is reported with the
 * real reason, and that a cancelled batch read is reported with nothing at all.
 *
 * It is deliberately blind to how the handlers are written. It presses the two buttons
 * and reads what a user or a server would see -- the DOM, the saved blob, the clipboard,
 * the request -- so the handlers can be restructured underneath it, and a restructuring
 * that changes any of the four endings fails here by name.
 *
 * ## What jsdom cannot do, and what stands in
 *
 * `URL.createObjectURL` and `navigator.clipboard` do not exist here, and an `<a>`'s
 * `click()` would try to navigate. All three are replaced for the life of each test --
 * the same instrumentation `e2e/export.spec.ts` uses in a real browser, for the same
 * reason. The blob is read back through `FileReader`; see `utils/download.test.ts`.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { cancelRowQueries, queryClient } from "../api/queries";
import type { TableRow } from "../api/schemas";
import Downloads, { type DownloadsProps } from "./Downloads";

const API_URL = "http://localhost:3001";

const ACTORS: TableRow[] = [
  { actor_id: 1, first_name: "PENELOPE", last_name: "GUINESS" },
  { actor_id: 2, first_name: "NICK", last_name: null },
];

const props: DownloadsProps = {
  dbIndex: 0,
  table: "actor",
  columns: ["actor_id", "first_name", "last_name"],
  data: ACTORS,
  url: `${API_URL}/actor?limit=10`,
  totalRows: 200,
  isLoggedIn: false,
  token: null,
};

/** `customer_list` has a column called `zip code`, which cannot be an XML element. */
const UNWRITABLE: Partial<DownloadsProps> = {
  table: "customer_list",
  columns: ["zip code"],
  data: [{ "zip code": "12345" }],
  url: `${API_URL}/customer_list?limit=10`,
};

function readBlob(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(typeof reader.result === "string" ? reader.result : "");
    };
    reader.onerror = () => {
      reject(new Error("FileReader failed"));
    };
    reader.readAsText(blob);
  });
}

interface Saved {
  blob: Blob;
  name: string;
}

/** One request the component made, and the handle that answers it. */
interface Pending {
  url: string;
  headers: Record<string, string>;
  respond: (response: Response) => void;
}

let saved: Saved[];
let pending: Pending[];
let writeText: ReturnType<typeof vi.fn<(text: string) => Promise<void>>>;
let realFetch: typeof globalThis.fetch;

/** The URL a `fetch` was given, however it was spelled. */
function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") {
    return input;
  }
  return input instanceof URL ? input.href : input.url;
}

function headersOf(init: RequestInit | undefined): Record<string, string> {
  return Object.fromEntries(new Headers(init?.headers).entries());
}

/**
 * A `fetch` that does not answer until the test says so, and that rejects the way a
 * browser does when its signal is aborted -- which is what lets a test stand in the
 * middle of a batch read.
 */
function holdRequests(): void {
  globalThis.fetch = (input, init) =>
    new Promise<Response>((resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        reject(new DOMException("The operation was aborted.", "AbortError"));
      });
      pending.push({
        url: urlOf(input),
        headers: headersOf(init),
        respond: resolve,
      });
    });
}

function rows(data: TableRow[]): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "content-range": `0-${String(data.length - 1)}/${String(data.length)}`,
    },
  });
}

/**
 * The answer to a batch: ids `first` to `last`, out of `total` rows. The ids are how a test
 * tells which batch a saved file holds.
 */
function batch(first: number, last: number, total: number): Response {
  const data = Array.from({ length: last - first + 1 }, (_, index) => ({
    actor_id: first + index,
  }));
  return new Response(JSON.stringify(data), {
    status: 206,
    headers: {
      "Content-Type": "application/json",
      "content-range": `${String(first - 1)}-${String(last - 1)}/${String(total)}`,
    },
  });
}

/** What PostgREST 16 says to a range that starts after the last row. */
function pastTheEnd(total: number): Response {
  return new Response(
    JSON.stringify({
      code: "PGRST103",
      message: "Requested range not satisfiable",
    }),
    {
      status: 416,
      headers: {
        "Content-Type": "application/json",
        "content-range": `*/${String(total)}`,
      },
    }
  );
}

/** Renders the pane, and returns a function that hands it other props. */
function renderPane(
  overrides: Partial<DownloadsProps> = {}
): (next: Partial<DownloadsProps>) => void {
  const { rerender } = render(<Downloads {...props} {...overrides} />);
  return (next) => {
    rerender(<Downloads {...props} {...next} />);
  };
}

function press(name: string): void {
  fireEvent.click(screen.getByRole("button", { name }));
}

/** Presses Download, and answers the batch it asks for. Returns the request. */
async function downloadBatch(answer: Response): Promise<Pending> {
  const before = pending.length;
  press("Download");
  await waitFor(() => {
    expect(pending).toHaveLength(before + 1);
  });
  const request = pending[before];
  if (request === undefined) {
    throw new Error("no request");
  }
  request.respond(answer);
  await waitFor(() => {
    expect(indicator()).toBeNull();
  });
  return request;
}

/** The ids in a saved CSV whose first column is `actor_id`, without the header. */
async function savedIds(file: Saved | undefined): Promise<number[]> {
  const text = await readBlob(file?.blob ?? new Blob());
  return text
    .split("\n")
    .slice(1)
    .map((line) => Number(line.split(",")[0]));
}

function choose(label: string): void {
  fireEvent.click(screen.getByLabelText(label));
}

const indicator = (): HTMLElement | null =>
  screen.queryByAltText("Progress indicator");

/** The snackbar's text, or `null` while it is closed. */
const message = (): string | null =>
  document.getElementById("message-id")?.textContent ?? null;

beforeEach(() => {
  saved = [];
  pending = [];
  realFetch = globalThis.fetch;
  queryClient.clear();

  let pendingBlob: Blob | null = null;
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: (blob: Blob): string => {
      pendingBlob = blob;
      return "blob:downloads-test";
    },
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    value: (): void => undefined,
  });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement
  ) {
    if (pendingBlob !== null) {
      saved.push({ blob: pendingBlob, name: this.download });
    }
  });

  writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve());
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
});

afterEach(() => {
  globalThis.fetch = realFetch;
  vi.restoreAllMocks();
  Reflect.deleteProperty(URL, "createObjectURL");
  Reflect.deleteProperty(URL, "revokeObjectURL");
  Reflect.deleteProperty(navigator, "clipboard");
});

describe("Download", () => {
  it("saves the rows on screen under the derived file name", async () => {
    renderPane();
    press("Download");

    await waitFor(() => {
      expect(saved).toHaveLength(1);
    });
    const [file] = saved;
    expect(file?.name).toBe("actor-limit-10-header.csv");
    expect(file?.blob.type).toBe("text/csv");
    expect(await readBlob(file?.blob ?? new Blob())).toBe(
      '"actor_id","first_name","last_name"\n1,"PENELOPE","GUINESS"\n2,"NICK",'
    );

    await waitFor(() => {
      expect(indicator()).toBeNull();
    });
    expect(message()).toBeNull();
  });

  it("holds the indicator up for exactly as long as a batch read is in flight", async () => {
    holdRequests();
    renderPane();
    choose("Batch download");
    press("Download");

    // Raised synchronously by the click, before anything has been awaited.
    expect(indicator()).not.toBeNull();
    await waitFor(() => {
      expect(pending).toHaveLength(1);
    });
    const [request] = pending;
    expect(request?.url).toBe(`${API_URL}/actor?limit=2500000`);
    expect(request?.headers["range"]).toBe("0-99999");
    expect(request?.headers["prefer"]).toBe("count=exact");
    expect(saved).toHaveLength(0);
    expect(indicator()).not.toBeNull();

    request?.respond(rows(ACTORS));

    await waitFor(() => {
      expect(saved).toHaveLength(1);
    });
    expect(saved[0]?.name).toBe("actor-limit-2500000-range-0-2-header.csv");
    await waitFor(() => {
      expect(indicator()).toBeNull();
    });
    expect(message()).toBeNull();
  });

  it("says why a batch read failed, and takes the indicator down", async () => {
    holdRequests();
    renderPane();
    choose("Batch download");
    press("Download");
    await waitFor(() => {
      expect(pending).toHaveLength(1);
    });

    pending[0]?.respond(
      new Response(JSON.stringify({ message: "statement timeout" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      })
    );

    await waitFor(() => {
      expect(message()).toBe(
        "The database returned HTTP 500 for table rows. The server said: statement timeout"
      );
    });
    expect(indicator()).toBeNull();
    expect(saved).toHaveLength(0);
  });

  /**
   * `isCancellation` covers both shapes -- TanStack's `CancelledError` and the client's
   * own `aborted` failure -- and neither is a fault worth a snackbar. The indicator
   * still has to come down, which is the half a missing `finally` would lose.
   */
  it("says nothing when a batch read is cancelled, and takes the indicator down", async () => {
    holdRequests();
    renderPane();
    choose("Batch download");
    press("Download");
    await waitFor(() => {
      expect(pending).toHaveLength(1);
    });
    expect(indicator()).not.toBeNull();

    await cancelRowQueries();

    await waitFor(() => {
      expect(indicator()).toBeNull();
    });
    expect(message()).toBeNull();
    expect(saved).toHaveLength(0);
  });

  /**
   * A generator that throws mid-stream. `blobFromChunks` keeps the original error on the
   * side so that this reads as the reason rather than as `Failed to fetch`.
   */
  it("reports the export's own error when the document cannot be written", async () => {
    renderPane(UNWRITABLE);
    choose("XML File");
    press("Download");

    await waitFor(() => {
      expect(message()).toMatch(/cannot be an XML element name/);
    });
    expect(indicator()).toBeNull();
    expect(saved).toHaveLength(0);
  });
});

describe("one download at a time", () => {
  it("saves one file, under the name of the batch it holds, whatever is pressed meanwhile", async () => {
    holdRequests();
    renderPane({ totalRows: 30_000 });
    choose("Batch download");
    press("10K");
    press("Download");
    press("Next batch");
    press("Download");
    await waitFor(() => {
      expect(pending).toHaveLength(1);
    });
    expect(pending[0]?.headers["range"]).toBe("0-9999");

    pending[0]?.respond(batch(1, 10_000, 30_000));
    await waitFor(() => {
      expect(indicator()).toBeNull();
    });
    expect(saved.map((file) => file.name)).toEqual([
      "actor-limit-2500000-range-0-10000-header.csv",
    ]);
    expect((await savedIds(saved[0]))[0]).toBe(1);

    // The window did move on, and the next press saves that batch.
    const second = await downloadBatch(batch(10_001, 20_000, 30_000));
    expect(second.headers["range"]).toBe("10000-19999");
    expect(saved[1]?.name).toBe(
      "actor-limit-2500000-range-10000-20000-header.csv"
    );
    expect((await savedIds(saved[1]))[0]).toBe(10_001);
  });

  it("saves in the format that was chosen when Download was pressed", async () => {
    holdRequests();
    renderPane();
    choose("Batch download");
    press("Download");
    choose("JSON File");
    choose("Include table headers");
    await waitFor(() => {
      expect(pending).toHaveLength(1);
    });
    pending[0]?.respond(batch(1, 2, 2));

    await waitFor(() => {
      expect(saved).toHaveLength(1);
    });
    expect(saved[0]?.name).toMatch(/-header\.csv$/);
    expect(await readBlob(saved[0]?.blob ?? new Blob())).toBe(
      '"actor_id","first_name","last_name"\n1,,\n2,,'
    );
  });

  /**
   * Rows that are already on screen are saved before a person can press twice, so the
   * button is not disabled any more when the second press of a double click arrives.
   */
  it("takes a double click for one press", async () => {
    renderPane();
    const button = screen.getByRole("button", { name: "Download" });
    fireEvent.click(button, { detail: 1 });
    await waitFor(() => {
      expect(saved).toHaveLength(1);
      expect(indicator()).toBeNull();
    });
    fireEvent.click(button, { detail: 2 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(saved).toHaveLength(1);
  });

  it("does not let Copy end the download it was pressed during", async () => {
    holdRequests();
    renderPane();
    choose("Batch download");
    choose("JSON File");
    press("Download");
    press("Copy");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(indicator()).not.toBeNull();
    expect(writeText).not.toHaveBeenCalled();

    pending[0]?.respond(batch(1, 2, 2));
    await waitFor(() => {
      expect(saved).toHaveLength(1);
    });
    press("Copy");
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });
  });
});

/**
 * The page is drawn before the database has answered, and the answer changes `url`, which
 * starts the batch window and the file name again. What was pressed before that was lost.
 */
describe("before the table has loaded", () => {
  /** Whether it can be used. Download and Copy say so in `aria-disabled`. */
  const usable = (control: HTMLElement): boolean =>
    !control.hasAttribute("disabled") &&
    control.getAttribute("aria-disabled") !== "true";
  const button = (name: string): HTMLElement =>
    screen.getByRole("button", { name });

  it("offers nothing that the columns would undo when they arrive", () => {
    const update = renderPane({ url: "", ready: false });
    choose("Batch download");

    expect(usable(button("Next batch"))).toBe(false);
    expect(usable(button("Previous batch"))).toBe(false);
    expect(usable(screen.getByRole("textbox", { name: /File name/ }))).toBe(
      false
    );
    press("Download");
    expect(indicator()).toBeNull();
    expect(saved).toHaveLength(0);

    update({ ready: true });
    expect(usable(button("Next batch"))).toBe(true);
    expect(usable(button("Previous batch"))).toBe(true);
    expect(usable(screen.getByRole("textbox", { name: /File name/ }))).toBe(
      true
    );
    expect(usable(button("Download"))).toBe(true);
  });

  it("does not save the rows on screen before there are any", async () => {
    const update = renderPane({ data: [], rowsLoaded: false });
    expect(usable(button("Download"))).toBe(false);
    press("Download");
    expect(indicator()).toBeNull();
    expect(saved).toHaveLength(0);

    update({ rowsLoaded: true });
    press("Download");
    await waitFor(() => {
      expect(saved).toHaveLength(1);
    });
    expect(await readBlob(saved[0]?.blob ?? new Blob())).toContain("PENELOPE");
  });

  it("does not copy them either", async () => {
    const update = renderPane({ data: [], rowsLoaded: false });
    choose("JSON File");
    expect(usable(button("Copy"))).toBe(false);
    press("Copy");
    expect(writeText).not.toHaveBeenCalled();

    update({ rowsLoaded: true });
    press("Copy");
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });
    expect(writeText.mock.calls[0]?.[0]).toContain("PENELOPE");
  });

  it("lets a batch go while the rows on screen are still loading", async () => {
    holdRequests();
    renderPane({ data: [], rowsLoaded: false });
    choose("Batch download");

    await downloadBatch(batch(1, 3, 3));
    expect(await savedIds(saved[0])).toEqual([1, 2, 3]);
  });
});

describe("Copy", () => {
  it("hands the clipboard the document and says so", async () => {
    renderPane();
    choose("JSON File");
    press("Copy");

    await waitFor(() => {
      expect(message()).toBe("Copied!");
    });
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(JSON.stringify(ACTORS));
    expect(indicator()).toBeNull();
  });

  it("says so when the clipboard refuses", async () => {
    writeText.mockImplementation(() =>
      Promise.reject(
        new DOMException("Write permission denied.", "NotAllowedError")
      )
    );
    renderPane();
    choose("JSON File");
    press("Copy");

    await waitFor(() => {
      expect(message()).toBe("Error copying data ...");
    });
    expect(indicator()).toBeNull();
  });

  /**
   * The one path where the work throws *synchronously*: `textFromChunks` drains the
   * generator before anything is awaited. It has to arrive at the same `catch` as a
   * rejection does.
   */
  it("reports an export that throws before anything is awaited", async () => {
    renderPane(UNWRITABLE);
    choose("XML File");
    press("Copy");

    await waitFor(() => {
      expect(message()).toMatch(/cannot be an XML element name/);
    });
    expect(writeText).not.toHaveBeenCalled();
    expect(indicator()).toBeNull();
  });
});

const nameField = (): string =>
  screen.getByRole<HTMLInputElement>("textbox", { name: /File name/ }).value;

/** The value of the format that is selected, whether or not its button is visible. */
const formatChosen = (): string | undefined =>
  screen
    .getAllByRole<HTMLInputElement>("radio", { hidden: true })
    .find((radio) => radio.checked)?.value;

/** The line that says which rows the batch covers. */
const batchWindow = (): string | null =>
  screen.getByText(/ to .* of .* rows$/).textContent;

describe("the batch window", () => {
  /** The pane with 10K batches of a table that has `totalRows` rows, says the grid. */
  function renderBatches(
    totalRows: number | null,
    totalIsEstimate: boolean
  ): (next: Partial<DownloadsProps>) => void {
    holdRequests();
    const show = renderPane({ totalRows, totalIsEstimate });
    choose("Batch download");
    press("10K");
    return show;
  }

  const lastIds = async (): Promise<Array<number | undefined>> => {
    const ids = await savedIds(saved.at(-1));
    return [ids[0], ids.at(-1)];
  };

  it("ends at the last row when the total is a multiple of the batch size", async () => {
    renderBatches(20_000, false);
    expect(batchWindow()).toBe("0 to 10,000 of 20,000 rows");
    press("Next batch");
    expect(batchWindow()).toBe("10,000 to 20,000 of 20,000 rows");
    press("Next batch");
    expect(batchWindow()).toBe("10,000 to 20,000 of 20,000 rows");

    const request = await downloadBatch(batch(10_001, 20_000, 20_000));
    expect(request.headers["range"]).toBe("10000-19999");
    expect(await lastIds()).toEqual([10_001, 20_000]);

    press("Previous batch");
    expect(batchWindow()).toBe("0 to 10,000 of 20,000 rows");
    press("Previous batch");
    expect(batchWindow()).toBe("0 to 10,000 of 20,000 rows");
  });

  it("steps back from a short last batch in whole batches", () => {
    renderBatches(25_500, false);
    press("Next batch");
    press("Next batch");
    expect(batchWindow()).toBe("20,000 to 25,500 of 25,500 rows");
    press("Previous batch");
    expect(batchWindow()).toBe("10,000 to 20,000 of 25,500 rows");
  });

  it("has nowhere to go when nothing matches, and still saves the header", async () => {
    renderBatches(0, false);
    expect(batchWindow()).toBe("0 to 0 of 0 rows");
    press("Next batch");
    press("Previous batch");
    expect(batchWindow()).toBe("0 to 0 of 0 rows");

    await downloadBatch(
      new Response("[]", { headers: { "content-range": "*/0" } })
    );
    expect(message()).toBeNull();
    expect(saved[0]?.name).toBe("actor-limit-2500000-range-0-0-header.csv");
    expect(await readBlob(saved[0]?.blob ?? new Blob())).toBe(
      '"actor_id","first_name","last_name"'
    );
  });

  it.each<[string, Partial<DownloadsProps>]>([
    ["table", { table: "film", url: `${API_URL}/film?limit=10` }],
    ["query", { url: `${API_URL}/actor?and=(actor_id.gt.5)&limit=10` }],
  ])("starts again when the %s changes", async (_, next) => {
    const show = renderBatches(40_000, false);
    press("Next batch");
    press("Next batch");
    expect(batchWindow()).toBe("20,000 to 30,000 of 40,000 rows");

    // Fewer rows than the window that was left behind, and then as many.
    show({ ...next, totalRows: 1000, totalIsEstimate: false });
    expect(batchWindow()).toBe("0 to 1,000 of 1,000 rows");
    show({ ...next, totalRows: 90_000, totalIsEstimate: false });
    expect(batchWindow()).toBe("0 to 10,000 of 90,000 rows");
    const request = await downloadBatch(batch(1, 10_000, 90_000));
    expect(request.headers["range"]).toBe("0-9999");

    show({ totalRows: 40_000, totalIsEstimate: false });
    expect(batchWindow()).toBe("0 to 10,000 of 40,000 rows");
  });

  it("stays where it is when the same query is read again", () => {
    const show = renderBatches(40_000, false);
    press("Next batch");
    show({ totalRows: null });
    show({ totalRows: 40_001, totalIsEstimate: false, data: [...ACTORS] });
    expect(batchWindow()).toBe("10,000 to 20,000 of 40,001 rows");
  });

  /** 31,000 rows, and a planner that thinks there are 30,500. */
  it("fetches every row when the estimate is too low", async () => {
    renderBatches(30_500, true);
    expect(batchWindow()).toBe("0 to 10,000 of ~30,500 rows");
    press("Next batch");
    press("Next batch");
    press("Next batch");
    expect(batchWindow()).toBe("30,000 to 40,000 of ~30,500 rows");

    const request = await downloadBatch(batch(30_001, 31_000, 31_000));
    expect(request.headers["range"]).toBe("30000-39999");
    expect(await lastIds()).toEqual([30_001, 31_000]);
    // The name says what is in the file, and the pane has a real total from now on.
    const name = "actor-limit-2500000-range-30000-31000-header.csv";
    expect(saved[0]?.name).toBe(name);
    expect(nameField()).toBe(name);
    expect(batchWindow()).toBe("30,000 to 31,000 of 31,000 rows");
    expect(message()).toBeNull();
  });

  it("reaches batches that the estimate says are not there", async () => {
    renderBatches(9000, true);
    await downloadBatch(batch(1, 10_000, 15_000));
    expect(batchWindow()).toBe("0 to 10,000 of 15,000 rows");
    press("Next batch");
    expect(batchWindow()).toBe("10,000 to 15,000 of 15,000 rows");
    await downloadBatch(batch(10_001, 15_000, 15_000));
    expect(await lastIds()).toEqual([10_001, 15_000]);
  });

  it("goes back to the last batch when the estimate is too high", async () => {
    renderBatches(35_000, true);
    press("Next batch");
    press("Next batch");
    press("Next batch");
    await downloadBatch(pastTheEnd(20_000));

    expect(saved).toHaveLength(0);
    expect(message()).toBe(
      "Nothing was saved, because this batch starts after the last row. actor has 20,000 matching rows, so its last batch is 10,000 to 20,000."
    );
    expect(batchWindow()).toBe("10,000 to 20,000 of 20,000 rows");

    const request = await downloadBatch(batch(10_001, 20_000, 20_000));
    expect(request.headers["range"]).toBe("10000-19999");
    expect(await lastIds()).toEqual([10_001, 20_000]);
  });

  it("forgets the total a batch reported when the grid reads the rows again", async () => {
    const show = renderBatches(30_500, true);
    await downloadBatch(batch(1, 10_000, 31_000));
    expect(batchWindow()).toBe("0 to 10,000 of 31,000 rows");
    show({ totalRows: 31_007, totalIsEstimate: false });
    expect(batchWindow()).toBe("0 to 10,000 of 31,007 rows");
  });

  it("does not take the total of a table that was left during the download", async () => {
    const show = renderBatches(30_500, true);
    press("Download");
    await waitFor(() => {
      expect(pending).toHaveLength(1);
    });
    show({
      table: "film",
      url: `${API_URL}/film?limit=10`,
      totalRows: 1000,
      totalIsEstimate: true,
    });
    pending[0]?.respond(batch(1, 10_000, 31_000));
    await waitFor(() => {
      expect(saved).toHaveLength(1);
      expect(indicator()).toBeNull();
    });
    expect(saved[0]?.name).toMatch(/^actor-.*-range-0-10000-/);
    expect(batchWindow()).toBe("0 to 10,000 of ~1,000 rows");
  });

  it("raises the row limit of the query, and leaves a value that looks like one alone", async () => {
    const show = renderBatches(30_000, false);
    const filter = 'and=(title.eq."limit=5",title.neq."&limit=6")';
    show({
      url: `${API_URL}/film?${filter}&limit=10`,
      totalRows: 3_000_000,
      totalIsEstimate: false,
    });
    const first = await downloadBatch(batch(1, 10_000, 3_000_000));
    expect(first.url).toBe(`${API_URL}/film?${filter}&limit=2500000`);
  });

  /** A `Range` past the `limit` in the address is an error, however many rows there are. */
  it("raises it further for a batch that lies beyond it", async () => {
    renderBatches(3_000_000, false);
    press("250K");
    for (let step = 0; step < 10; step += 1) {
      press("Next batch");
    }
    expect(batchWindow()).toBe("2,500,000 to 2,750,000 of 3,000,000 rows");
    const request = await downloadBatch(batch(2_500_001, 2_500_002, 3_000_000));
    expect(request.url).toBe(`${API_URL}/actor?limit=2750000`);
    expect(request.headers["range"]).toBe("2500000-2749999");
  });
});

/**
 * FASTA needs a sequence column, and `config.json` names `seq` as one. Without it the pane
 * used to stay on a format that was not on offer any more, and saved the text `undefined`
 * for every sequence.
 */
describe("FASTA", () => {
  const GENES: Partial<DownloadsProps> = {
    table: "gene",
    columns: ["gene_id", "seq"],
    data: [{ gene_id: 1, seq: "ACGT" }],
    url: `${API_URL}/gene?limit=10`,
  };
  const FASTA_NOTE = "Note: FASTA header is composed from visible columns";

  it("saves the sequence column", async () => {
    renderPane(GENES);
    choose("FASTA File");
    expect(screen.getByText(FASTA_NOTE)).toBeDefined();
    press("Download");
    await waitFor(() => {
      expect(saved).toHaveLength(1);
    });
    expect(saved[0]?.name).toBe("gene-limit-10.fasta");
    expect(await readBlob(saved[0]?.blob ?? new Blob())).toBe(">1\nACGT\n");
  });

  it.each<[string, Partial<DownloadsProps>, string, string]>([
    [
      "the sequence column is hidden",
      { ...GENES, columns: ["gene_id"] },
      "gene-limit-10-header.csv",
      '"gene_id"\n1',
    ],
    [
      "a table without one is selected",
      {},
      "actor-limit-10-header.csv",
      '"actor_id","first_name","last_name"\n1,"PENELOPE","GUINESS"\n2,"NICK",',
    ],
  ])("goes back to the default format when %s", async (_, next, name, text) => {
    const show = renderPane(GENES);
    choose("FASTA File");
    fireEvent.change(screen.getByRole("textbox", { name: /File name/ }), {
      target: { value: "genes.fasta" },
    });

    show(next);

    expect(formatChosen()).toBe("delimited");
    expect(screen.queryByText(FASTA_NOTE)).toBeNull();
    expect(nameField()).toBe(name);
    press("Download");
    await waitFor(() => {
      expect(saved).toHaveLength(1);
    });
    expect(saved[0]?.name).toBe(name);
    expect(await readBlob(saved[0]?.blob ?? new Blob())).toBe(text);

    // And it does not come back by itself with the column.
    show(GENES);
    expect(formatChosen()).toBe("delimited");
  });
});

/** The column the picker names. */
const columnPicked = (): string | null | undefined =>
  screen.getByText("Choose a column").nextElementSibling?.textContent;

function pick(column: string): void {
  fireEvent.click(screen.getByText("Choose a column"));
  fireEvent.click(screen.getByRole("menuitem", { name: column }));
}

describe("the column picker", () => {
  /**
   * Its name is the text on it, not an `aria-label`: a label replaces the text inside a
   * button, so the chosen column was on the screen and nowhere in the name. axe-core's
   * `label-content-name-mismatch` is what found it, and `e2e/a11y.spec.ts` never puts the
   * pane in this state, so it is pinned here.
   */
  it("is named after the column it will copy", () => {
    renderPane();
    choose("Copy single column values");
    expect(
      screen.getByRole("button", { name: "Choose a column actor_id" })
    ).toBeDefined();

    press("Choose a column actor_id");
    fireEvent.click(screen.getByRole("menuitem", { name: "last_name" }));
    expect(
      screen.getByRole("button", {
        name: "Choose a column last_name",
        hidden: true,
      })
    ).toBeDefined();
  });

  /** It used to remember a position, and hiding an earlier column moved it to the next one. */
  it("keeps the chosen column when an earlier one is hidden", async () => {
    const show = renderPane();
    choose("Copy single column values");
    pick("first_name");

    show({ columns: ["first_name", "last_name"] });

    expect(columnPicked()).toBe("first_name");
    press("Copy");
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith("PENELOPE,NICK");
    });
  });

  it("goes back to the first column when the chosen one is hidden, and stays there", () => {
    const show = renderPane();
    choose("Copy single column values");
    pick("first_name");

    show({ columns: ["actor_id", "last_name"] });
    expect(columnPicked()).toBe("actor_id");

    show({});
    expect(columnPicked()).toBe("actor_id");
  });

  it("goes back to the first column in a table that does not have the chosen one", () => {
    const show = renderPane();
    choose("Copy single column values");
    pick("first_name");

    show({ table: "film", columns: ["film_id", "title", "description"] });
    expect(columnPicked()).toBe("film_id");

    // Coming back does not bring the choice back.
    show({});
    expect(columnPicked()).toBe("actor_id");
  });

  it("keeps the chosen column in a table that has it too", () => {
    const show = renderPane();
    choose("Copy single column values");
    pick("first_name");

    show({
      table: "customer",
      columns: ["customer_id", "store_id", "first_name"],
    });
    expect(columnPicked()).toBe("first_name");
  });
});
