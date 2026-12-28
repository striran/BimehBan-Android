# Backup manifest — exact click-handler source test

Created before tightening the settings click-handler source assertion.

Branch: performance/settings-render-opt-r1
Observed head: 13e789534d615c3222e6860b8aa6cb4bb904af07

## Original blob SHA
- tests/mobile-performance.test.cjs: 9b32658105b3d06018958916179184f8e750da79

## Scope
- Refine the source-level test to isolate the settings click-handler block, without treating the one legitimate post-render call as a click-handler call.
- No application source or data is modified by this checkpoint.
- Restore the recorded blob SHA or reset to the observed head to roll back.
