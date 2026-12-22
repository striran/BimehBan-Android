'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const core=require('../docs/sync-v3-core.js');
const sender=require('../docs/sync-v3-sender.js');
function transportWith(remote,putResult){
  const calls=[];
  return {calls,request:async(path,method,body,etag)=>{
    calls.push({path,method,body,etag});
    if(method==='GET')return {data:remote,etag:'etag-1'};
    return putResult||{data:null,etag:'etag-2'};
  }};
}
test('new record is conditionally created only after an ETag read',async()=>{
  const tr=transportWith(null), s=sender.createSender(tr,core);
  const local=core.stamp({id:'c1',name:'A'},1,'phone');local.localHash='h';
  const result=await s.send('records/customers/c1',local);
  assert.deepEqual(result,{ok:true});
  assert.equal(tr.calls.length,3);
  assert.equal(tr.calls[1].etag,'etag-1');
  assert.equal(tr.calls[2].path,'changes/phone/0000000000000001');
  assert.deepEqual(tr.calls[2].body,{path:'records/customers/c1',version:local.version});
  assert.equal(Object.hasOwn(tr.calls[1].body,'localHash'),false);
});
test('local edit writes when remote still matches its base version',async()=>{
  const base=core.stamp({id:'c1',name:'A'},1,'legacy');
  const remote=core.stamp({id:'c1',name:'A'},1,'legacy');
  const local=core.stamp({id:'c1',name:'B'},2,'phone',base.version);
  const tr=transportWith(remote),s=sender.createSender(tr,core);
  const result=await s.send('records/customers/c1',local);
  assert.equal(result.ok,true);assert.equal(tr.calls[1].method,'PUT');assert.equal(tr.calls[2].path,'changes/phone/0000000000000002');
});
test('remote divergence blocks upload and preserves the local outbox item',async()=>{
  const base=core.stamp({id:'c1',name:'A'},1,'legacy');
  const remote=core.stamp({id:'c1',name:'Remote'},3,'pc');
  const local=core.stamp({id:'c1',name:'Offline'},2,'phone',base.version);
  const tr=transportWith(remote),s=sender.createSender(tr,core);
  const result=await s.send('records/customers/c1',local);
  assert.equal(result.conflict,true);assert.equal(tr.calls.length,1);
});
test('retry after lost acknowledgement recognizes an already-present revision',async()=>{
  const local=core.stamp({id:'c1',name:'A'},2,'phone');
  const tr=transportWith(local),s=sender.createSender(tr,core);
  const result=await s.send('records/customers/c1',local);
  assert.deepEqual(result,{ok:true,alreadyPresent:true});assert.equal(tr.calls.length,2);assert.equal(tr.calls[1].path,'changes/phone/0000000000000002');
});
test('ETag race is returned as conflict rather than overwritten',async()=>{
  const base=core.stamp({id:'c1',name:'A'},1,'legacy');
  const local=core.stamp({id:'c1',name:'B'},2,'phone',base.version);
  const tr=transportWith(base,{conflict:true}),s=sender.createSender(tr,core);
  const result=await s.send('records/customers/c1',local);
  assert.equal(result.conflict,true);assert.equal(result.reason,'etag-race');
});
test('missing ETag stops the write safely',async()=>{
  const tr={request:async()=>({data:null,etag:null})},s=sender.createSender(tr,core);
  await assert.rejects(()=>s.send('records/customers/c1',core.stamp({id:'c1'},1,'phone')),/ETag/);
});

test('local-only edit chain can be uploaded after create-then-edit while offline',async()=>{
  const created=core.stamp({id:'c1',name:'A'},1,'phone');
  const edited=core.stamp({id:'c1',name:'B'},2,'phone',created.version);
  const tr=transportWith(null),s=sender.createSender(tr,core);
  const result=await s.send('records/customers/c1',edited);
  assert.equal(result.ok,true);assert.equal(tr.calls[1].method,'PUT');assert.equal(tr.calls[2].path,'changes/phone/0000000000000002');
});

test('journal retry is idempotent when the deterministic event already exists',async()=>{
  const local=core.stamp({id:'c1',name:'A'},2,'phone'),eventPath='changes/phone/0000000000000002',calls=[];
  const tr={request:async(path,method,body,etag)=>{
    calls.push({path,method,body,etag});
    if(path==='records/customers/c1'&&method==='GET')return {data:local,etag:'record-etag'};
    if(path===eventPath&&method==='PUT')return {conflict:true};
    if(path===eventPath&&method==='GET')return {data:{path:'records/customers/c1',version:local.version},etag:'event-etag'};
    throw new Error('unexpected request');
  }};
  const result=await sender.createSender(tr,core).send('records/customers/c1',local);
  assert.equal(result.alreadyPresent,true);assert.equal(calls.length,3);
});

test('same-clock writes for different records receive a stable collision-safe journal key',async()=>{
  const local=core.stamp({id:'c2',name:'B'},2,'phone');
  const base='changes/phone/0000000000000002';
  const unique=base+'-'+sender.pathHash('records/customers/c2');
  const occupied={path:'records/customers/c1',version:{clock:2,device:'phone'}};
  const calls=[];
  const tr={request:async(path,method,body,etag)=>{
    calls.push({path,method,body,etag});
    if(path==='records/customers/c2'&&method==='GET')return {data:local,etag:'record-etag'};
    if(path===base&&method==='PUT')return {conflict:true};
    if(path===base&&method==='GET')return {data:occupied,etag:'base-etag'};
    if(path===unique&&method==='PUT')return {data:null,etag:'unique-etag'};
    throw new Error('unexpected request '+method+' '+path);
  }};
  const result=await sender.createSender(tr,core).send('records/customers/c2',local);
  assert.equal(result.alreadyPresent,true);
  assert.ok(calls.some(call=>call.path===unique&&call.method==='PUT'));
});
