# Incremental Firebase sync v3 — engineering notes

## Status
This feature branch now includes the app adapter and a staged integration with the existing SPA, but activation remains gated by Firebase Rules and the explicit three-device rollout. The main branch and live Firebase database have not been switched. The current `/bimehban/shared/state` protocol remains authoritative until browser/device validation and the three-device migration are completed.

## Target layout
The proposed v3 tree is a sibling of the legacy state node. A separate `/bimehban/shared/v3Ready/devices/{deviceId}` registry is used only for the staged rollout gate:
- `/bimehban/shared/v3/meta` — schema and migration marker
- `/bimehban/shared/v3/records/{collection}/{recordId}` — one versioned record per node
- `/bimehban/shared/v3/order/{collection}` — stable array order, updated only when order changes
- `/bimehban/shared/v3/settings/{settingKey}` — one setting per node
- `/bimehban/shared/v3/maps/{mapName}/{key}` — individual logo/tint entries
- Deletions are retained as `deleted:true` envelopes at the original `/records/{collection}/{recordId}` path; imported legacy tombstones are also mirrored into those record nodes.

Each record envelope is either `{version:{clock,device},deleted:false,value:{...}}` or `{version:{clock,device},deleted:true}`. Logical clocks advance beyond every observed version. Device ID is a stable random identifier stored locally. Equal-clock concurrent writes resolve deterministically by device ID; a deletion wins an otherwise exact tie. Tombstones must not be time-pruned without a confirmed snapshot/acknowledgement protocol.

## Migration and compatibility requirements
1. First v3 activation must read and validate the legacy snapshot without modifying it.
2. Seed v3 with a conditional, idempotent migration marker. If v3 already exists, never seed over it.
3. Keep the legacy state untouched during dry-run and initial migration.
4. New clients must not silently overwrite v3 from a stale legacy snapshot.
5. Existing clients only understand the legacy root. They cannot see v3-only writes. The rollout gate requires exactly three registered v3-capable devices and all three must pause legacy writes before migration; the v3 marker is seeded only after that gate passes.
6. On any malformed record, permission failure, network loss, or migration conflict, preserve local data and stop; never auto-adopt or clear either store.
7. Settings, custom ordering, maps, file/image records, and deletions require explicit handling; no collection may be silently omitted.

## Required Firebase Rules addition
Do not apply until the v3 client and migration tests are complete. Preserve the existing legacy rule and add these two sibling paths, using the same single authorized UID:

```json
"v3Ready": {
  ".read": "auth != null && auth.uid === 'zmQxrCA4zYRpo70HfcmSrH9Gtpk2'",
  ".write": "auth != null && auth.uid === 'zmQxrCA4zYRpo70HfcmSrH9Gtpk2'"
},
"v3": {
  ".read": "auth != null && auth.uid === 'zmQxrCA4zYRpo70HfcmSrH9Gtpk2'",
  ".write": "auth != null && auth.uid === 'zmQxrCA4zYRpo70HfcmSrH9Gtpk2'"
}
```

This fragment belongs inside `bimehban.shared` alongside `state`; it is not a complete replacement for the existing rules document. Never set read/write to true.

## Implemented isolated safeguards
- The migration converter covers all eight record collections, per-collection order, explicit customer display order, settings, logos/tints, metadata, tombstones, nested policy/installment data, and file image payloads.
- Round-trip tests verify that legacy state is reconstructed without reordering customer storage or dropping custom order.
- Migration seeding is conditional on an empty v3 node and an ETag. A non-empty unmarked node is rejected. If another device wins the conditional write, the loser re-reads and adopts only a complete marked migration. The one-time seed is refused if the transformed snapshot exceeds 12 MB. Journal entries are retained for offline devices; safe server-side pruning after all devices acknowledge is not yet implemented. Once the marker exists, startup checks v3 first and avoids downloading the legacy full-state document again.
- Record envelopes may carry `baseVersion`. If an offline local edit and a remote edit both diverged from that base, the merge reports a conflict and does not upload either side automatically. Explicit local/remote resolution creates a new revision based on the remote version.
- The transport parser handles split chunks, EOF flush, and auth-revocation events. Bounded exponential reconnect/backoff and permanent stop on Firebase auth-revocation/cancel are implemented and covered by tests.
- A durable outbox coalesces repeated edits by record path, stores only path/version metadata (not duplicate image payloads), drains sequentially, and retains pending operations on conflict or unavailable local data.
- Stream event application supports collection snapshots, root patches, atomic per-record puts, settings, maps, and order. It refuses null child deletes and malformed/nested patches, preserves local records on empty snapshots, queues local-only records after initial snapshots, and reports offline edit conflicts instead of silently replacing local values.
- A session coordinator subscribes to per-device change journals using Firebase key-range cursors (three small streams for the three registered devices). Journal entries contain only a record path and logical version; the client fetches only the changed record. Reconnects resume after each device's persisted cursor rather than downloading the full v3 tree. The sender writes the record first and then an idempotent journal marker, so a failed journal write is retried from the durable outbox. A per-record sender uses ETag conditional writes, detects remote divergence, and treats already-committed retries as idempotent.
- A three-device rollout gate registers each v3-capable device and requires all three to pause legacy writes before migration. It blocks migration if fewer or more than three devices are registered, if app versions differ, or if SHA-256 fingerprints of the local data differ. Only the compact hash is stored in the readiness registry; customer data is not.
- Per-device IDs and logical clocks are persisted separately on each device. The app integration loads the v3 modules and guarded app adapter from `docs/index.html`; the adapter validates complete app state, applies it transactionally, and rolls back on application errors. The service worker pre-caches the adapter with the rest of the sync modules. When v3 is active, legacy Firebase sync and the older encrypted sync loop are suppressed. The latest GitHub Actions run passed 112 tests, including state round-trip, bootstrap shape, app adapter rollback, and PWA shell checks. A separate Chromium smoke test also confirms that the SPA, v3 modules, and rollout controls load without JavaScript errors. No live Firebase migration or production sync switch has occurred.

## Required test gates before release
- Unit tests for deterministic merge, delete tombstones, restore-after-delete, idempotency, ordering, malformed data, and stale clients.
- Transport tests for REST ETags/412 conflicts, SSE initial snapshots, patch events, auth revocation, disconnect/reconnect, and byte accounting.
- Migration tests using representative synthetic state, including images and all eight current collections.
- Race tests with two simulated devices editing/deleting the same record.
- Real browser/device tests remain: offline queueing, token refresh, app background/resume, service-worker update, and no duplicate writes across the three actual devices.\n- Measured byte benchmarks remain to be collected for no-op, one-record edit, one-record delete, and image edit against the live full-state protocol.\n- Add acknowledgement-based journal retention only after the offline-device and reconnect behavior is proven; until then, retain events rather than risk deleting changes needed by an offline device.
- Compare measured bytes against current full-state protocol for no-op, one-record edit, one-record delete, and image edit.
- Do not switch production or ask the user to change Firebase Rules until these gates pass.