'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const core=require('../docs/sync-v3-core.js');
const events=require('../docs/sync-v3-events.js');
test('initial Firebase put snapshot materializes keyed record envelopes',()=>{
  const a=core.stamp({id:'a',name:'A'},1,'pc'), b=core.stamp({id:'b',name:'B'},2,'pc');
  const result=events.applyCollectionEvent({}, {event:'put',data:{path:'/',data:{a,b}}},core);
  assert.deepEqual(Object.keys(result.records).sort(),['a','b']);
  assert.equal(result.records.a.value.name,'A');
});
test('incremental root patch updates only the changed record',()=>{
  const old=core.stamp({id:'a',name:'old'},1,'pc'), next=core.stamp({id:'a',name:'new'},2,'phone');
  const result=events.applyCollectionEvent({a:old},{event:'patch',data:{path:'/',data:{a:next}}},core);
  assert.equal(result.records.a.value.name,'new');
});
test('single-record put uses version-aware idempotent application',()=>{
  const old=core.stamp({id:'a',name:'old'},1,'pc'), next=core.stamp({id:'a',name:'new'},2,'phone');
  const result=events.applyCollectionEvent({a:old},{event:'put',data:{path:'/a',data:next}},core);
  assert.equal(result.records.a.value.name,'new');
});
test('empty root snapshots preserve local records and malformed stream data never clears them',()=>{
  const old=core.stamp({id:'a'},1,'pc');
  const empty=events.applyCollectionEvent({a:old},{event:'put',data:{path:'/',data:null}},core);
  assert.equal(empty.records.a.value.id,'a');\n  assert.equal(empty.toRemote.a.version.clock,1);
  assert.throws(()=>events.applyCollectionEvent({a:old},{event:'put',data:{path:'/a',data:null}},core),/tombstones/);
  assert.equal(old.value.id,'a');
});
test('nested patches are rejected to protect atomic record envelopes',()=>{
  assert.throws(()=>events.applyCollectionEvent({}, {event:'patch',data:{path:'/a/name',data:'B'}},core),/Nested record patches/);
});

test('stream events surface offline conflicts without replacing local values',()=>{
  const base=core.stamp({id:'a',name:'base'},1,'legacy');
  const local=core.stamp({id:'a',name:'offline'},2,'phone',base.version);
  const remote=core.stamp({id:'a',name:'online'},3,'pc');
  const result=events.applyCollectionEvent({a:local},{event:'put',data:{path:'/a',data:remote}},core);
  assert.equal(result.conflicts.length,1);
  assert.equal(result.records.a.value.name,'offline');
});

test('initial snapshot queues local-only records but root patches do not',()=>{
  const local=core.stamp({id:'local',name:'Local'},5,'phone');
  const remote=core.stamp({id:'remote',name:'Remote'},6,'pc');
  const initial=events.applyCollectionEvent({local},{event:'put',data:{path:'/',data:{remote}}},core);
  assert.equal(initial.toRemote.local.version.clock,5);
  assert.equal(initial.records.local.value.name,'Local');
  const patch=events.applyCollectionEvent({local},{event:'patch',data:{path:'/',data:{remote}}},core);
  assert.equal(Object.keys(patch.toRemote).length,0);
});
