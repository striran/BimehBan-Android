# Backup manifest — assistant top-bar placement r1

Created before editing source files.

Base commit: ee16ec8876a88fefec282d3565a03687a6d28e0b
Working branch: ui/assistant-topbar-r1

## Original source blob SHAs

| File | Original blob SHA |
|---|---|
| docs/ai-health-center.js | eeb25c92931ee88bbb479ef1b600840569aff00e |
| docs/index.html | db2d6cfa0edafe45c7af36483172a53641767061 |
| docs/service-worker.js | 9529b5aee674fff48061335ce2564d9542d0ffea |
| tests/performance-diagnostics-browser.cjs | 0d04bb4af0b5d1693d7818b4a662df40cb37d7c7 |

## Scope and rollback

- Only the assistant launcher placement/styling, its asset version, service-worker cache version, and browser regression coverage are changed.
- Firebase sync code and data, customer/policy/financial data, main app styles, top-bar theme toggle behavior, and assistant modal behavior are not changed.
- Restore points are the listed blobs at the base commit.

## Updated cache assets

| File | Original blob SHA |
|---|---|
| docs/ai-health-center.js | eeb25c92931ee88bbb479ef1b600840569aff00e |
| docs/index.html | db2d6cfa0edafe45c7af36483172a53641767061 |
| docs/service-worker.js | 9529b5aee674fff48061335ce2564d9542d0ffea |
| tests/performance-diagnostics-browser.cjs | 0d04bb4af0b5d1693d7818b4a662df40cb37d7c7 |

## Test expectation update rollback points

| File | Original blob SHA |
|---|---|
| tests/ai-center-findings.test.cjs | 80585a2d58e01dbb3118ac2af03385d4a9ba0fae |
| tests/ai-center-settings.test.cjs | a7a3ca07c8c3fe9c99a6b5c1a429b64e9c0bf6b7 |
| tests/performance-diagnostics.test.cjs | a70dd7b6571ee55ce383b5f56566bda09cf42dcd |
