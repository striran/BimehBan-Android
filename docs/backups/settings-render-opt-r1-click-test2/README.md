# Backup manifest — settings click-handler assertion correction

Created before refining the source-level assertion for the settings click listener.

Branch: performance/settings-render-opt-r1
Original blob SHA:
- tests/mobile-performance.test.cjs: 80c30392c7c2b43733adc2a8bae9f026d09ddb98

Scope:
- Limit the assertion to the settings click listener, using its enclosing lifecycle block.
- Count literal helper-call tokens without regex escape ambiguity.
- Rollback by restoring the recorded blob SHA.
