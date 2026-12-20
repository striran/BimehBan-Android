'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const core=require('../docs/sync-v3-core.js');
const migration=require('../docs/sync-v3-migration.js');
const engine=require('../docs/sync-v3-engine.js');
const events=require('../docs/sync-v3-events.js');
const keyed=require('../docs/sync-v3-keyed-events.js');
const outboxLib=require('../docs/sync-v3-outbox.js');
const senderLib=require('../docs/sync-v3-sender.js');
const sessionLib=require('../docs/sync-v3-session.js');
function sample(){return {schema:2,data:{customers:[{id:'c1',name:'Old'}],policies:[],types:[],rem:[],views:[],campaigns:[],claims:[],files:[],order:['c1'],logos:{},tint:{},tomb:{}},settings:{theme:'dark'},settingsMeta:{theme:1},mapMeta:{logos:{},tint:{}}};}
function setup(){
  const v3=migration.toV3(sample()),meta=engine.seedMeta(v3),streams=[];
  const storage={v:null,getItem(){return this.v;},setItem(k,v){this.v=v;}};
  const outbox=outboxLib.createOutbox(storage);
  const transport={superviseStream:(path,handlers)=>{const s={path,handlers,stopped:false,stop(){this.stopped=true;}};streams.push(s);return s;}};
  const sent=[];
  const sender={send:async(path,e)=>{sent.push(path);return {ok:true};}};
  let current=meta,appliedState=null;
  const session=sessionLib.createSession({transport,core,engine,events,keyedEvents:keyed,outbox,sender,
    getMeta:()=>current,setMeta:m=>{current=m;},applyRemoteState:s=>{appliedState=s;}});
  return {session,streams,sent,getMeta:()=>current,getState:()=>appliedState};
}
test('session subscribes to record and keyed nodes and stops every stream',()=>{
  const x=setup();x.session.start();
  assert.equal(x.streams.length,12);
  assert.ok(x.streams.some(s=>s.path==='records/customers'));
  assert.ok(x.streams.some(s=>s.path==='settings'));
  x.session.stop();
  assert.equal(x.streams.every(s=>s.stopped),true);
});
test('session applies remote customer changes to state without local re-upload',async()=>{
  const x=setup();x.session.start();
  const remote=core.stamp({id:'c1',name:'Remote'},20,'pc');
  const stream=x.streams.find(s=>s.path==='records/customers');
  stream.handlers.onData({event:'put',data:{path:'/c1',data:remote}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(x.getState().data.customers[0].name,'Remote');
  assert.equal(x.sent.length,0);
  x.session.stop();
});
test('session flushes queued changes and acknowledges their base version',async()=>{
  const x=setup(),clock=core.createClock('phone',30);
  const meta=x.getMeta();
  const state=engine.materializeData(meta,core);state.customers[0].name='Changed';
  const tracked=engine.trackData(state,meta,clock,state.settings);
  tracked.operations.forEach(o=>x.session.isStopped()===false&&x.getMeta());
  // Seed the durable queue and metadata as a local edit before starting the session.
  tracked.operations.forEach(o=>x.getMeta().records.customers.c1&&x.getMeta().records.customers.c1.version);
  const q=x.session;
  // The coordinator reads the metadata callback, so install the tracked metadata.
  const result=tracked.operations[0];
  const storage={v:null,getItem(){return this.v;},setItem(k,v){this.v=v;}};
  const queue=outboxLib.createOutbox(storage);queue.enqueue(result.path,result.version);
  // A second session uses the populated queue to exercise the drain path.
  const sent=[];
  const fakeTransport={superviseStream:()=>({stop(){}})};
  const second=sessionLib.createSession({transport:fakeTransport,core,engine,events,keyedEvents:keyed,outbox:queue,
    sender:{send:async(path)=>{sent.push(path);return {ok:true};}},
    getMeta:()=>tracked.meta,setMeta:m=>{tracked.meta=m;},applyRemoteState:()=>{}});
  second.start();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(sent,['records/customers/c1']);
  assert.deepEqual(engine.resolveOperation(tracked.meta,result).baseVersion,engine.resolveOperation(tracked.meta,result).version);
  second.stop();q.stop();
});
