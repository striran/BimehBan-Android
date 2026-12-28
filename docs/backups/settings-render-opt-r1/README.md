# Backup manifest — settings render optimization r1

Created before source edits. This is a rollback-only checkpoint; no application data is included.

Base commit: 5d0b4e7c63bec4843b0fcd82f30e52191cb5c542
Working branch: performance/settings-render-opt-r1

## Original blob SHAs

| File | Original blob SHA |
|---|---|
| docs/index.html | 148c88f0cd1cb00326d1e26a93957de4be55e142 |
| docs/service-worker.js | 1cfda75cea68e9da6c4f2e3e97ec8d225240b8fd |
| tests/mobile-performance.test.cjs | 324f4614899e951e3974f63d7cd7a07044fe7caf |
| tests/performance-diagnostics-browser.cjs | 2ad464aac06651ba2b165625d5dff906a468d18c |

## Scope and rollback

- Move existing settings-panel decoration from detached HTML parsing to the live app DOM immediately after the app's single HTML insertion.
- Skip decorating the hidden legacy settings panels while the Settings landing page is active.
- Add source and browser regression coverage and bump only the service-worker cache for the new app shell.
- No CSS values, settings values, business records, Firebase sync modules, customer data, or policy data are modified.
- Restore the listed original file blobs or reset the branch to the base commit to roll back.

| tests/performance-diagnostics.test.cjs | 2d54b00f6c27729bc6f19799016521a327972fe5 |

| tests/sync-v3-browser-smoke.cjs | 845503e8153578f885b1ae2f04370b2fc77bc8c0 |
