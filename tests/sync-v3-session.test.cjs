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
  const values={},storage={getItem(k){return values[k]??null;},setItem(k,v){values[k]=v;}};
  const outbox=outboxLib.createOutbox(storage);
  const sources=['aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb','cccccccccccccccccccccccccccccccc'];meta.rolloutDevices=sources;
  let remoteEnvelope=null;
  const transport={request:async(path)=>({data:remoteEnvelope,etag:'record-etag'}),superviseStream:(path,handlers,opts)=>{const s={path,handlers,opts,stopped:false,stop(){this.stopped=true;},reconnectNow(){}};streams.push(s);return s;}};
  const sent=[];
  const sender={send:async(path,e)=>{sent.push(path);return {ok:true};}};
  let current=meta,appliedState=null;
  const session=sessionLib.createSession({transport,core,engine,events,keyedEvents:keyed,outbox,sender,deviceId:sources[0],sources,cursorStore:storage,
    getMeta:()=>current,setMeta:m=>{current=m;},applyRemoteState:s=>{appliedState=s;}});
  return {session,streams,sent,getMeta:()=>current,getState:()=>appliedState,setRemote:e=>{remoteEnvelope=e;}};
}
test('session subscribes to three cursor journals and stops every stream',()=>{
  const x=setup();x.session.start();x.session.start();
  assert.equal(x.streams.length,3);
  assert.ok(x.streams.some(s=>s.path==='changes/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'));
  assert.ok(x.streams.every(s=>s.opts.query.includes('orderBy=%22$key%22')));
  x.session.stop();
  assert.equal(x.streams.every(s=>s.stopped),true);
});
test('session applies remote customer changes to state without local re-upload',async()=>{
  const x=setup();x.session.start();
  const remote=core.stamp({id:'c1',name:'Remote'},20,'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
  x.setRemote(remote);
  const stream=x.streams.find(s=>s.path==='changes/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
  const key=sessionLib.eventKey(20);
  stream.handlers.onData({event:'put',data:{path:'/',data:{[key]:{path:'records/customers/c1',version:remote.version}}}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(x.getState().data.customers[0].name,'Remote');
  assert.equal(x.session.getCursors()['bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'],20);
  assert.equal(x.sent.length,0);
  x.session.stop();
});
test('session flushes queued changes and acknowledges their base version',async()=>{
  const x=setup(),clock=core.createClock('phone',30);
  const meta=x.getMeta();
  const state=engine.materializeData(meta,core);state.data.customers[0].name='Changed';
  const tracked=engine.trackData(state.data,meta,clock,state.settings);
  const q=x.session;
  const result=tracked.operations[0];
  const values={},storage={getItem(k){return values[k]??null;},setItem(k,v){values[k]=v;}};
  const queue=outboxLib.createOutbox(storage);queue.enqueue(result.path,result.version);
  // A second session uses the populated queue to exercise the drain path.
  const sent=[];
  const fakeTransport={request:async()=>({data:null,etag:'e'}),superviseStream:()=>({stop(){},reconnectNow(){}})};
  const second=sessionLib.createSession({transport:fakeTransport,core,engine,events,keyedEvents:keyed,outbox:queue,deviceId:tracked.meta.rolloutDevices[0],sources:tracked.meta.rolloutDevices,cursorStore:storage,
    sender:{send:async(path)=>{sent.push(path);return {ok:true};}},
    getMeta:()=>tracked.meta,setMeta:m=>{tracked.meta=m;},applyRemoteState:()=>{}});
  second.start();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(sent,['records/customers/c1']);
  assert.deepEqual(engine.resolveOperation(tracked.meta,result).baseVersion,engine.resolveOperation(tracked.meta,result).version);
  second.stop();q.stop();
});
