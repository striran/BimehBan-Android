'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const outbox=require('../docs/sync-v3-outbox.js');
function memoryStorage(){const data={};return {getItem:k=>data[k]??null,setItem:(k,v)=>{data[k]=v;},data};}
const v=(clock,device='phone')=>({clock,device});
test('outbox coalesces repeated edits to the newest version and survives reload',()=>{
  const storage=memoryStorage(), a=outbox.createOutbox(storage);
  a.enqueue('customers/c1',v(1));a.enqueue('customers/c1',v(2));a.enqueue('policies/p1',v(1,'pc'));
  assert.equal(a.list().length,2);
  assert.deepEqual(a.list().find(x=>x.path==='customers/c1').version,v(2));
  const b=outbox.createOutbox(storage);
  assert.equal(b.list().length,2);
});
test('removing an in-flight older version cannot erase a newer queued edit',()=>{
  const a=outbox.createOutbox(memoryStorage());
  a.enqueue('customers/c1',v(1));a.enqueue('customers/c1',v(2));
  assert.equal(a.remove('customers/c1',v(1)),false);
  assert.equal(a.list()[0].version.clock,2);
});
test('outbox drains sequentially and removes only acknowledged versions',async()=>{
  const a=outbox.createOutbox(memoryStorage()), sent=[];
  a.enqueue('customers/c1',v(1));a.enqueue('policies/p1',v(2));
  const result=await a.drain(async op=>({version:op.version}),async(path,e)=>{sent.push(path);return {ok:true};});
  assert.equal(result.status,'drained');
  assert.deepEqual(sent,['customers/c1','policies/p1']);
  assert.equal(a.list().length,0);
});
test('outbox stops on a conflict and retains pending data',async()=>{
  const a=outbox.createOutbox(memoryStorage());a.enqueue('customers/c1',v(1));a.enqueue('policies/p1',v(2));
  const result=await a.drain(async op=>({version:op.version}),async()=>({conflict:true}));
  assert.equal(result.status,'conflict');assert.equal(a.list().length,2);
});
test('outbox refuses malformed persisted state instead of resetting it',()=>{
  const storage=memoryStorage();storage.setItem('bb_sync_v3_outbox','not-json');
  assert.throws(()=>outbox.createOutbox(storage),/Cannot safely read/);
});
test('outbox preserves pending operation when local value is not available',async()=>{
  const a=outbox.createOutbox(memoryStorage());a.enqueue('files/f1',v(1));
  const result=await a.drain(async()=>null,async()=>({ok:true}));
  assert.equal(result.status,'missing-local');assert.equal(a.list().length,1);
});

test('outbox acknowledgement hook runs before the operation is removed',async()=>{
  const a=outbox.createOutbox(memoryStorage());a.enqueue('customers/c1',v(1));
  let acknowledged=false;
  const result=await a.drain(async op=>({version:op.version}),async()=>({ok:true}),async(op,envelope)=>{
    acknowledged=true;assert.equal(op.path,'customers/c1');assert.equal(envelope.version.clock,1);
  });
  assert.equal(result.status,'drained');assert.equal(acknowledged,true);assert.equal(a.list().length,0);
});

test('outbox sends journal entries in logical-clock order, not path order',async()=>{
  const storage=memoryStorage(),a=outbox.createOutbox(storage),sent=[];
  a.enqueue('z-record',v(1));a.enqueue('a-record',v(2));a.enqueue('m-record',v(3));
  assert.deepEqual(a.list().map(x=>x.version.clock),[1,2,3]);
  const reloaded=outbox.createOutbox(storage);
  const result=await reloaded.drain(async op=>({version:op.version}),async(path,e)=>{sent.push([path,e.version.clock]);return {ok:true};});
  assert.equal(result.status,'drained');
  assert.deepEqual(sent,[['z-record',1],['a-record',2],['m-record',3]]);
});

test('outbox reconciliation replaces stale entries with the authoritative pending metadata',()=>{
  const storage=memoryStorage(),a=outbox.createOutbox(storage);
  a.enqueue('records/customers/c1',v(9));
  a.enqueue('records/policies/p1',v(3));
  a.reconcile([
    {path:'records/customers/c1',version:v(8)},
    {path:'records/types/t1',version:v(4)}
  ]);
  assert.deepEqual(a.list().map(x=>[x.path,x.version]),[
    ['records/types/t1',v(4)],
    ['records/customers/c1',v(8)]
  ]);
  const restored=outbox.createOutbox(storage);
  assert.deepEqual(restored.list().map(x=>[x.path,x.version]),a.list().map(x=>[x.path,x.version]));
});
test('outbox reconciliation validates its full snapshot before replacing existing queued changes',()=>{
  const a=outbox.createOutbox(memoryStorage());
  a.enqueue('records/customers/c1',v(2));
  assert.throws(()=>a.reconcile([{path:'',version:v(3)}]),/Pending operation/);
  assert.deepEqual(a.list().map(x=>[x.path,x.version]),[['records/customers/c1',v(2)]]);
});
