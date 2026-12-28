# Dashboard render optimization rollback checkpoint

- Working branch: `performance/dashboard-render-opt-r1`
- Backup branch: `backup/perf-dashboard-before-r1`
- Baseline commit: `5f04fa57ac5d6b02f703272152a2a57d448e31e1`
- Baseline app HTML blob: `5e5e3ca8b2348cf9babe578e2ec91e92a6182eb8`
- Baseline service-worker blob: `63800600fb0f1be25c778a5d198ab080951ec0c7`
- Scope: render-scoped dashboard analytics cache and conditional dashboard section ordering.
- Explicitly out of scope: Firebase sync-v3 modules, business records, customer/policy data, dashboard styles, charts, and visual effects.
- Rollback: restore the baseline commit by resetting the working branch to `5f04fa57ac5d6b02f703272152a2a57d448e31e1`, or use the unchanged backup branch as the source of the original files.
- Release rule: do not merge or publish until validation and explicit user approval.
