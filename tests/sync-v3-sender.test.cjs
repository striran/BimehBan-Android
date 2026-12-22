'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const core=require('../docs/sync-v3-core.js');
const sender=require('../docs/sync-v3-sender.js');

function transportWith(remote,putResult){
  const calls=[];let pushSequence=0,lastPushName=null;
  return {calls,get lastPushName(){return lastPushName;},request:async(path,method,body,etag)=>{
    calls.push({path,method,body,etag});
    if(method==='GET')return {data:remote,etag:'etag-1'};
    if(method==='POST'){
      pushSequence++;
      const name='-O'+String(pushSequence).padStart(18,'0');lastPushName=name;
      return {data:{name:name},etag:'journal-etag'};
    }
    return putResult||{data:body,etag:'etag-2'};
  }};
}

test('new record is conditionally created then journaled with a Firebase-generated key',async()=>{
  const tr=transportWith(null),s=sender.createSender(tr,core);
  const local=core.stamp({id:'c1',name:'A'},1,'phone');local.localHash='h';
  const result=await s.send('records/customers/c1',local);
  assert.deepEqual(result,{ok:true});
  assert.equal(tr.calls.length,3);
  assert.equal(tr.calls[1].etag,'etag-1');
  assert.equal(tr.calls[1].method,'PUT');
  assert.equal(Object.hasOwn(tr.calls[1].body,'localHash'),false);
  assert.equal(tr.calls[2].path,'changesV2/phone');
  assert.equal(tr.calls[2].method,'POST');
  assert.deepEqual(tr.calls[2].body,{path:'records/customers/c1',version:local.version});
  assert.ok(sender.validPushKey(tr.lastPushName));
});

test('local edit writes when remote still matches its base version',async()=>{
  const base=core.stamp({id:'c1',name:'A'},1,'legacy');
  const remote=core.stamp({id:'c1',name:'A'},1,'legacy');
  const local=core.stamp({id:'c1',name:'B'},2,'phone',base.version);
  const tr=transportWith(remote),s=sender.createSender(tr,core);
  const result=await s.send('records/customers/c1',local);
  assert.equal(result.ok,true);
  assert.equal(tr.calls[1].method,'PUT');
  assert.equal(tr.calls[2].path,'changesV2/phone');
  assert.equal(tr.calls[2].body.path,'records/customers/c1');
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
  assert.equal(tr.calls.length,2);
  assert.equal(tr.calls[1].path,'changesV2/phone');
  assert.equal(tr.calls[1].method,'POST');
});

test('ETag race is returned as conflict rather than overwritten',async()=>{
  const base=core.stamp({id:'c1',name:'A'},1,'legacy');
  const local=core.stamp({id:'c1',name:'B'},2,'phone',base.version);
  const tr=transportWith(base,{conflict:true}),s=sender.createSender(tr,core);
  const result=await s.send('records/customers/c1',local);
  assert.equal(result.conflict,true);assert.equal(result.reason,'etag-race');
  assert.equal(tr.calls.length,2);
});

test('journal is not published when Firebase does not confirm the requested record revision',async()=>{
  const base=core.stamp({id:'c1',name:'A'},10,'wife');
  const wanted=core.stamp({id:'c1',name:'B'},11,'phone',base.version);
  const stale=core.stamp({id:'c1',name:'A'},10,'wife');
  const tr=transportWith(base,{data:stale,etag:'etag-stale'}),s=sender.createSender(tr,core);
  await assert.rejects(
    ()=>s.send('order/customers',wanted),
    /record write was not confirmed; journal was not published/
  );
  assert.deepEqual(tr.calls.map(x=>x.method),['GET','PUT']);
  assert.equal(tr.calls.some(x=>x.method==='POST'),false);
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
  assert.equal(tr.calls[2].path,'changesV2/phone');
});

test('concurrent same-device writes receive distinct server-generated journal keys',async()=>{
  let next=0;const created=[];
  const tr={request:async(path,method,body)=>{
    if(method!=='POST'||path!=='changesV2/phone')throw new Error('unexpected request '+method+' '+path);
    next++;
    const name='-O'+String(next).padStart(18,'0');
    created.push({path:path,key:name,body:body});
    return {data:{name:name},etag:'journal-etag'};
  }};
  const one=core.stamp({id:'c1'},10,'phone'),two=core.stamp({id:'c2'},10,'phone');
  const paths=await Promise.all([
    sender.writeJournal(tr,'records/customers/c1',one),
    sender.writeJournal(tr,'records/customers/c2',two)
  ]);
  assert.equal(new Set(paths).size,2);
  assert.equal(created.length,2);
  assert.ok(paths.every(path=>path.startsWith('changesV2/phone/')));
});

test('Firebase push keys are validated before advancing a peer cursor',()=>{
  assert.equal(sender.validPushKey('-O012345678901234567'),true);
  assert.equal(sender.validPushKey('bad'),false);
  assert.equal(sender.validPushKey('../bad'),false);
});
