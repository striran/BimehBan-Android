# Backup manifest — settings render single-pass cleanup

Created before the next cleanup of settings render orchestration. No application data is included.

Branch: performance/settings-render-opt-r1
Observed head: a13ed38241db8d47a7e739b1fb99f2a49011b819

## Original blob SHAs

| File | Original blob SHA |
|---|---|
| docs/index.html | 21dd70aeb7986c47503c39c6766802eb85a68419 |
| tests/mobile-performance.test.cjs | fe9c4bd83d69fa420383de7dc7481cb06a01dc15 |

## Scope
- Align the source-level regression test with the scoped render-helper bridge.
- Ensure settings decoration and nested-layout updates happen once in the render layer that owns those helpers.
- Remove extra post-render DOM passes from settings click handlers.
- Rollback by restoring the original blob SHAs or resetting to the recorded head.
