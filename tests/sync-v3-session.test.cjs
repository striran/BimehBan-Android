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
function setup(extra){
  const v3=migration.toV3(sample()),meta=engine.seedMeta(v3),streams=[];
  const values={},storage={getItem(k){return values[k]??null;},setItem(k,v){values[k]=v;}};
  if(extra&&extra.cursor)values['bb_sync_v3_cursors']=JSON.stringify(extra.cursor);
  if(extra&&extra.journalCursor)values['bb_sync_v3_journal_cursors']=JSON.stringify(extra.journalCursor);
  const outbox=outboxLib.createOutbox(storage);
  const sources=['aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb','cccccccccccccccccccccccccccccccc'];meta.rolloutDevices=sources;
  let remoteEnvelope=null,fetchCount=0;
  const requestSequence=extra&&Array.isArray(extra.requestSequence)?extra.requestSequence.slice():[];
  const requestCalls=[],errors=[];
  const transport={request:async(path,method,body,etag,query)=>{
    fetchCount++;requestCalls.push({path,method,query});
    if(String(path).indexOf('changesV2/')===0){if(extra&&extra.journalReadError)throw extra.journalReadError;return {data:extra&&extra.pollJournalData||null,etag:'journal-etag'};}
    if(path==='records/customers'&&extra&&Object.prototype.hasOwnProperty.call(extra,'remoteCustomers'))
      return {data:extra.remoteCustomers,etag:'customers-etag'};
    if(requestSequence.length)return requestSequence.shift();
    return {data:remoteEnvelope,etag:'record-etag'};
  },superviseStream:(path,handlers,opts)=>{const s={path,handlers,opts,stopped:false,reconnectDelay:null,reconnectNowCount:0,stop(){this.stopped=true;},reconnectNow(){this.reconnectNowCount++;},reconnectAfter(delay){this.reconnectDelay=delay;}};streams.push(s);return s;}};
  const sent=[];
  const sender={send:async(path,e)=>{sent.push(path);return extra&&typeof extra.send==='function'?extra.send(path,e):{ok:true};}};
  let current=meta,appliedState=null,appliedChangeContext=null;
  const sessionOptions={transport,core,engine,events,keyedEvents:keyed,outbox,sender,deviceId:sources[0],sources,cursorStore:storage,
    getMeta:()=>current,setMeta:m=>{current=m;},applyRemoteState:(s,m,changeContext)=>{appliedState=s;appliedChangeContext=changeContext||null;},onError:e=>errors.push(String(e&&e.message||e))};
  ['journalPollFirstDelay','journalPollInterval','flushRetryBaseDelay','setTimeout','clearTimeout'].forEach(key=>{if(extra&&extra[key]!==undefined)sessionOptions[key]=extra[key];});
  if(extra&&typeof extra.beforeRemoteApply==='function')sessionOptions.beforeRemoteApply=extra.beforeRemoteApply;
  if(extra&&typeof extra.observeRemote==='function')sessionOptions.observeRemote=extra.observeRemote;
  const session=sessionLib.createSession(sessionOptions);
  return {session,streams,sent,errors,outbox,requestCalls,getMeta:()=>current,setMeta:m=>{current=m;},getState:()=>appliedState,getChangeContext:()=>appliedChangeContext,getFetchCount:()=>fetchCount,setRemote:e=>{remoteEnvelope=e;}};
}
test('session subscribes only to the two peer journals and stops every stream',()=>{
  const x=setup();x.session.start();x.session.start();
  assert.equal(x.streams.length,4);
  assert.ok(!x.streams.some(s=>s.path==='changes/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'),'a device must not subscribe to its own journal');
  assert.ok(x.streams.some(s=>s.path==='changes/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'));
  assert.ok(x.streams.some(s=>s.path==='changes/cccccccccccccccccccccccccccccccc'));
  assert.ok(x.streams.some(s=>s.path==='changesV2/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'));
  assert.ok(x.streams.some(s=>s.path==='changesV2/cccccccccccccccccccccccccccccccc'));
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
  const earlier=core.stamp({id:'c1',name:'Earlier'},19,'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
  stream.handlers.onData({event:'put',data:{path:'/',data:{[sessionLib.eventKey(19)]:{path:'records/customers/c1',version:earlier.version},[key]:{path:'records/customers/c1',version:remote.version}}}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(x.getState().data.customers[0].name,'Remote');
  assert.deepEqual(x.getChangeContext(),{path:'records/customers/c1',source:'peer-journal'},'the UI receives the exact touched record path, not a request to rescan every collection');
  assert.equal(x.session.getCursors()['bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'],20);
  assert.equal(x.getFetchCount(),1);
  assert.equal(x.sent.length,0);
  x.session.stop();
});
test('peer journal revisions advance the local logical clock before pre-apply tracking',async()=>{
  const source='bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  const receiver='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const clock=core.createClock(receiver,10),observed=[];
  const remote=core.stamp({id:'c1',name:'Peer revision'},200,source);
  const x=setup({
    observeRemote:envelope=>{observed.push(envelope.version.clock);clock.observe(envelope);},
    beforeRemoteApply:async()=>{
      const next=clock.next({id:'local-edit',name:'Local edit'});
      assert.ok(next.version.clock>remote.version.clock,'local tracking must allocate a clock newer than the just-received peer revision');
    }
  });
  x.session.start();
  x.setRemote(remote);
  const stream=x.streams.find(item=>item.path==='changesV2/'+source);
  const key='-O012345678901234567';
  stream.handlers.onData({event:'put',data:{path:'/'+key,data:{path:'records/customers/c1',version:remote.version}}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(observed,[200]);
  assert.ok(clock.current()>200);
  assert.equal(x.getState().data.customers[0].name,'Peer revision');
  x.session.stop();
});

test('session tracks a new local customer before a peer event can replace app state',async()=>{
  let x;
  x=setup({beforeRemoteApply:async()=>{
    const source=x.getMeta().rolloutDevices[0];
    const local=engine.materializeData(x.getMeta(),core);
    local.data.customers.push({id:'local-new',name:'Local customer'});
    local.data.order.unshift('local-new');
    const tracked=engine.trackData(local.data,x.getMeta(),core.createClock(source,100),local.settings);
    x.setMeta(tracked.meta);
  }});
  x.session.start();
  const remote=core.stamp({id:'c1',name:'Remote'},20,'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
  x.setRemote(remote);
  const stream=x.streams.find(s=>s.path==='changes/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
  stream.handlers.onData({event:'put',data:{path:'/',data:{[sessionLib.eventKey(20)]:{path:'records/customers/c1',version:remote.version}}}});
  await new Promise(resolve=>setImmediate(resolve));
  const names=x.getState().data.customers.map(row=>row.name);
  assert.ok(names.includes('Remote'),'the peer update should still be applied');
  assert.ok(names.includes('Local customer'),'the new local customer must survive the peer update');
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

test('session schedules a second flush when a new operation arrives during an active drain',async()=>{
  const base=setup(),meta=base.getMeta(),source=meta.rolloutDevices[0];
  const a=core.stamp({id:'c1',name:'A'},30,source),b=core.stamp({id:'c2',name:'B'},31,source);
  meta.records.customers.c1=a;meta.records.customers.c2=b;
  const queue=[{path:'records/customers/c1',version:a.version},{path:'records/customers/c2',version:b.version}];
  let releaseFirst,signalStarted;const started=new Promise(resolve=>{signalStarted=resolve;}),sent=[];
  const outbox={drain:async(resolve,send,ack)=>{
    const op=queue.shift();if(!op)return {status:'drained'};
    const envelope=resolve(op),result=await send(op.path,envelope);
    if(result.ok)ack(op,envelope);
    return {status:'drained'};
  }};
  const session=sessionLib.createSession({
    transport:{request:async()=>({data:null,etag:'e'}),superviseStream:()=>({stop(){},reconnectNow(){}})},
    core,engine,events,keyedEvents:keyed,outbox,deviceId:source,sources:meta.rolloutDevices,cursorStore:{getItem:()=>null,setItem:()=>{}},
    sender:{send:async path=>{sent.push(path);if(sent.length===1){signalStarted();return new Promise(resolve=>{releaseFirst=()=>resolve({ok:true});});}return {ok:true};}},
    getMeta:()=>meta,setMeta:()=>{},applyRemoteState:()=>{}
  });
  session.start();await started;
  const busy=await session.flush();assert.equal(busy.status,'busy');
  releaseFirst();
  await new Promise(resolve=>setTimeout(resolve,20));
  assert.deepEqual(sent,['records/customers/c1','records/customers/c2']);
  session.stop();base.session.stop();
});

test('idle session performs no full-state reads or record fetches',async()=>{
  const x=setup();x.session.start();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(x.getFetchCount(),0);assert.equal(x.sent.length,0);
  assert.equal(x.streams.length,4);x.session.stop();
});

test('session receives Firebase-generated journal keys independently of legacy cursors',async()=>{
  const source='bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  const previous='-O012345678901234566',key='-O012345678901234567';
  const x=setup({cursor:{[source]:20},journalCursor:{[source]:previous}});
  const remote=core.stamp({id:'c1',name:'Remote from journal stream'},20,source);
  x.setRemote(remote);
  x.session.start();
  const stream=x.streams.find(s=>s.path==='changesV2/'+source);
  assert.ok(stream.opts.query.includes('startAt=%22'+previous+'%22'),'peer journal replay includes the last push key to avoid a gap');
  stream.handlers.onData({event:'put',data:{path:'/'+key,data:{path:'records/customers/c1',version:remote.version}}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(x.getState().data.customers[0].name,'Remote from journal stream');
  assert.equal(x.getFetchCount(),1);
  assert.equal(x.session.getJournalCursors()[source],key);
  x.session.stop();
});

test('journal record that is briefly behind is fetched again before cursor advances',async()=>{
  const source='bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  const previous='-O012345678901234566',key='-O012345678901234567';
  const old=core.stamp({id:'c1',name:'Old replica'},19,source);
  const remote=core.stamp({id:'c1',name:'Current record'},20,source);
  const x=setup({journalCursor:{[source]:previous},requestSequence:[
    {data:old,etag:'old-etag'},
    {data:remote,etag:'current-etag'}
  ]});
  x.session.start();
  const stream=x.streams.find(s=>s.path==='changesV2/'+source);
  stream.handlers.onData({event:'put',data:{path:'/'+key,data:{path:'records/customers/c1',version:remote.version}}});
  await new Promise(resolve=>setTimeout(resolve,180));
  assert.equal(x.getState().data.customers[0].name,'Current record');
  assert.equal(x.getFetchCount(),2);
  assert.deepEqual(x.errors,[]);
  assert.equal(x.session.getJournalCursors()[source],key);
  x.session.stop();
});

test('persistent journal-record mismatch is durably deferred without blocking the journal cursor',async()=>{
  const source='bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  const previous='-O012345678901234566',key='-O012345678901234567';
  const old=core.stamp({id:'c1',name:'Older record'},19,'cccccccccccccccccccccccccccccccc');
  const expected=core.stamp({id:'c1',name:'Journal version'},20,source);
  const x=setup({journalCursor:{[source]:previous},requestSequence:[
    {data:old,etag:'old-1'},{data:old,etag:'old-2'},{data:old,etag:'old-3'},{data:old,etag:'old-4'}
  ]});
  x.session.start();
  const stream=x.streams.find(s=>s.path==='changesV2/'+source);
  const event={event:'put',data:{path:'/'+key,data:{path:'records/customers/c1',version:expected.version}}};
  stream.handlers.onData(event);
  await new Promise(resolve=>setTimeout(resolve,1250));
  assert.equal(x.getState(),null,'a stale record must not be applied as the newer journal revision');
  assert.equal(x.getFetchCount(),4);
  assert.equal(x.session.getJournalCursors()[source],key,'the journal cursor advances only after the stale pointer is durably deferred');
  assert.deepEqual(x.session.getDeferredJournal(source),[{key:key,item:{path:'records/customers/c1',version:expected.version}}]);
  assert.deepEqual(x.errors,[],'a deferred stale record is visible as a warning/status, not a stream-stopping error');
  assert.equal(stream.reconnectDelay,null,'a stale record must not force a replay of the whole journal');
  assert.equal(stream.reconnectNowCount,0);
  x.session.stop();
});

test('stale order journal event is deferred while a later customer record event is applied',async()=>{
  const source='bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  const previous='-O012345678901234566';
  const keyOrder='-O012345678901234567';
  const keyCustomer='-O012345678901234568';
  const other='cccccccccccccccccccccccccccccccc';
  const oldOrder=core.stamp(['c1'],19,other);
  const expectedOrder=core.stamp(['c1','c2'],20,source);
  const newCustomer=core.stamp({id:'c2',name:'Customer from journal'},21,source);
  const x=setup({journalCursor:{[source]:previous},requestSequence:[
    {data:oldOrder,etag:'old-1'},{data:oldOrder,etag:'old-2'},{data:oldOrder,etag:'old-3'},{data:oldOrder,etag:'old-4'},
    {data:newCustomer,etag:'customer'}
  ]});
  x.session.start();
  const stream=x.streams.find(s=>s.path==='changesV2/'+source);
  stream.handlers.onData({event:'put',data:{path:'/',data:{
    [keyOrder]:{path:'order/customers',version:expectedOrder.version},
    [keyCustomer]:{path:'records/customers/c2',version:newCustomer.version}
  }}});
  await new Promise(resolve=>setTimeout(resolve,1250));
  assert.ok(x.getState().data.customers.some(row=>row.id==='c2'),'the independent customer record must arrive despite the stale order pointer');
  assert.equal(x.session.getJournalCursors()[source],keyCustomer);
  assert.equal(x.session.getDeferredJournal(source).length,1);
  assert.deepEqual(x.errors,[]);
  const unrelatedCustomer=core.stamp({id:'c3',name:'Unrelated later customer'},22,source);
  x.setRemote(unrelatedCustomer);
  const fetchesBeforeUnrelated=x.getFetchCount();
  const keyUnrelated='-O012345678901234569';
  stream.handlers.onData({event:'put',data:{path:'/'+keyUnrelated,data:{path:'records/customers/c3',version:unrelatedCustomer.version}}});
  await new Promise(resolve=>setTimeout(resolve,80));
  assert.equal(x.getFetchCount(),fetchesBeforeUnrelated+1,'unrelated journal events must not trigger extra reads of deferred paths');
  assert.equal(x.session.getDeferredJournal(source).length,1,'the deferred order pointer stays pending');
  x.setRemote(expectedOrder);
  const keyLater='-O012345678901234570';
  stream.handlers.onData({event:'put',data:{path:'/'+keyLater,data:{path:'order/customers',version:expectedOrder.version}}});
  await new Promise(resolve=>setTimeout(resolve,80));
  assert.equal(x.session.getDeferredJournal(source).length,0,'the saved pointer is removed only after its current record is successfully applied');
  assert.ok(x.getState().data.customers.some(row=>row.id==='c2'));
  assert.equal(x.session.getJournalCursors()[source],keyLater);
  x.session.stop();
});


test('journal polling fallback receives a missing customer while the live journal stream is offline',async()=>{
  const source='bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  const previous='-O012345678901234566',key='-O012345678901234567';
  const remote=core.stamp({id:'c-polled',name:'Recovered through journal polling'},30,source);
  const x=setup({
    journalCursor:{[source]:previous},
    pollJournalData:{[key]:{path:'records/customers/c-polled',version:remote.version}},
    journalPollFirstDelay:10,
    journalPollInterval:60000
  });
  x.setRemote(remote);
  x.session.start();
  const stream=x.streams.find(item=>item.path==='changesV2/'+source);
  stream.handlers.onError(new TypeError('Failed to fetch'));
  await new Promise(resolve=>setTimeout(resolve,80));
  assert.ok(x.getState().data.customers.some(row=>row.id==='c-polled'),
    'the incremental pull fallback should apply the journaled customer');
  assert.equal(x.session.getJournalCursors()[source],key,
    'the journal cursor should advance only after the record has been applied');
  const poll=x.requestCalls.find(call=>call.path==='changesV2/'+source);
  assert.ok(poll,'a small GET of the peer journal should be used while SSE is unavailable');
  assert.ok(poll.query.includes('startAt=%22'+previous+'%22'),
    'polling must resume from the durable journal cursor rather than reading a full snapshot');
  assert.ok(poll.query.includes('limitToFirst=50'),
    'the fallback should use bounded pages to cap bandwidth after long offline periods');
  x.session.stop();
});

test('read-only customer snapshot check surfaces an equal-clock conflict without changing sync data or cursors',async()=>{
  const source='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const peer='bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  const local=core.tombstone(72,source,{clock:71,device:source});
  const remote=core.stamp({id:'c1',name:'Cloud active copy'},72,peer,{clock:71,device:peer});
  const x=setup({remoteCustomers:{c1:remote}});
  const meta=x.getMeta();
  meta.records.customers.c1=local;
  x.setMeta(meta);
  const legacyBefore=x.session.getCursors();
  const journalBefore=x.session.getJournalCursors();
  const result=await x.session.reconcileCustomerConflicts();
  assert.deepEqual(result,{status:'ok',checked:1,found:1,added:1});
  const conflict=x.getMeta().conflicts[0];
  assert.equal(conflict.scope,'records/customers');
  assert.equal(conflict.id,'c1');
  assert.equal(conflict.local.deleted,true);
  assert.equal(conflict.remote.deleted,false);
  assert.equal(conflict.local.version.clock,conflict.remote.version.clock);
  assert.deepEqual(x.session.getCursors(),legacyBefore,'the read-only check must not move legacy cursors');
  assert.deepEqual(x.session.getJournalCursors(),journalBefore,'the read-only check must not move journal cursors');
  assert.equal(x.outbox.list().length,0,'the check must not queue any writes');
  assert.equal(x.sent.length,0,'the check must never publish a selected copy');
  assert.equal(x.getState(),null,'the check must not replace the app data');
  assert.ok(x.requestCalls.some(call=>call.path==='records/customers'&&call.method==='GET'&&!call.query),
    'one plain read of the customer envelope collection is sufficient');
  x.session.stop();
});
test('customer snapshot check does not create a conflict when different-device revisions have identical content',async()=>{
  const source='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const peer='bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  const local=core.stamp({id:'c1',name:'Same'},72,source);
  const remote=core.stamp({id:'c1',name:'Same'},72,peer);
  const x=setup({remoteCustomers:{c1:remote}});
  const meta=x.getMeta();meta.records.customers.c1=local;x.setMeta(meta);
  const result=await x.session.reconcileCustomerConflicts();
  assert.deepEqual(result,{status:'ok',checked:1,found:0,added:0});
  assert.equal(x.getMeta().conflicts.length,0);
  x.session.stop();
});
test('diagnostic report identifies Firebase HTTP errors instead of collapsing them into other',async()=>{
  const x=setup({journalReadError:new Error('Firebase RTDB GET changesV2/peer: Firebase HTTP 400: Index not defined')});
  const report=await x.session.diagnose();
  assert.ok(report.sources.every(item=>item.peekError==='http-400'));
  assert.equal(report.ownJournalError,'http-400');
});
test('session diagnostics show unread peer journal pointers and pending outbox without changing cursors',async()=>{
  const source='bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  const previous='-O012345678901234566',key='-O012345678901234567';
  const remote=core.stamp({id:'c-diag',name:'Diagnostic customer'},31,source);
  const x=setup({
    journalCursor:{[source]:previous},
    pollJournalData:{[key]:{path:'records/customers/c-diag',version:remote.version}}
  });
  const local=core.stamp({id:'local-pending',name:'Local pending'},32,'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
  x.outbox.enqueue('records/customers/local-pending',local.version);
  const before=x.session.getJournalCursors()[source];
  const report=await x.session.diagnose();
  const peer=report.sources.find(item=>item.source===source);
  assert.ok(peer,'diagnostics should include each other device');
  assert.equal(peer.journalCursor,previous,'the diagnostic read must not advance the durable journal cursor');
  assert.equal(peer.unreadEvents.length,1,'an unread Firebase journal pointer should be visible');
  assert.equal(peer.unreadEvents[0].path,'records/customers/c-diag');
  assert.equal(peer.unreadEvents[0].version.clock,31);
  assert.equal(report.outbox.length,1,'pending local work should be included');
  assert.equal(report.outbox[0].path,'records/customers/local-pending');
  assert.equal(x.session.getJournalCursors()[source],before);
  assert.ok(x.requestCalls.some(call=>call.path==='changesV2/'+source&&call.query.includes('limitToFirst=50')&&call.query.includes('startAt=%22'+previous+'%22')),
    'peer journal inspection must be cursor-based and bounded');
  assert.ok(x.requestCalls.some(call=>call.path==='changesV2/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'&&call.query.includes('limitToLast=25')),
    'the diagnostic should inspect the local device journal tail');
});
test('outbox automatically retries a retained local change after a transient network failure',async()=>{
  let sends=0;
  const source='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const x=setup({
    flushRetryBaseDelay:10,
    send:async()=>{sends++;if(sends===1)throw new TypeError('Failed to fetch');return {ok:true};}
  });
  x.session.start();
  await new Promise(resolve=>setImmediate(resolve));
  const meta=x.getMeta(),state=engine.materializeData(meta,core),clock=core.createClock(source,100);
  state.data.customers[0].name='Retried local edit';
  const tracked=engine.trackData(state.data,meta,clock,state.settings);
  x.setMeta(tracked.meta);
  tracked.operations.forEach(op=>x.outbox.enqueue(op.path,op.version));
  const first=await x.session.flush();
  assert.equal(first.status,'error');
  assert.equal(x.outbox.list().length,1,'failed send must remain in the durable outbox');
  await new Promise(resolve=>setTimeout(resolve,80));
  assert.equal(sends,2,'the app should retry the send automatically without a manual Sync Now action');
  assert.equal(x.outbox.list().length,0,'only the acknowledged operation should leave the outbox');
  x.session.stop();
});
