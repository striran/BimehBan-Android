# Backup manifest — settings render single-pass test correction

Created before updating the source-level regression assertion to match the final local-scope design.

Branch: performance/settings-render-opt-r1
Observed head: 9280161e3d8e98c3a934976991bf24ff1767afa7

## Original blob SHA
- tests/mobile-performance.test.cjs: 88b77640cbeb972da82b121e994ac7b0e0f1f0c4

## Scope
- Remove the obsolete assertion requiring a global export.
- Keep tests asserting that the decorator and nested layout execute once in their owning render closure.
- Restore the recorded blob SHA or reset to the observed head to roll back.
