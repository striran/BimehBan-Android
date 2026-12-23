'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../docs/sync-v3-core.js');

test('only changed records are scheduled for upload or download', () => {
  const l = { a: core.stamp({id:'a',n:2}, 2, 'phone'), b: core.stamp({id:'b'}, 1, 'phone') };
  const r = { a: core.stamp({id:'a',n:1}, 1, 'pc'), c: core.stamp({id:'c'}, 1, 'pc') };
  const m = core.mergeMaps(l, r);
  assert.deepEqual(Object.keys(m.toRemote), ['a','b']);
  assert.deepEqual(Object.keys(m.toLocal), ['c']);
  assert.equal(m.records.a.value.n, 2);
});

test('a tombstone prevents an older record from reappearing', () => {
  const del = core.tombstone(9, 'phone');
  const old = core.stamp({id:'x',name:'old'}, 8, 'pc');
  const m = core.mergeMaps({x:del}, {x:old});
  assert.equal(m.records.x.deleted, true);
  assert.deepEqual(Object.keys(m.toRemote), ['x']);
  assert.equal(Object.keys(m.toLocal).length,0);
});

test('an edit newer than a tombstone restores a record intentionally', () => {
  const del = core.tombstone(9, 'phone');
  const edit = core.stamp({id:'x',name:'restored'}, 10, 'pc');
  const m = core.mergeMaps({x:del}, {x:edit});
  assert.equal(m.records.x.deleted, false);
  assert.equal(m.records.x.value.name, 'restored');
});

test('concurrent equal-clock changes with different content become an explicit conflict', () => {
  const a = core.stamp({id:'x',v:'a'}, 12, 'alpha');
  const b = core.stamp({id:'x',v:'b'}, 12, 'beta');
  const merged = core.mergeMaps({x:a},{x:b});
  assert.equal(core.compare(a,b), -1, 'comparison remains deterministic for ordering');
  assert.equal(merged.conflicts.length, 1, 'divergent concurrent content must not be silently selected');
  assert.deepEqual(merged.records.x, a, 'the local copy remains untouched until an explicit choice');
  assert.equal(Object.keys(merged.toRemote).length, 0);
  assert.equal(Object.keys(merged.toLocal).length, 0);
});
test('same-clock active record and tombstone from different devices are an explicit conflict',()=>{
  const local=core.tombstone(22,'phone',{clock:21,device:'phone'});
  const remote=core.stamp({id:'x',name:'Active copy'},22,'spouse',{clock:21,device:'spouse'});
  const merged=core.mergeMaps({x:local},{x:remote});
  assert.equal(merged.conflicts.length,1);
  assert.equal(merged.records.x.deleted,true,'the local tombstone is preserved pending user choice');
  assert.equal(Object.keys(merged.toRemote).length,0);
  assert.equal(Object.keys(merged.toLocal).length,0);
});
test('same-clock revisions with identical business content across devices are not conflicts',()=>{
  const a=core.stamp({id:'x',v:'same'},12,'alpha');
  const b=core.stamp({id:'x',v:'same'},12,'beta');
  const merged=core.mergeMaps({x:a},{x:b});
  assert.equal(merged.conflicts.length,0);
  assert.equal(core.sameContent(a,b),true);
});

test('applying the same event twice is idempotent', () => {
  const e = core.stamp({id:'x',v:3}, 7, 'phone');
  const once = core.applyEvent({}, 'x', e);
  const twice = core.applyEvent(once, 'x', e);
  assert.deepEqual(twice, once);
});

test('materialization preserves explicit order and excludes tombstones', () => {
  const m = { a:core.stamp({id:'a'},1,'p'), b:core.tombstone(2,'p'), c:core.stamp({id:'c'},3,'p') };
  assert.deepEqual(core.materialize(m, ['c','a','b']).map(x=>x.id), ['c','a']);
});

test('invalid envelopes are rejected rather than silently merged', () => {
  assert.throws(() => core.mergeMaps({x:{value:{id:'x'}}}, {}), /Invalid local sync envelope/);
});

test('logical clock advances beyond observed remote revisions',()=>{
  const clock=core.createClock('device-a',4);
  clock.observe(core.stamp({id:'r'},12,'device-b'));
  assert.equal(clock.current(),12);
  const edit=clock.next({id:'r',name:'new'});
  assert.equal(edit.version.clock,13);
  assert.equal(edit.version.device,'device-a');
  const del=clock.remove();
  assert.equal(del.version.clock,14);
  assert.equal(del.deleted,true);
});
test('logical clock refuses unsafe overflow',()=>{
  const clock=core.createClock('device-a',Number.MAX_SAFE_INTEGER);
  assert.throws(()=>clock.next({id:'x'}),/exhausted/);
});

