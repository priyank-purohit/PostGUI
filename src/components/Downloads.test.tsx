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

function renderPane(overrides: Partial<DownloadsProps> = {}): void {
  render(<Downloads {...props} {...overrides} />);
}

function press(name: string): void {
  fireEvent.click(screen.getByRole("button", { name }));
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
    expect(saved[0]?.name).toBe(
      "actor-limit-2500000-range-0-100000-header.csv"
    );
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
});
