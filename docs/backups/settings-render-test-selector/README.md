# Backup manifest — settings render test selector correction

Created before editing the source-level settings render regression test.

Branch: performance/settings-render-opt-r1
Current branch head observed: d0fc43c902d1fea0c4be20c9ef97cbd062ef5dce

## Original blob SHA

| File | Original blob SHA |
|---|---|
| tests/mobile-performance.test.cjs | 0b8649115477bcadeb89af4db252288a9cf39a0b |

## Scope and rollback
- This follow-up corrects the test's escaped selector literal to match the actual capture-phase settings click listener.
- No application runtime code, customer records, financial data, Firebase sync files, CSS or visual values are changed.
- Restore the listed original blob or reset the branch to the observed head to roll back.
