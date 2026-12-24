---
batch: 18
name: Typing into a filter from a link
phase: E — Follow-up
status: complete
commits: 377c24f
---

## Purpose

Open a query from a link, or go back to one, and edit a filter's value: the box lost the focus
after one key. Typing "180" left "1", and the rest went nowhere. It turned up while recording
the feature videos. Filters added by hand in the builder were not affected.

## Work summary

Saved queries are stored without ids, to keep links short. The query builder keys its rows by
id, and for a query without any it handed out new ones with the first change. New ids meant new
rows, so the box being typed into was replaced.

`src/components/QueryBuilderPane.tsx` now gives the query its ids before the builder sees it.
The builder sends the same ids back with each change, so the boxes stay. Links and the saved
history are unchanged: ids are still removed before a query is written down.

## Testing proof

Both new tests failed on the old code:

```
× keeps the same value box while a filter from a link is edited     (RightPane.test.tsx)
✘ a filter that came from a link, or from Back, can be typed into   (e2e/query.spec.ts)
    Expected: "180"
    Received: "1"
```

The unit test uses a filter inside a nested group. The browser test types with real key presses,
after opening a link and again after Back. The history pane opens a query through the same
address, and was not tested separately.

With the fix:

```
pnpm typecheck      clean
pnpm lint           clean
pnpm format:check   clean
pnpm test           Test Files  30 passed (30)    Tests  352 passed (352)
pnpm build          29 functions compiled, files refused: 0
                    initial 269.14 kB gzip (budget 275), total 483.01 kB (budget 490)
e2e-gate.sh         33 passed
e2e-gate.sh --repeat-each=5, the 10 tests whose names mention queries, links or Back:
                    50 passed
```

The same keys, "180" typed over "150" in a filter from a link, before and after:

![Before: the value reads 1](assets/18-before-typing.png)

![After: the value reads 180](assets/18-after-typing.png)