test('offline edit based on an older revision is surfaced as a conflict',()=>{
  const base=core.stamp({id:'r',name:'base'},10,'legacy');
  const local=core.stamp({id:'r',name:'offline edit'},11,'phone',base.version);
  const remote=core.stamp({id:'r',name:'online edit'},12,'pc');
  const merged=core.mergeMaps({r:local},{r:remote});
  assert.equal(merged.conflicts.length,1);
  assert.equal(merged.conflicts[0].id,'r');
  assert.equal(merged.records.r.value.name,'offline edit');
  assert.equal(Object.keys(merged.toRemote).length,0);
  assert.equal(Object.keys(merged.toLocal).length,0);
});
test('missing and empty optional customer arrays are semantically identical during merge',()=>{
  const base=core.stamp({id:'c1',name:'A',_u:10},10,'legacy');
  const local=core.stamp({id:'c1',name:'A',_u:10,fields:[],interactions:[],notesLog:[]},20,'phone',base.version);
  const remote=core.stamp({id:'c1',name:'A',_u:10},11,'pc',base.version);
  assert.equal(core.sameContent(local,remote),true);
  const merged=core.mergeMaps({c1:local},{c1:remote});
  assert.equal(merged.conflicts.length,0);
  assert.equal(merged.toRemote.c1.version.clock,20);
  assert.deepEqual(merged.toRemote.c1.baseVersion,remote.version,'the newer equivalent version must rebase on the peer revision');
  assert.equal(merged.toLocal.c1,undefined);
  const reverse=core.mergeMaps({c1:remote},{c1:local});
  assert.equal(reverse.conflicts.length,0);
  assert.deepEqual(reverse.toLocal.c1.baseVersion,local.version,'the receiver marks the accepted remote revision as its new base');
});
test('internal _u timestamps and object key order do not create content conflicts',()=>{
  const base=core.stamp({id:'c1',name:'A'},10,'legacy');
  const local=core.stamp({id:'c1',name:'A',city:'Dezful',_u:100,fields:[]},20,'phone',base.version);
  const remote=core.stamp({city:'Dezful',_u:200,name:'A',id:'c1'},11,'pc',base.version);
  assert.equal(core.sameContent(local,remote),true);
  const merged=core.mergeMaps({c1:local},{c1:remote});
  assert.equal(merged.conflicts.length,0);
  assert.equal(merged.toRemote.c1.version.clock,20);
  assert.deepEqual(merged.toRemote.c1.baseVersion,remote.version);
});
test('real business values still conflict when only metadata and empty defaults are ignored',()=>{
  const base=core.stamp({id:'c1',name:'A'},10,'legacy');
  const local=core.stamp({id:'c1',name:'A',_u:100,fields:[]},20,'phone',base.version);
  const remote=core.stamp({id:'c1',name:'B',_u:200},11,'pc',base.version);
  const merged=core.mergeMaps({c1:local},{c1:remote});
  assert.equal(merged.conflicts.length,1);
});
test('meaningful field differences still conflict even when schema defaults are empty',()=>{
  const base=core.stamp({id:'c1',name:'A'},10,'legacy');
  const local=core.stamp({id:'c1',name:'A',fields:[]},20,'phone',base.version);
  const remote=core.stamp({id:'c1',name:'B'},11,'pc',base.version);
  const merged=core.mergeMaps({c1:local},{c1:remote});
  assert.equal(merged.conflicts.length,1);
  assert.equal(merged.conflicts[0].id,'c1');
});
test('a local edit uploads normally when the remote still matches its base revision',()=>{
  const base=core.stamp({id:'r',name:'base'},10,'legacy');
  const local=core.stamp({id:'r',name:'offline edit'},11,'phone',base.version);
  const merged=core.mergeMaps({r:local},{r:base});
  assert.equal(merged.conflicts.length,0);
  assert.equal(merged.toRemote.r.value.name,'offline edit');
});

test('explicitly keeping local conflict content creates a revision based on remote',()=>{
  const base=core.stamp({id:'r',v:0},1,'legacy');
  const local=core.stamp({id:'r',v:1},2,'phone',base.version);
  const remote=core.stamp({id:'r',v:2},3,'pc');
  const conflict=core.mergeMaps({r:local},{r:remote}).conflicts[0];
  const resolved=core.resolveConflict(conflict,'local','phone');
  assert.equal(resolved.value.v,1);
  assert.equal(resolved.version.clock,4);
  assert.deepEqual(resolved.baseVersion,remote.version);
});
test('choosing remote conflict content preserves the exact remote envelope',()=>{
  const local=core.stamp({id:'r',v:1},2,'phone',{clock:1,device:'legacy'});
  const remote=core.stamp({id:'r',v:2},3,'pc');
  const conflict=core.mergeMaps({r:local},{r:remote}).conflicts[0];
  assert.deepEqual(core.resolveConflict(conflict,'remote','phone'),remote);
});

