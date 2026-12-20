# Incremental Firebase sync v3 — engineering notes

## Status
This branch contains an isolated record-version/merge core and a Firebase REST/SSE transport prototype. It is not wired into the live application and must not be deployed as a sync replacement yet. The current `/bimehban/shared/state` protocol remains authoritative until the migration and three-device rollout are tested.

## Target layout
The proposed v3 tree is a sibling of the legacy state node:
- `/bimehban/shared/v3/meta` — schema and migration marker
- `/bimehban/shared/v3/records/{collection}/{recordId}` — one versioned record per node
- `/bimehban/shared/v3/order/{collection}` — stable array order, updated only when order changes
- `/bimehban/shared/v3/settings/{settingKey}` — one setting per node
- `/bimehban/shared/v3/maps/{mapName}/{key}` — individual logo/tint entries
- `/bimehban/shared/v3/tombstones/{collection}/{recordId}` — versioned deletions

Each record envelope is either `{version:{clock,device},deleted:false,value:{...}}` or `{version:{clock,device},deleted:true}`. Logical clocks advance beyond every observed version. Device ID is a stable random identifier stored locally. Equal-clock concurrent writes resolve deterministically by device ID; a deletion wins an otherwise exact tie. Tombstones must not be time-pruned without a confirmed snapshot/acknowledgement protocol.

## Migration and compatibility requirements
1. First v3 activation must read and validate the legacy snapshot without modifying it.
2. Seed v3 with a conditional, idempotent migration marker. If v3 already exists, never seed over it.
3. Keep the legacy state untouched during dry-run and initial migration.
4. New clients must not silently overwrite v3 from a stale legacy snapshot.
5. Existing clients only understand the legacy root. They cannot see v3-only writes. Therefore all three devices must be upgraded and confirmed on the new protocol before v3 becomes authoritative, or a separately tested compatibility bridge must be provided.
6. On any malformed record, permission failure, network loss, or migration conflict, preserve local data and stop; never auto-adopt or clear either store.
7. Settings, custom ordering, maps, file/image records, and deletions require explicit handling; no collection may be silently omitted.

## Required Firebase Rules addition
Do not apply until the v3 client and migration tests are complete. Preserve the existing legacy rule and add only this sibling path, using the same single authorized UID:

```json
"v3": {
  ".read": "auth != null && auth.uid === 'zmQxrCA4zYRpo70HfcmSrH9Gtpk2'",
  ".write": "auth != null && auth.uid === 'zmQxrCA4zYRpo70HfcmSrH9Gtpk2'"
}
```

This fragment belongs inside `bimehban.shared` alongside `state`; it is not a complete replacement for the existing rules document. Never set read/write to true.

## Required test gates before release
- Unit tests for deterministic merge, delete tombstones, restore-after-delete, idempotency, ordering, malformed data, and stale clients.
- Transport tests for REST ETags/412 conflicts, SSE initial snapshots, patch events, auth revocation, disconnect/reconnect, and byte accounting.
- Migration tests using representative synthetic state, including images and all eight current collections.
- Race tests with two simulated devices editing/deleting the same record.
- Browser tests for offline queueing, token refresh, app background/resume, service-worker update, and no duplicate writes.
- Compare measured bytes against current full-state protocol for no-op, one-record edit, one-record delete, and image edit.
- Do not switch production or ask the user to change Firebase Rules until these gates pass.