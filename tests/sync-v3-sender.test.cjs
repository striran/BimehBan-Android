'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const core=require('../docs/sync-v3-core.js');
const sender=require('../docs/sync-v3-sender.js');

function transportWith(remote,putResult){
  const calls=[];
  let sequence=0,sequenceRevision=0;
  return {calls,request:async(path,method,body,etag)=>{
    calls.push({path,method,body,etag});
    if(path==='changes/_sequence/phone'){
      if(method==='GET')return {data:sequence,etag:'sequence-'+sequenceRevision};
      if(etag!=='sequence-'+sequenceRevision)return {conflict:true};
      sequence=Number(body);sequenceRevision++;
      return {data:sequence,etag:'sequence-'+sequenceRevision};
    }
    if(method==='GET')return {data:remote,etag:'etag-1'};
    return putResult||{data:null,etag:'etag-2'};
  }};
}

test('new record is conditionally created then receives a monotonic journal sequence',async()=>{
  const tr=transportWith(null),s=sender.createSender(tr,core);
  const local=core.stamp({id:'c1',name:'A'},1,'phone');local.localHash='h';
  const result=await s.send('records/customers/c1',local);
  assert.deepEqual(result,{ok:true});
  assert.equal(tr.calls.length,5);
  assert.equal(tr.calls[1].etag,'etag-1');
  assert.equal(tr.calls[1].method,'PUT');
  assert.equal(Object.hasOwn(tr.calls[1].body,'localHash'),false);
  assert.equal(tr.calls[2].path,'changes/_sequence/phone');
  assert.equal(tr.calls[2].method,'GET');
  assert.equal(tr.calls[3].path,'changes/_sequence/phone');
  assert.equal(tr.calls[3].method,'PUT');
  assert.equal(tr.calls[3].body,2);
  assert.equal(tr.calls[4].path,'changes/phone/0000000000000002');
  assert.deepEqual(tr.calls[4].body,{path:'records/customers/c1',version:local.version});
});

test('local edit writes when remote still matches its base version',async()=>{
  const base=core.stamp({id:'c1',name:'A'},1,'legacy');
  const remote=core.stamp({id:'c1',name:'A'},1,'legacy');
  const local=core.stamp({id:'c1',name:'B'},2,'phone',base.version);
  const tr=transportWith(remote),s=sender.createSender(tr,core);
  const result=await s.send('records/customers/c1',local);
  assert.equal(result.ok,true);
  assert.equal(tr.calls[1].method,'PUT');
  assert.equal(tr.calls[4].path,'changes/phone/0000000000000003');
});

test('remote divergence blocks upload and preserves the local outbox item',async()=>{
  const base=core.stamp({id:'c1',name:'A'},1,'legacy');
  const remote=core.stamp({id:'c1',name:'Remote'},3,'pc');
  const local=core.stamp({id:'c1',name:'Offline'},2,'phone',base.version);
  const tr=transportWith(remote),s=sender.createSender(tr,core);
  const result=await s.send('records/customers/c1',local);
  assert.equal(result.conflict,true);assert.equal(tr.calls.length,1);
});

test('retry after lost acknowledgement recognizes an already-present revision and journals it',async()=>{
  const local=core.stamp({id:'c1',name:'A'},2,'phone');
  const tr=transportWith(local),s=sender.createSender(tr,core);
  const result=await s.send('records/customers/c1',local);
  assert.deepEqual(result,{ok:true,alreadyPresent:true});
  assert.equal(tr.calls.length,4);
  assert.equal(tr.calls[1].path,'changes/_sequence/phone');
  assert.equal(tr.calls[3].path,'changes/phone/0000000000000003');
});

test('ETag race is returned as conflict rather than overwritten',async()=>{
  const base=core.stamp({id:'c1',name:'A'},1,'legacy');
  const local=core.stamp({id:'c1',name:'B'},2,'phone',base.version);
  const tr=transportWith(base,{conflict:true}),s=sender.createSender(tr,core);
  const result=await s.send('records/customers/c1',local);
  assert.equal(result.conflict,true);assert.equal(result.reason,'etag-race');
  assert.equal(tr.calls.length,2);
});

test('missing record ETag stops the write safely',async()=>{
  const tr={request:async()=>({data:null,etag:null})},s=sender.createSender(tr,core);
  await assert.rejects(()=>s.send('records/customers/c1',core.stamp({id:'c1'},1,'phone')),/ETag/);
});

test('local-only edit chain can be uploaded after create-then-edit while offline',async()=>{
  const created=core.stamp({id:'c1',name:'A'},1,'phone');
  const edited=core.stamp({id:'c1',name:'B'},2,'phone',created.version);
  const tr=transportWith(null),s=sender.createSender(tr,core);
  const result=await s.send('records/customers/c1',edited);
  assert.equal(result.ok,true);
  assert.equal(tr.calls[1].method,'PUT');
  assert.equal(tr.calls[4].path,'changes/phone/0000000000000003');
});

test('the first journal sequence is advanced past legacy record-clock keys',async()=>{
  const envelope=core.stamp({id:'c1',name:'A'},10,'phone');
  const tr=transportWith(null);
  const path=await sender.writeJournal(tr,'records/customers/c1',envelope,{getInitialSequence:()=>25});
  assert.equal(path,'changes/phone/0000000000000026');
});

test('same-device concurrent writes reserve distinct monotonic journal sequences atomically',async()=>{
  let sequence=0,revision=0;
  const events=Object.create(null),calls=[];
  const tr={request:async(path,method,body,etag)=>{
    calls.push({path,method,body,etag});
    if(path==='changes/_sequence/phone'&&method==='GET')
      return {data:sequence,etag:'sequence-'+revision};
    if(path==='changes/_sequence/phone'&&method==='PUT'){
      if(etag!=='sequence-'+revision)return {conflict:true};
      sequence=Number(body);revision++;
      return {data:sequence,etag:'sequence-'+revision};
    }
    if(path.startsWith('changes/phone/')&&method==='PUT'){
      if(events[path])return {conflict:true};
      events[path]=body;return {data:body,etag:'event-etag'};
    }
    throw new Error('unexpected request '+method+' '+path);
  }};
  const one=core.stamp({id:'c1',name:'A'},10,'phone');
  const two=core.stamp({id:'c2',name:'B'},10,'phone');
  const paths=await Promise.all([
    sender.writeJournal(tr,'records/customers/c1',one),
    sender.writeJournal(tr,'records/customers/c2',two)
  ]);
  assert.equal(new Set(paths).size,2);
  assert.deepEqual(paths.slice().sort(),[
    'changes/phone/0000000000000011',
    'changes/phone/0000000000000012'
  ]);
  assert.equal(sequence,12);
});
