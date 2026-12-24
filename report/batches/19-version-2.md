---
batch: 19
name: Version 2.0.0 and its README
phase: E — Follow-up
status: complete
commits: 14bd85b
---

## Purpose

The README still described version 1. It sent readers to the abandoned `v2` branch and to a
PostgREST release from around 2018, and showed the 2019 interface. Nothing told an existing
installation what the upgrade would break.

## Work summary

- `package.json`: 1.2.0 is now 2.0.0.
- `README.md`: a section on upgrading from version 1, with the breaking changes and the steps. A
  reference for `config.json`, which the old README pointed to but never had. Setup now names
  PostgREST 16.3 and the order to run the scripts in.
- `docs/images/`: all nine screenshots taken again.

## Testing proof

Two breaking changes were found by running old settings through the new code:

```
"values": [1, 2]                                     databases listed: 0 (1 without it)
"values": {"a": "A"}                                 databases listed: 0
"operators": [equal, not_equal, greater, in, contains]     kept: in, contains
```

They are documented, not fixed. The README's example configuration passes the application's own
schema, and every link within the page has a target. The setup steps for a hand-installed
PostgreSQL and PostgREST were not run from start to finish.

```
pnpm install --frozen-lockfile, typecheck, lint, format:check     clean
pnpm test           352 passed
e2e-gate.sh         33 passed
```

The README's main picture, before and after:

![Before: the 2019 interface](assets/19-before-readme.png)

![After: version 2](assets/19-after-readme.png)
