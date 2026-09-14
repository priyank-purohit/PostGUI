---
batch: 8
name: Export and downloads rewrite
phase: C — Features
status: planned
---

## Purpose

`src/components/Downloads.js` is the largest file in the repository at 1,233 lines. It
implements CSV, JSON, and XML export through three 2019 dependencies plus a hand-rolled Web
Worker and `dot` string templating — all of which now have browser-native or far smaller
replacements.

## Planned work

- Rewrite export generation; drop `json2csv`, `js2xmlparser`, and `dot`.
- Replace the hand-rolled `WebWorker.js` wrapper with a standard module worker, or remove the
  worker entirely if the payload no longer justifies it.
- Replace `react-copy-to-clipboard` with `navigator.clipboard`.
- Stream or chunk large exports rather than building whole documents in memory.

## Testing proof

_Pending._
