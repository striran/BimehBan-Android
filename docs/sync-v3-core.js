(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.BBSyncV3Core = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  function json(v) {
    if(v===undefined||v===null)return 'null';
    if(Array.isArray(v))return '['+v.map(json).join(',')+']';
    if(typeof v!=='object')return JSON.stringify(v);
    return '{'+Object.keys(v).filter(function(key){return v[key]!==undefined;}).sort().map(function(key){return JSON.stringify(key)+':'+json(v[key]);}).join(',')+'}';
  }
  function clone(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }
  // These optional top-level arrays are populated by migrate() on some app
  // versions. Missing, null, and [] all represent the same empty default.
  function comparableValue(value) {
    if(!value||typeof value!=='object'||Array.isArray(value))return value;
    var copy=clone(value);
    // _u is an internal update marker, not business content (trackData hashes already exclude it).
    // Never let this marker alone create a cross-device content conflict.
    delete copy._u;
    ['fields','interactions','notesLog','installments'].forEach(function(key){
      if(copy[key]==null||(Array.isArray(copy[key])&&copy[key].length===0))delete copy[key];
    });
    return copy;
  }
  function sameContent(a,b) {
    if(!a||!b)return a===b;
    if(!!a.deleted!==!!b.deleted)return false;
    if(a.deleted===true)return true;
    return json(comparableValue(a.value))===json(comparableValue(b.value));
  }
  function versionOf(e) {
    var v = e && e.version || {};
    return { clock: Math.max(0, Number(v.clock) || Number(e && e.value && e.value._u) || 0),
      device: String(v.device || 'legacy'), deleted: !!(e && e.deleted) };
  }
  function compare(a, b) {
    var x = versionOf(a), y = versionOf(b);
    if (x.clock !== y.clock) return x.clock < y.clock ? -1 : 1;
    if (x.device !== y.device) return x.device < y.device ? -1 : 1;
    if (x.deleted !== y.deleted) return x.deleted ? 1 : -1;
    var ax = json(comparableValue(a && a.value)), by = json(comparableValue(b && b.value));
    return ax === by ? 0 : (ax < by ? -1 : 1);
  }
  function validEnvelope(e) {
    return !!e && typeof e === 'object' && e.version && Number.isFinite(Number(e.version.clock)) &&
      typeof e.version.device === 'string' && (!e.baseVersion || (Number.isSafeInteger(Number(e.baseVersion.clock)) && Number(e.baseVersion.clock)>=1 && typeof e.baseVersion.device==='string' && !!e.baseVersion.device)) && (e.deleted === true || (e.deleted === false && Object.prototype.hasOwnProperty.call(e,'value')));
  }
  function sameVersion(a,b) {
    return !!a&&!!b&&Number(a.clock)===Number(b.clock)&&String(a.device)===String(b.device);
  }
  function mergeMaps(local, remote) {
    local = local || {}; remote = remote || {};
    var merged = Object.create(null), toRemote = Object.create(null), toLocal = Object.create(null), conflicts = [], ids = Object.create(null);
    Object.keys(local).forEach(function (id) { ids[id] = 1; });
    Object.keys(remote).forEach(function (id) { ids[id] = 1; });
    Object.keys(ids).sort().forEach(function (id) {
      var l = local[id], r = remote[id];
      if (l && !validEnvelope(l)) throw new Error('Invalid local sync envelope: ' + id);
      if (r && !validEnvelope(r)) throw new Error('Invalid remote sync envelope: ' + id);
      if (!l) { merged[id] = clone(r); toLocal[id] = clone(r); return; }
      if (!r) { merged[id] = clone(l); toRemote[id] = clone(l); return; }
      var c = compare(l, r);
      var sameClock=Number(l.version.clock)===Number(r.version.clock);
      var sameDevice=String(l.version.device)===String(r.version.device);
      var sameRevision=sameClock&&sameDevice;
      var contentSame=sameContent(l,r),base = l.baseVersion;
      // A revision whose recorded base is exactly the other revision is a proven
      // descendant. Prefer that child even when its business content differs.
      var localDescendsRemote=sameVersion(l.baseVersion,r.version);
      var remoteDescendsLocal=sameVersion(r.baseVersion,l.version);
      if(!contentSame&&localDescendsRemote!==remoteDescendsLocal){
        if(localDescendsRemote){merged[id]=clone(l);toRemote[id]=clone(l);}
        else{merged[id]=clone(r);toLocal[id]=clone(r);}
        return;
      }
      // A single installation uses one persistent Lamport clock across its
      // records. When two different-clock branches from that same device share
      // the same base, the higher clock is the later local revision, not a
      // cross-device concurrency conflict. Equal-clock collisions remain guarded.
      if(!contentSame&&sameDevice&&!sameClock&&sameVersion(l.baseVersion,r.baseVersion)){
        if(c>0){merged[id]=clone(l);toRemote[id]=clone(l);}
        else{merged[id]=clone(r);toLocal[id]=clone(r);}
        return;
      }
      // Concurrent revisions from different devices can share a Lamport clock.
      // A device-id tie-break is useful for deterministic ordering, but it must
      // never silently decide between different business content (especially a
      // live record and a tombstone). Surface that case for an explicit choice.
      if (sameClock && !sameDevice && !contentSame) {
        merged[id]=clone(l);
        conflicts.push({id:id,local:clone(l),remote:clone(r),baseVersion:clone(base||r.baseVersion||null)});
        return;
      }
      if (sameRevision && c!==0 && !contentSame) {
        merged[id]=clone(l);
        conflicts.push({id:id,local:clone(l),remote:clone(r),baseVersion:clone(base||r.baseVersion||null)});
        return;
      }
      if (base && (Number(l.version.clock)!==Number(base.clock) || String(l.version.device)!==String(base.device)) && (Number(base.clock)!==Number(r.version.clock) || String(base.device)!==String(r.version.device)) && c!==0 && !contentSame) {
        merged[id] = clone(l);
        conflicts.push({id:id,local:clone(l),remote:clone(r),baseVersion:clone(base)});
        return;
      }
      if (c > 0) {
        merged[id] = clone(l);
        if(contentSame&&!sameRevision)merged[id].baseVersion=clone(r.version);
        toRemote[id] = clone(merged[id]);
      }
      else if (c < 0) {
        merged[id] = clone(r);
        if(contentSame&&!sameRevision)merged[id].baseVersion=clone(r.version);
        toLocal[id] = clone(merged[id]);
      }
      else merged[id] = clone(l);
    });
    return { records: merged, toRemote: toRemote, toLocal: toLocal, conflicts: conflicts };
  }
  function getDeviceId(storage, cryptoObject, key) {
    key = key || 'bb_sync_v3_device';
    if (!storage || typeof storage.getItem!=='function' || typeof storage.setItem!=='function') throw new Error('Persistent device storage is required.');
    var existing=storage.getItem(key);
    if (existing && /^[a-f0-9]{32}$/.test(existing)) return existing;
    if (!cryptoObject || typeof cryptoObject.getRandomValues!=='function') throw new Error('Secure random generator is unavailable.');
    var bytes=new Uint8Array(16), hex='';
    cryptoObject.getRandomValues(bytes);
    for (var i=0;i<bytes.length;i++) hex+=bytes[i].toString(16).padStart(2,'0');
    storage.setItem(key,hex);
    if (storage.getItem(key)!==hex) throw new Error('Could not persist a unique device id.');
    return hex;
  }
  function createClock(device, initial) {
    if (typeof device !== 'string' || !device) throw new Error('A stable device id is required.');
    var clock = Math.max(0, Math.floor(Number(initial) || 0));
    function observe(envelope) {
      if (envelope && envelope.version) clock = Math.max(clock, Math.floor(Number(envelope.version.clock) || 0));
      if (envelope && envelope.baseVersion) clock = Math.max(clock, Math.floor(Number(envelope.baseVersion.clock) || 0));
      return clock;
    }
    function next(value, baseVersion) {
      if (clock >= Number.MAX_SAFE_INTEGER) throw new Error('Logical clock exhausted.');
      clock += 1;
      return stamp(value, clock, device, baseVersion);
    }
    function remove(baseVersion) {
      if (clock >= Number.MAX_SAFE_INTEGER) throw new Error('Logical clock exhausted.');
      clock += 1;
      return tombstone(clock, device, baseVersion);
    }
    return { observe: observe, next: next, remove: remove, current: function () { return clock; } };
  }
  function createPersistentClock(storage, device, key) {
    if (!storage || typeof storage.getItem!=='function' || typeof storage.setItem!=='function') throw new Error('Persistent clock storage is required.');
    key=key||'bb_sync_v3_clock';
    var raw=storage.getItem(key), initial=raw==null?0:Number(raw);
    if (!Number.isSafeInteger(initial) || initial<0) throw new Error('Stored logical clock is invalid; refusing to reset it.');
    var clock=createClock(device,initial);
    function save(){storage.setItem(key,String(clock.current()));}
    return {
      observe:function(envelope){var before=clock.current(), after=clock.observe(envelope);if(after!==before)save();return after;},
      next:function(value,baseVersion){var result=clock.next(value,baseVersion);save();return result;},
      remove:function(baseVersion){var result=clock.remove(baseVersion);save();return result;},
      current:clock.current
    };
  }
  function stamp(value, clock, device, baseVersion) {
    if (!Number.isSafeInteger(clock) || clock < 1) throw new Error('A positive logical clock is required.');
    if (typeof device !== 'string' || !device) throw new Error('A stable device id is required.');
    var out = { version: { clock: clock, device: device }, deleted: false, value: clone(value) };
    if (baseVersion) out.baseVersion = clone(baseVersion);
    return out;
  }
  function tombstone(clock, device, baseVersion) {
    if (!Number.isSafeInteger(clock) || clock < 1) throw new Error('A positive logical clock is required.');
    if (typeof device !== 'string' || !device) throw new Error('A stable device id is required.');
    var out = { version: { clock: clock, device: device }, deleted: true };
    if (baseVersion) out.baseVersion = clone(baseVersion);
    return out;
  }
  function resolveConflict(conflict, choice, device) {
    if (!conflict || !conflict.local || !conflict.remote) throw new Error('A complete conflict is required.');
    if (choice === 'remote') return clone(conflict.remote);
    if (choice !== 'local') throw new Error('Conflict choice must be local or remote.');
    if (typeof device !== 'string' || !device) throw new Error('A stable device id is required.');
    var clock = Math.max(Number(conflict.local.version.clock)||0, Number(conflict.remote.version.clock)||0);
    if (clock >= Number.MAX_SAFE_INTEGER) throw new Error('Logical clock exhausted.');
    clock += 1;
    return conflict.local.deleted ? tombstone(clock, device, conflict.remote.version) :
      stamp(conflict.local.value, clock, device, conflict.remote.version);
  }
  function applyEvent(map, id, envelope) {
    if (!id || !validEnvelope(envelope)) throw new Error('Invalid sync event.');
    var out = Object.create(null); Object.keys(map||{}).forEach(function(k){out[k]=clone(map[k]);}); var old = out[id];
    if (!old || compare(envelope, old) > 0) out[id] = clone(envelope);
    return out;
  }
  function materialize(map, order) {
    var out = [], seen = Object.create(null);
    (order || []).forEach(function (id) {
      var e = map && map[id];
      if (e && !e.deleted && e.value && !seen[id]) { out.push(clone(e.value)); seen[id] = 1; }
    });
    Object.keys(map || {}).sort().forEach(function (id) {
      var e = map[id];
      if (e && !e.deleted && e.value && !seen[id]) out.push(clone(e.value));
    });
    return out;
  }
  return { compare: compare, sameContent: sameContent, mergeMaps: mergeMaps, stamp: stamp, tombstone: tombstone, createClock: createClock, createPersistentClock: createPersistentClock, getDeviceId: getDeviceId,
    applyEvent: applyEvent, materialize: materialize, validEnvelope: validEnvelope, resolveConflict: resolveConflict };
});
