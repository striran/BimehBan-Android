# Backup manifest — browser test for private settings decorator

Branch: performance/settings-render-opt-r1
Observed head: 8ecb5ba6a209c20e7ae39ba1dd349fc901aef2bb

Original blob SHA:
- tests/sync-v3-browser-smoke.cjs: 1c130516d97fed21d4d6feb46978aabd1589d843

Scope:
- Update the browser diagnostic and assertion to expect the settings decorator to remain private to its owning render closure.
- Continue asserting live creation of five Appearance control cards and the preview card.
- Restore the recorded blob SHA or reset to the observed head to roll back.
