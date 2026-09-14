---
batch: 3
name: Type the PostgREST boundary
phase: A — Foundation
status: planned
---

## Purpose

Every `any` in this codebase originates at the network boundary. `JSON.parse` is typed as
returning `any` in TypeScript's own lib definitions, so `noImplicitAny` does not catch it —
which is precisely why batch 2 chose type-aware linting over Biome's syntactic checks.

`src/utils/library.ts:6` is the clearest case: `getValueFromConfig` has no return type and
wraps `JSON.parse(JSON.stringify(file))`, spreading `any` through the whole application from
a single function.

This batch is deliberately placed before the React and MUI upgrades because it is
view-agnostic. Fetching, validating, and typing the PostgREST contract will not be rewritten
by a rendering change, so doing it first avoids doing it twice.

## Planned work

- Zod schemas for every PostgREST response: `/rpc/login`, `/rpc/foreign_keys`,
  `/rpc/primary_keys`, the OpenAPI root document, and table rows.
- A single typed client module replacing scattered `axios` calls, with `AbortController` in
  place of `axios-cancel`; TanStack Query layered on top.
- Convert the files this touches to TypeScript: `Auth.js`, `DbSchema.js`, and parts of
  `RightPane.js`.

## Three real bugs to fix

1. **`Auth.js:84-98`** — the login response is never validated. A missing or malformed
   `tokenExpiry` falls through to `expiry >= 0 ? expiry : Date.now() + 60*60*1000`, silently
   granting a one-hour session instead of reporting a failed login.
2. **`DbSchema.js:492`** — `JSON.stringify(response.data[0]["primary_keys"])` throws a
   `TypeError` when the array is empty, and the catch reports "Primary keys function does not
   exist in database" — an error about installation for what is really a permissions or
   empty-result condition. This is the misleading message that hid the bug fixed in batch 1.
3. **`DataTable.js:563`** — `dangerouslySetInnerHTML` renders raw cell values from the
   database straight into the DOM. Any row containing markup is an XSS sink.

## Testing proof

_Pending._