test('remote update applies without conflict when local record has not diverged from its base',()=>{
  const base=core.stamp({id:'r',v:0},10,'legacy');
  const local=core.stamp({id:'r',v:0},10,'legacy',base.version);
  const remote=core.stamp({id:'r',v:2},12,'pc');
  const merged=core.mergeMaps({r:local},{r:remote});
  assert.equal(merged.conflicts.length,0);
  assert.equal(merged.records.r.value.v,2);
});

test('device id is securely generated once and remains stable per local store',()=>{
  const values={}; let randomCalls=0;
  const storage={getItem:k=>values[k]||null,setItem:(k,v)=>{values[k]=v;}};
  const cryptoObject={getRandomValues:bytes=>{randomCalls++;for(let i=0;i<bytes.length;i++)bytes[i]=i+1;return bytes;}};
  const first=core.getDeviceId(storage,cryptoObject);
  const second=core.getDeviceId(storage,cryptoObject);
  assert.equal(first,second);assert.match(first,/^[a-f0-9]{32}$/);assert.equal(randomCalls,1);
});
test('device identity fails closed when secure randomness is unavailable',()=>{
  const storage={getItem:()=>null,setItem:()=>{}};
  assert.throws(()=>core.getDeviceId(storage,null),/Secure random/);
});

test('persistent logical clock survives reload and observes remote base revisions',()=>{
  const values={}; const storage={getItem:k=>values[k]??null,setItem:(k,v)=>{values[k]=v;}};
  let clock=core.createPersistentClock(storage,'phone');
  const envelope=clock.next({id:'a'});
  assert.equal(envelope.version.clock,1);
  clock=core.createPersistentClock(storage,'phone');
  clock.observe({version:{clock:8,device:'pc'},baseVersion:{clock:11,device:'legacy'}});
  const next=clock.next({id:'a'});
  assert.equal(next.version.clock,12);
});
test('persistent clock refuses malformed saved counters',()=>{
  const storage={getItem:()=>'-2',setItem:()=>{}};
  assert.throws(()=>core.createPersistentClock(storage,'phone'),/Stored logical clock is invalid/);
});

test('same device revision with different content is never silently tie-broken',()=>{
  const local=core.stamp({id:'r',value:'local'},5,'phone');
  const remote=core.stamp({id:'r',value:'remote'},5,'phone');
  const merged=core.mergeMaps({r:local},{r:remote});
  assert.equal(merged.conflicts.length,1);
  assert.equal(Object.keys(merged.toRemote).length,0);
  assert.equal(Object.keys(merged.toLocal).length,0);
});


test('a later same-device sibling revision from the same base automatically supersedes the older revision',()=>{
  const base=core.stamp({id:'r',value:'base'},100,'pc');
  const older=core.stamp({id:'r',value:'older'},101,'pc',base.version);
  const newer=core.stamp({id:'r',value:'newer'},102,'pc',base.version);
  const merged=core.mergeMaps({r:older},{r:newer});
  assert.equal(merged.conflicts.length,0);
  assert.deepEqual(merged.records.r,newer);
  assert.deepEqual(Object.keys(merged.toLocal),['r']);
  assert.deepEqual(Object.keys(merged.toRemote),[]);
});

test('same-device sibling reconciliation is symmetric when the newer branch is local',()=>{
  const base=core.stamp({id:'r',value:'base'},100,'pc');
  const older=core.stamp({id:'r',value:'older'},101,'pc',base.version);
  const newer=core.stamp({id:'r',value:'newer'},102,'pc',base.version);
  const merged=core.mergeMaps({r:newer},{r:older});
  assert.equal(merged.conflicts.length,0);
  assert.deepEqual(merged.records.r,newer);
  assert.deepEqual(Object.keys(merged.toRemote),['r']);
  assert.deepEqual(Object.keys(merged.toLocal),[]);
});

test('a revision explicitly based on the other device revision is treated as its descendant',()=>{
  const base=core.stamp({id:'r',value:'base'},100,'legacy');
  const parent=core.stamp({id:'r',value:'first'},101,'phone',base.version);
  const child=core.stamp({id:'r',value:'second'},102,'pc',parent.version);
  const merged=core.mergeMaps({r:parent},{r:child});
  assert.equal(merged.conflicts.length,0);
  assert.deepEqual(merged.records.r,child);
  assert.deepEqual(Object.keys(merged.toLocal),['r']);
});

test('different devices changing different clocks from a shared base remain an explicit conflict',()=>{
  const base=core.stamp({id:'r',value:'base'},100,'legacy');
  const local=core.stamp({id:'r',value:'phone edit'},101,'phone',base.version);
  const remote=core.stamp({id:'r',value:'pc edit'},102,'pc',base.version);
  const merged=core.mergeMaps({r:local},{r:remote});
  assert.equal(merged.conflicts.length,1,'a later clock alone cannot prove which cross-device edit should win');
  assert.deepEqual(merged.records.r,local);
  assert.deepEqual(Object.keys(merged.toLocal),[]);
  assert.deepEqual(Object.keys(merged.toRemote),[]);
});
