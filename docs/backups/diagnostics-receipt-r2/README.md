# Backup manifest — diagnostics receipt/deduplication r2

Created before editing any application or Edge Function source.

Base: main at commit a0a82b67bde233d8385742d2dbea3fd5de3f2c11.
Working branch: diagnostics/receipt-dedupe-r2

## Original blob SHAs (restore points)

| File | Original blob SHA |
|---|---|
| docs/performance-diagnostics.js | 5ab54c054848a6eba8d861607078f07d819e195e |
| supabase/functions/receive-performance-report/index.ts | f3fff17f5a3ce10a2ad9f17dacf7d19d6276c9a8 |
| tests/performance-diagnostics.test.cjs | ddfcf7731dc8795550cc465d0382c51f552f6458 |
| tests/performance-diagnostics-browser.cjs | 3c0274eea42c73fde85f2891ba013e603cc7bfb9 |

These blob revisions remain recoverable from the base commit and provide file-level rollback points.

## Scope protection

- No edits to Firebase synchronization assets (sync-v3-*) or sync settings.
- No edits to customer, policy, claims, or payment data.
- No redesign of the main application; only the diagnostics panel's own receipt-status presentation is in scope.
- Supabase schema and existing tables are not modified.
- Existing Edge Function endpoint, CORS origin, key handling, and verify_jwt=false behavior are preserved.

## Planned changes

1. Show persistent, accessible upload status inside the diagnostics panel.
2. Prevent repeat submissions in the browser and make server retries idempotent by diagnostic session ID.
3. Preserve the 1.1.0 diagnostic payload fields through the deployed receiver.
4. Add browser and source regression checks before merge/deployment.

| docs/index.html | 6e10d889d39249a692566c6d4c0eca5665da017c |
| docs/service-worker.js | c86fabd17bba383083978dfe5e95730d2fe5a92f |
