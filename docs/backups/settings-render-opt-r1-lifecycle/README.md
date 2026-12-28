# Backup manifest — settings render lifecycle consolidation

Created before correcting the settings renderer scope and consolidating post-render work. This is a rollback-only checkpoint; no application data is included.

Branch: performance/settings-render-opt-r1
Observed head before this checkpoint: 5cddbcff9356a7abfb46f5124205a0eba0abf583

## Original blob SHAs

| File | Original blob SHA |
|---|---|
| docs/index.html | e4e1f0ffd5ad199bde69882ffd44b9b71daa524e |
| tests/sync-v3-browser-smoke.cjs | a5661c592eceaf108f7e54deab1712131d600ca8 |

## Scope
- Move the live settings panel decoration into the local render wrapper that owns both settings helpers.
- Remove inaccessible/cross-scope calls from the main renderer.
- Consolidate nested settings decoration to one post-render invocation instead of repeated DOM passes.
- Adjust/add tests to verify controls and single-pass behavior.
- Restore the original blob SHAs above or reset to the recorded branch head to roll back this follow-up.
