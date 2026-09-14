/**
 * The three browser APIs the export path leans on, checked where they exist.
 *
 * jsdom is not a browser and these tests know it: `ReadableStream`, `Response` and
 * `TextEncoder` come from node, `URL.createObjectURL` and `navigator.clipboard` do not
 * exist at all. So `saveBlob` is not tested here -- it is verified in a real browser in
 * `report/batches/08-exports.md`, which is the only place it can be -- and `copyText` is
 * tested for the two things that are environment-independent: that it answers rather
 * than throws, and that it hands the API exactly the string it was given.
 */
import { describe, expect, it, vi } from "vitest";

import { blobFromChunks, copyText, textFromChunks } from "./download";
import { ExportError, xmlChunks } from "./exportFormats";

/**
 * jsdom's `Blob` has `size`, `type` and `slice` and nothing else -- no `text()`, no
 * `arrayBuffer()` -- so reading one back goes through `FileReader`, which it does
 * implement. A real browser needs none of this; see the batch report.
 */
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

describe("blobFromChunks", () => {
  it("assembles the chunks in order, with the type it was given", async () => {
    const blob = await blobFromChunks(["a,b\n", "1,2\n", "3,4"], "text/csv");
    expect(blob.type).toBe("text/csv");
    expect(await readBlob(blob)).toBe("a,b\n1,2\n3,4");
  });

  it("measures the blob in UTF-8 bytes, not characters", async () => {
    const blob = await blobFromChunks(["café"], "text/plain");
    expect(blob.size).toBe(5);
  });

  it("pulls the generator lazily rather than draining it up front", async () => {
    const seen: number[] = [];
    function* counted(): Generator<string> {
      for (let i = 0; i < 4; i++) {
        seen.push(i);
        yield String(i);
      }
    }
    const blob = await blobFromChunks(counted(), "text/plain");
    expect(await readBlob(blob)).toBe("0123");
    expect(seen).toEqual([0, 1, 2, 3]);
  });

  /**
   * The reason `blobFromChunks` keeps the error on the side. A `Response` whose body
   * stream errors rejects with a bare `TypeError: Failed to fetch`, which is what the
   * downloads pane showed for `customer_list` -- a pagila view with a column called
   * `zip code` -- before this was written.
   */
  it("rethrows the generator's own error, not the stream's", async () => {
    await expect(
      blobFromChunks(
        xmlChunks([{ "zip code": "12345" }], "customer_list"),
        "application/xml"
      )
    ).rejects.toThrow(ExportError);
    await expect(
      blobFromChunks(
        xmlChunks([{ "zip code": "12345" }], "customer_list"),
        "application/xml"
      )
    ).rejects.toThrow(/cannot be an XML element name/);
  });
});

describe("textFromChunks", () => {
  it("joins with nothing between", () => {
    expect(textFromChunks(["a", "", "b"])).toBe("ab");
    expect(textFromChunks([])).toBe("");
  });
});

describe("copyText", () => {
  it("answers false instead of throwing when there is no clipboard", async () => {
    expect(await copyText("anything")).toBe(false);
  });

  it("hands the clipboard the string verbatim", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    try {
      expect(await copyText('a,"b c",null')).toBe(true);
      expect(writeText).toHaveBeenCalledWith('a,"b c",null');
    } finally {
      if (original === undefined) {
        // @ts-expect-error -- removing a property the DOM types say is always there
        delete navigator.clipboard;
      } else {
        Object.defineProperty(navigator, "clipboard", original);
      }
    }
  });

  it("answers false when the browser denies permission", async () => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: () =>
          Promise.reject(
            new DOMException("Write permission denied.", "NotAllowedError")
          ),
      },
    });
    try {
      expect(await copyText("x")).toBe(false);
    } finally {
      // @ts-expect-error -- removing a property the DOM types say is always there
      delete navigator.clipboard;
    }
  });
});
