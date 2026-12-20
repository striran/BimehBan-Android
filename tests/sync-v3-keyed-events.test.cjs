'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const core=require('../docs/sync-v3-core.js');
const keyed=require('../docs/sync-v3-keyed-events.js');
test('settings root snapshot merges keyed values and queues local-only settings',()=>{
  const local=core.stamp('dark',1,'phone'), remote=core.stamp('toman',2,'pc');
  const result=keyed.apply({theme:local},{event:'put',data:{path:'/',data:{currency:remote}}},core);
  assert.equal(result.records.theme.value,'dark');
  assert.equal(result.toRemote.theme.version.clock,1);
  assert.equal(result.records.currency.value,'toman');
});
test('single map key update changes only the addressed key',()=>{
  const a=core.stamp('#abc',1,'pc'), b=core.stamp('#def',2,'pc');
  const result=keyed.apply({a},{event:'put',data:{path:'/b',data:b}},core);
  assert.equal(result.records.a.value,'#abc');
  assert.equal(result.records.b.value,'#def');
  assert.equal(Object.keys(result.toRemote).length,0);
});
test('root patch does not queue unrelated local keys',()=>{
  const a=core.stamp('local',1,'phone'), b=core.stamp('remote',2,'pc');
  const result=keyed.apply({a},{event:'patch',data:{path:'/',data:{b}}},core);
  assert.equal(Object.keys(result.toRemote).length,0);
});
test('keyed tombstone removes a setting or map key without losing tombstone version',()=>{
  const old=core.stamp('dark',1,'pc'), gone=core.tombstone(2,'pc');
  const result=keyed.apply({theme:old},{event:'put',data:{path:'/theme',data:gone}},core);
  assert.equal(result.records.theme.deleted,true);
});
