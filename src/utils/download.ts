/**
 * Getting an export out of the page: to a file, or to the clipboard.
 *
 * This is deliberately separate from `exportFormats.ts`. That module decides what the
 * bytes are and is pure, testable and environment-free; this one is the three browser
 * APIs that do something with them -- `ReadableStream`, `URL.createObjectURL` and
 * `navigator.clipboard` -- and is verified in a browser rather than in jsdom, which
 * implements none of the three faithfully.
 *
 * It replaces two 2019 dependencies:
 *
 * - **`downloadjs` 1.4.7**, 4.6 kB of feature detection for `msSaveBlob`, `webkitURL`,
 *   data-URI fallbacks and a same-origin XHR path for URL arguments. Every branch of it
 *   except the anchor-with-`download` one has been dead in every browser this project
 *   supports for years, and it took a *string*, so it copied the whole document into a
 *   `Blob` itself -- which is exactly what `blobFromChunks` exists to avoid.
 * - **`react-copy-to-clipboard` 5.0.2**, which was declared in `package.json` and
 *   imported by nothing. The clipboard write that actually shipped was
 *   `document.execCommand("copy")` behind a `document.oncopy` handler, in
 *   `Downloads.js` and `HistoryPane.tsx`.
 */

/**
 * Pulls a generator of strings into a `Blob` one chunk at a time.
 *
 * The point is what is *not* held. `new Blob(Array.from(chunks))` would work and is
 * shorter, but it keeps every chunk alive in a JavaScript array until the constructor
 * runs; `json2csv.parse(rows)` was worse still, holding the entire document as one
 * string before `downloadjs` copied it. Here the stream is pulled on demand, so the
 * generator produces one row, the encoder turns it into bytes, the browser appends them
 * to the blob's backing store -- which it is free to spill to disk -- and the string
 * becomes garbage before the next row is asked for. Peak JavaScript memory is one row,
 * whether the export is 10 rows or 250,000.
 *
 * The `Content-Type` header rather than a second `new Blob([blob], { type })`: a
 * `Response`'s blob takes its type from the header, and wrapping would copy the whole
 * document a second time to set a string.
 *
 * **`failure` is not defensive bookkeeping, it is the only way the real error survives.**
 * A generator that throws mid-stream -- `xmlChunks` does, for a column name that cannot
 * be an XML element -- errors the stream, and a `Response` whose body errored rejects
 * `.blob()` with a flat `TypeError: Failed to fetch`. The original is gone by then, so
 * it is kept on the side and rethrown, and `Downloads.tsx` gets a message worth showing.
 * Measured: without this the downloads pane reported "Failed to fetch" for
 * `customer_list`, whose `zip code` column has a space in it.
 */
export async function blobFromChunks(
  chunks: Iterable<string>,
  type: string,
): Promise<Blob> {
  const encoder = new TextEncoder();
  const iterator = chunks[Symbol.iterator]();
  let failure: unknown = null;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      let next: IteratorResult<string>;
      try {
        next = iterator.next();
      } catch (error) {
        failure = error;
        controller.error(error);
        return;
      }
      if (next.done === true) {
        controller.close();
        return;
      }
      controller.enqueue(encoder.encode(next.value));
    },
  });
  try {
    return await new Response(stream, {
      headers: { "Content-Type": type },
    }).blob();
  } catch (error) {
    throw failure ?? error;
  }
}

/** The same chunks as one string, for the clipboard -- which has no streaming form. */
export function textFromChunks(chunks: Iterable<string>): string {
  const parts: string[] = [];
  for (const chunk of chunks) {
    parts.push(chunk);
  }
  return parts.join("");
}

/**
 * Hands a blob to the browser as a download.
 *
 * `URL.revokeObjectURL` on a timer rather than immediately after `click()`: the click is
 * dispatched synchronously but the browser resolves the URL on its own schedule
 * afterwards, and revoking first cancels the download. A minute is long enough for any
 * size of blob to have been claimed and short enough that the memory is not held for the
 * life of the tab.
 */
export function saveBlob(blob: Blob, fileName: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = fileName;
  anchor.rel = "noopener";
  anchor.style.display = "none";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => {
    URL.revokeObjectURL(objectUrl);
  }, 60_000);
}

/**
 * `navigator.clipboard.writeText`, answering whether it worked rather than throwing.
 *
 * There is no `document.execCommand` fallback and that is the decision, not an
 * oversight: `execCommand` is deprecated, it is synchronous and therefore blocks on a
 * large copy, and the shape it was used in here -- assigning `document.oncopy`, calling
 * `execCommand("copy")`, then setting `document.oncopy = undefined` -- depends on the
 * page having a selection and returns `true` in browsers where nothing was copied.
 * `writeText` rejects instead, so a failure can be reported.
 *
 * No optional chaining on `navigator.clipboard`: the DOM types declare it always
 * present, so a guard would be flagged as an unnecessary condition. If it is missing at
 * runtime the member access throws inside the `async` function, which rejects, which the
 * `catch` already handles.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
