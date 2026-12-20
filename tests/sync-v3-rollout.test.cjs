'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const rolloutLib=require('../docs/sync-v3-rollout.js');
function fakeTransport(){
  const nodes={},calls=[];
  return {nodes,calls,request:async(path,method,body,etag)=>{
    calls.push({path,method,body,etag});
    const old=nodes[path]??null;
    if(method==='GET'&&path==='v3Ready/devices'){const all={};Object.keys(nodes).forEach(k=>{if(k.startsWith(path+'/'))all[k.slice(path.length+1)]=nodes[k];});return {data:Object.keys(all).length?all:null,etag:'etag-'+path};}
    if(method==='GET')return {data:old,etag:old?'etag-'+path:'null_etag'};
    if(etag!==(old?'etag-'+path:'null_etag'))return {conflict:true};
    nodes[path]=body;return {ok:true};
  }};
}
const id=n=>String(n).padStart(32,'0');
test('rollout waits for exactly three devices and each to pause legacy writes',async()=>{
  const tr=fakeTransport(),r=rolloutLib.createRollout(tr,3);
  await r.registerReady(id(1),'3.0','same-hash');await r.registerReady(id(2),'3.0','same-hash');
  assert.equal((await r.status()).canMigrate,false);
  await r.registerReady(id(3),'3.0','same-hash');
  assert.equal((await r.status()).canMigrate,false);
  await r.setPaused(id(1),true,'same-hash');await r.setPaused(id(2),true,'same-hash');
  assert.equal((await r.status()).canMigrate,false);
  await r.setPaused(id(3),true,'same-hash');
  const state=await r.status();
  assert.equal(state.canMigrate,true);assert.equal(state.readyCount,3);assert.equal(state.pausedCount,3);
});
test('unregistered device cannot pause migration',async()=>{
  const r=rolloutLib.createRollout(fakeTransport(),3);
  await assert.rejects(()=>r.setPaused(id(1),true),/not registered/);
});
test('invalid device identifiers are rejected before network access',async()=>{
  const tr=fakeTransport(),r=rolloutLib.createRollout(tr,3);
  await assert.rejects(()=>r.registerReady('not-a-device','3.0'),/Invalid device id/);
  assert.equal(tr.calls.length,0);
});
test('readiness status ignores non-ready nodes and blocks excess device registrations',async()=>{
  const tr=fakeTransport(),r=rolloutLib.createRollout(tr,3);
  for(let i=1;i<=4;i++)await r.registerReady(id(i),'3.0','same-hash');
  for(let i=1;i<=4;i++)await r.setPaused(id(i),true,'same-hash');
  assert.equal((await r.status()).canMigrate,false);
});

test('different local data fingerprints block migration even when all devices are paused',async()=>{
  const tr=fakeTransport(),r=rolloutLib.createRollout(tr,3);
  for(let i=1;i<=3;i++)await r.registerReady(id(i),'3.0','hash-'+i);
  for(let i=1;i<=3;i++)await r.setPaused(id(i),true,'hash-'+i);
  const state=await r.status();
  assert.equal(state.readyCount,3);assert.equal(state.pausedCount,3);assert.equal(state.stateHashCount,3);
  assert.equal(state.canMigrate,false);
});

test('readiness update retries an ETag race without widening access',async()=>{
  let gets=0,puts=0;
  const tr={request:async(path,method,body,etag)=>{
    if(method==='GET'){gets++;return {data:gets===1?null:{ready:true},etag:'e'+gets};}
    puts++;return puts===1?{conflict:true}:{ok:true};
  }};
  const r=rolloutLib.createRollout(tr,3);
  const result=await r.registerReady(id(1),'3.0','same');
  assert.equal(result.ready,true);assert.equal(gets,2);assert.equal(puts,2);
});

test('re-registering a paused device does not silently resume legacy writes',async()=>{
  const tr=fakeTransport(),r=rolloutLib.createRollout(tr,3);
  await r.registerReady(id(1),'3.0','same');await r.setPaused(id(1),true,'same');
  await r.registerReady(id(1),'3.0','same');
  assert.equal(tr.nodes['v3Ready/devices/'+id(1)].paused,true);
});
