/**
 * Why a request failed -- as a closed set, not a string.
 *
 * `DbSchema.js` used to attach one `.catch` to each of its three requests and write a
 * fixed sentence into the snackbar from inside it. Every one of those sentences claimed
 * the endpoint was missing, so a server that was merely *down*, a role that was merely
 * *not allowed*, and a response that was merely a *different shape* all produced
 * "... function does not exist in database". That message is how the `primary_keys()`
 * permissions bug survived eight years: the app could not tell the four cases apart, so
 * it reported the wrong one with total confidence.
 *
 * The four states the batch-3 brief asks to be distinguishable map here as:
 *
 * | state                | representation                                    |
 * |----------------------|---------------------------------------------------|
 * | server unreachable   | `ApiFailure` kind `"unreachable"`                 |
 * | endpoint missing     | `ApiFailure` kind `"missing"` (HTTP 404)          |
 * | valid but **empty**  | a *successful* parse with zero elements           |
 * | malformed            | `ApiFailure` kind `"malformed"` (Zod rejected it) |
 *
 * "Valid but empty" is deliberately not a failure. `[]` is a correct answer to
 * `primary_keys()` on a database whose tables genuinely have no primary key, and the
 * caller -- not the transport -- is the only place that knows whether zero rows is worth
 * telling the user about.
 */

/** PostgREST's error body, once it has been parsed. Nothing in it is guaranteed. */
export interface PostgrestErrorBody {
  code: string | null;
  message: string | null;
  details: string | null;
  hint: string | null;
}

export type ApiFailure =
  /** No HTTP response at all: DNS, connection refused, TLS, CORS, offline. */
  | { kind: "unreachable"; url: string; detail: string }
  /** 404. For `/rpc/<name>` this really does mean the function is not installed. */
  | {
      kind: "missing";
      url: string;
      status: number;
      body: PostgrestErrorBody | null;
    }
  /** 401 / 403. The endpoint exists; this role may not call it. */
  | {
      kind: "unauthorized";
      url: string;
      status: number;
      body: PostgrestErrorBody | null;
    }
  /** Any other non-2xx. */
  | {
      kind: "http";
      url: string;
      status: number;
      body: PostgrestErrorBody | null;
      /** Verbatim `Content-Range`. A 416 says in it how many rows there really are. */
      contentRange: string | null;
    }
  /** 2xx, but the body is not the documented shape. This is the Zod verdict. */
  | { kind: "malformed"; url: string; detail: string }
  /** An `AbortController` cancelled it -- a user action, not an error. */
  | { kind: "aborted"; url: string };

/**
 * Thrown by every function in `client.ts`, so that TanStack Query, `await`/`catch` and
 * `.catch()` handlers all see the same thing.
 */
export class ApiError extends Error {
  readonly failure: ApiFailure;

  constructor(failure: ApiFailure) {
    super(summarize(failure));
    this.name = "ApiError";
    this.failure = failure;
  }
}

/** Narrows an unknown caught value to the failure that produced it, if any. */
export function failureOf(error: unknown): ApiFailure | null {
  return error instanceof ApiError ? error.failure : null;
}

export function isAborted(error: unknown): boolean {
  return failureOf(error)?.kind === "aborted";
}

/** A developer-facing one-liner. User-facing copy lives in `messages.ts`. */
function summarize(failure: ApiFailure): string {
  switch (failure.kind) {
    case "unreachable":
      return `Cannot reach ${failure.url}: ${failure.detail}`;
    case "missing":
      return `${failure.url} returned 404`;
    case "unauthorized":
      return `${failure.url} returned ${String(failure.status)} (not authorized)`;
    case "http":
      return `${failure.url} returned ${String(failure.status)}`;
    case "malformed":
      return `${failure.url} returned an unexpected shape: ${failure.detail}`;
    case "aborted":
      return `${failure.url} was cancelled`;
  }
}
