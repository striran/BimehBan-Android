'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const migration=require('../docs/sync-v3-migration.js');
const core=require('../docs/sync-v3-core.js');
const engine=require('../docs/sync-v3-engine.js');
const events=require('../docs/sync-v3-events.js');
const keyed=require('../docs/sync-v3-keyed-events.js');
function sample(){
  return {schema:2,data:{customers:[{id:'c1',name:'A',_u:10}],policies:[{id:'p1',customerId:'c1'}],rem:[{id:'r1',customerId:'c1',title:'Reminder'}],
    types:[{id:'t1',name:'Type'}],views:[],campaigns:[],claims:[],files:[{id:'f1',img:'data:image/png;base64,AAAA'}],
    order:['c1'],logos:{logoA:'data:image/png;base64,BBBB'},tint:{logoA:'#abc'},tomb:{}},
    settings:{theme:'dark',currency:'toman',agency:'Base agency'},settingsMeta:{theme:10,currency:10,agency:10},mapMeta:{logos:{logoA:10},tint:{logoA:10}}};
}
function seeded(){
  const v3=migration.toV3(sample());
  return {v3,meta:engine.seedMeta(v3),state:sample()};
}
test('hash utility safely handles an undefined JSON value from a missing optional field',()=>{
  assert.doesNotThrow(()=>engine.hash(undefined));
  assert.equal(engine.hash(undefined),engine.hash(null));
});

test('seeded v3 state produces no false local changes',()=>{
  const x=seeded(),clock=core.createClock('phone',100);
  const result=engine.trackData(x.state.data,x.meta,clock,x.state.settings);
  assert.equal(result.operations.length,0);
});
test('receiving a new customer does not create a false collection-order edit before its peer order event',()=>{
  const x=seeded();
  const remote=core.stamp({id:'c2',name:'Remote customer',_u:20},101,'peer-device');
  const applied=engine.applyRemoteV3Event(x.meta,{event:'put',data:{path:'/records/customers/c2',data:remote}},core,events,keyed);
  assert.equal(applied.remoteApplied,true);
  const state=engine.materializeData(applied.meta,core);
  assert.deepEqual(state.data.customers.map(row=>row.id),['c1','c2']);
  const tracked=engine.trackData(state.data,applied.meta,core.createClock('phone',100),state.settings);
  assert.equal(tracked.operations.some(operation=>operation.path==='order/customers'),false,
    'the appended record is already implied by materialization and must not be re-published as a local reorder');
  assert.equal(tracked.operations.some(operation=>operation.path==='records/customers/c2'),false);
});

test('empty arrays restored by app migration do not enqueue false local record edits',()=>{
  const x=seeded(),clock=core.createClock('phone',100);
  delete x.meta.records.customers.c1.value.fields;
  delete x.meta.records.customers.c1.value.interactions;
  delete x.meta.records.customers.c1.value.notesLog;
  delete x.meta.records.policies.p1.value.fields;
  delete x.meta.records.policies.p1.value.installments;
  x.state.data.customers[0].fields=[];x.state.data.customers[0].interactions=[];x.state.data.customers[0].notesLog=[];
  x.state.data.policies[0].fields=[];x.state.data.policies[0].installments=[];
  const result=engine.trackData(x.state.data,x.meta,clock,x.state.settings);
  assert.equal(result.operations.length,0);
});
test('editing one customer queues only that record and does not include unrelated files',()=>{
  const x=seeded(),clock=core.createClock('phone',100);
  x.state.data.customers[0].name='Changed';
  const result=engine.trackData(x.state.data,x.meta,clock,x.state.settings);
  assert.deepEqual(result.operations.map(o=>o.path),['records/customers/c1']);
  assert.ok(result.meta.records.customers.c1.baseVersion);
});
test('adding a CRM interaction to a customer creates an offline record operation',()=>{
  const x=seeded(),clock=core.createClock('phone',100);
  x.state.data.customers[0].interactions=[{id:'i-offline',at:123,kind:'یادداشت',body:'آزمایش آفلاین'}];
  const result=engine.trackData(x.state.data,x.meta,clock,x.state.settings);
  assert.deepEqual(result.operations.map(o=>o.path),['records/customers/c1']);
  assert.equal(result.meta.records.customers.c1.value.interactions[0].body,'آزمایش آفلاین');
  assert.equal(result.meta.records.customers.c1.version.device,'phone');
});

test('a missing local record is restored instead of becoming a tombstone without explicit delete authorization',()=>{
  const x=seeded(),clock=core.createClock('phone',100);
  const original=JSON.parse(JSON.stringify(x.state.data.customers[0]));
  x.state.data.customers=[];
  const result=engine.trackData(x.state.data,x.meta,clock,x.state.settings);
  assert.deepEqual(result.operations,[]);
  assert.deepEqual(result.restored,[{collection:'customers',id:'c1'}]);
  assert.deepEqual(x.state.data.customers,[original]);
  assert.equal(result.meta.records.customers.c1.deleted,false);
});
test('deleting a record creates a tombstone only with explicit delete authorization',()=>{
  const x=seeded(),clock=core.createClock('phone',100);
  x.state.data.customers=[];
  const result=engine.trackData(x.state.data,x.meta,clock,x.state.settings,{authorizedDeletes:{'customers/c1':true}});
  assert.equal(result.operations.some(o=>o.path==='records/customers/c1'),true);
  assert.equal(result.meta.records.customers.c1.deleted,true);
});
test('unconfirmed removals across collections are restored without publishing delete operations',()=>{
  const x=seeded(),clock=core.createClock('phone',100);
  x.state.data.customers=[];x.state.data.policies=[];
  const result=engine.trackData(x.state.data,x.meta,clock,x.state.settings);
  assert.deepEqual(result.restored,[{collection:'customers',id:'c1'},{collection:'policies',id:'p1'}]);
  assert.deepEqual(x.state.data.customers.map(row=>row.id),['c1']);
  assert.deepEqual(x.state.data.policies.map(row=>row.id),['p1']);
  assert.equal(result.operations.some(o=>o.path==='records/customers/c1'||o.path==='records/policies/p1'),false);
});

test('a committed customer tombstone cascades to its policies and reminders before the peer publishes state',()=>{
  const x=seeded(),base=x.meta.records.customers.c1;
  x.meta.records.customers.c1=core.tombstone(base.version.clock+1,'remote-device',base.version);
  const remoteState=engine.materializeData(x.meta,core);
  assert.deepEqual(remoteState.data.customers,[]);
  assert.equal(remoteState.data.policies.length,1);
  assert.equal(remoteState.data.rem.length,1);
  const result=engine.trackData(remoteState.data,x.meta,core.createClock('phone',200),remoteState.settings);
  assert.deepEqual(result.cascaded,[
    {collection:'policies',id:'p1',customerId:'c1'},
    {collection:'rem',id:'r1',customerId:'c1'}
  ]);
  assert.equal(result.meta.records.policies.p1.deleted,true);
  assert.equal(result.meta.records.rem.r1.deleted,true);
  assert.ok(result.operations.some(operation=>operation.path==='records/policies/p1'));
  assert.ok(result.operations.some(operation=>operation.path==='records/rem/r1'));
  const finalState=engine.materializeData(result.meta,core);
  assert.deepEqual(finalState.data.policies,[]);
  assert.deepEqual(finalState.data.rem,[]);
});

test('a late-arriving policy cannot outlive an already deleted customer',()=>{
  const x=seeded(),customerBase=x.meta.records.customers.c1,policyBase=x.meta.records.policies.p1;
  x.meta.records.customers.c1=core.tombstone(customerBase.version.clock+1,'remote-device',customerBase.version);
  x.meta.records.policies.p1=core.stamp({id:'p1',customerId:'c1'},customerBase.version.clock+3,'late-device',policyBase.version);
  const state=engine.materializeData(x.meta,core);
  assert.equal(state.data.customers.length,0);
  assert.equal(state.data.policies.length,1);
  const result=engine.trackData(state.data,x.meta,core.createClock('phone',200),state.settings);
  assert.equal(result.meta.records.policies.p1.deleted,true);
  assert.deepEqual(engine.materializeData(result.meta,core).data.policies,[]);
});


test('a customer deletion conflict does not cascade until the deletion is resolved',()=>{
  const x=seeded(),base=x.meta.records.customers.c1;
  const local=core.stamp({...base.value,name:'edited customer'},base.version.clock+2,'local-device',base.version);
  const remote=core.tombstone(base.version.clock+1,'remote-device',base.version);
  x.meta.records.customers.c1=remote;
  x.meta.conflicts.push({scope:'records/customers',collection:'customers',id:'c1',local,remote,baseVersion:base.version,key:'customer-delete-conflict'});
  const conflictedState=engine.materializeData(x.meta,core);
  const held=engine.trackData(conflictedState.data,x.meta,core.createClock('phone',200),conflictedState.settings);
  assert.equal(held.meta.records.policies.p1.deleted,false);
  assert.equal(held.meta.records.rem.r1.deleted,false);
  assert.deepEqual(held.cascaded,[]);
  held.meta.conflicts=[];
  const resolved=engine.trackData(conflictedState.data,held.meta,core.createClock('phone',300),conflictedState.settings);
  assert.equal(resolved.meta.records.policies.p1.deleted,true);
  assert.equal(resolved.meta.records.rem.r1.deleted,true);
  assert.equal(resolved.cascaded.length,2);
});

test('a missing customer without a committed tombstone does not trigger destructive orphan cleanup',()=>{
  const x=seeded();
  x.state.data.policies[0].customerId='unknown-customer';
  const result=engine.trackData(x.state.data,x.meta,core.createClock('phone',100),x.state.settings);
  assert.equal(result.meta.records.policies.p1.deleted,false);
  assert.equal(x.state.data.policies.length,1);
  assert.equal(x.state.data.policies[0].customerId,'unknown-customer');
  assert.deepEqual(result.cascaded,[]);
});

test('editing an existing file image is detected as a record change',()=>{
  const x=seeded(),clock=core.createClock('phone',100);
  x.state.data.files[0].img='data:image/png;base64,CCCC';
  const result=engine.trackData(x.state.data,x.meta,clock,x.state.settings);
  assert.deepEqual(result.operations.map(o=>o.path),['records/files/f1']);
});
test('settings, map deletion and custom order are tracked independently',()=>{
  const x=seeded(),clock=core.createClock('phone',100);
  x.state.settings.agency='light';delete x.state.data.logos.logoA;x.state.data.order=['c9'];
  const result=engine.trackData(x.state.data,x.meta,clock,x.state.settings);
  const paths=result.operations.map(o=>o.path).sort();
  assert.deepEqual(paths,['maps/logos/logoA','order/customerOrder','settings/agency']);
});
test('materialization restores collections, maps, settings and explicit order',()=>{
  const x=seeded(),out=engine.materializeData(x.meta,core);
  assert.deepEqual(out.data.customers,x.state.data.customers);
  assert.deepEqual(out.data.order,x.state.data.order);
  assert.deepEqual(out.settings,engine.sharedSettings(x.state.settings));
  assert.deepEqual(out.data.logos,x.state.data.logos);
});
test('local tracking rejects duplicate ids rather than losing records',()=>{
  const x=seeded(),clock=core.createClock('phone',100);
  x.state.data.customers.push({id:'c1',name:'duplicate'});
  assert.throws(()=>engine.trackData(x.state.data,x.meta,clock,x.state.settings),/Duplicate record id/);
});

test('remote stream update applies to clean local data and refreshes the local hash',()=>{
  const x=seeded(),clock=core.createClock('phone',100);
  const remote=core.stamp({id:'c1',name:'Remote',_u:10},101,'pc');
  const event={event:'put',data:{path:'/c1',data:remote}};
  const applied=engine.applyRemoteCollectionEvent(x.meta,'customers',event,core,require('../docs/sync-v3-events.js'));
  assert.equal(applied.conflicts.length,0);
  assert.equal(applied.remoteApplied,true);
  const state=engine.materializeData(applied.meta,core);
  assert.equal(state.data.customers[0].name,'Remote');
  const tracked=engine.trackData(state.data,applied.meta,clock,state.settings);
  assert.equal(tracked.operations.length,0);
});
test('offline conflict is retained and choosing remote clears its queued local revision',()=>{
  const x=seeded(),clock=core.createClock('phone',100);
  x.state.data.customers[0].name='Offline';
  const tracked=engine.trackData(x.state.data,x.meta,clock,x.state.settings);
  const storage={v:null,getItem(){return this.v;},setItem(k,v){this.v=v;}};
  const outbox=require('../docs/sync-v3-outbox.js').createOutbox(storage);
  tracked.operations.forEach(o=>outbox.enqueue(o.path,o.version));
  const remote=core.stamp({id:'c1',name:'Online',_u:10},102,'pc');
  const applied=engine.applyRemoteCollectionEvent(tracked.meta,'customers',{event:'put',data:{path:'/c1',data:remote}},core,require('../docs/sync-v3-events.js'),outbox);
  assert.equal(applied.conflicts.length,1);
  assert.equal(applied.meta.conflicts.length,1);
  assert.equal(outbox.list().length,1);
  const resolved=engine.resolveConflict(applied.meta,applied.meta.conflicts[0].key,'remote','phone',core,outbox);
  assert.equal(resolved.envelope.value.name,'Online');
  assert.equal(outbox.list().length,0);
});
test('choosing local conflict content creates a new revision based on remote and queues it',()=>{
  const x=seeded(),clock=core.createClock('phone',100);
  x.state.data.customers[0].name='Offline';
  const tracked=engine.trackData(x.state.data,x.meta,clock,x.state.settings);
  const remote=core.stamp({id:'c1',name:'Online',_u:10},102,'pc');
  const applied=engine.applyRemoteCollectionEvent(tracked.meta,'customers',{event:'put',data:{path:'/c1',data:remote}},core,require('../docs/sync-v3-events.js'));
  const resolved=engine.resolveConflict(applied.meta,applied.meta.conflicts[0].key,'local','phone',core);
  assert.equal(resolved.envelope.value.name,'Offline');
  assert.equal(resolved.envelope.version.clock,103);
  assert.deepEqual(resolved.envelope.baseVersion,remote.version);
  assert.equal(resolved.operation.path,'records/customers/c1');
});

test('a later committed resolution retires the saved same-record conflict on peer devices',()=>{
  const x=seeded(),base=x.meta.records.customers.c1;
  const local=core.stamp({...base.value,name:'Resolved active customer'},101,'wife',base.version);
  const remote=core.tombstone(101,'phone',base.version);
  x.meta.records.customers.c1=local;
  x.meta.conflicts=[{
    key:'records/customers:c1:101:wife:101:phone',scope:'records/customers',collection:'customers',id:'c1',
    local,remote,baseVersion:base.version
  }];
  const resolution=core.stamp(local.value,102,'wife',remote.version);
  const applied=engine.applyRemoteCollectionEvent(x.meta,'customers',
    {event:'put',data:{path:'/c1',data:resolution}},core,events);
  assert.equal(applied.meta.conflicts.length,0,'the superseded historical conflict should disappear');
  assert.equal(engine.materializeData(applied.meta,core).data.customers[0].name,'Resolved active customer');
});
test('a newer record with genuinely different content does not erase an unresolved conflict',()=>{
  const x=seeded(),base=x.meta.records.customers.c1;
  const local=core.stamp({...base.value,name:'Chosen local branch'},101,'wife',base.version);
  const remote=core.tombstone(101,'phone',base.version);
  x.meta.records.customers.c1=local;
  x.meta.conflicts=[{
    key:'records/customers:c1:101:wife:101:phone',scope:'records/customers',collection:'customers',id:'c1',
    local,remote,baseVersion:base.version
  }];
  x.meta.records.customers.c1=core.stamp({id:'c1',name:'Different later data'},102,'other-device',remote.version);
  const result=engine.reconcileEquivalentConflicts(x.meta,'pc',core);
  assert.equal(result.meta.conflicts.length,1,'different business content must still require review');
});
test('saved conflict caused only by empty default arrays is reconciled to the newer local revision',()=>{
  const x=seeded(),base=x.meta.records.customers.c1;
  const local=core.stamp({...base.value,fields:[],interactions:[],notesLog:[]},101,'phone',base.version);
  const remote=core.stamp({...base.value},99,'pc',base.version);
  x.meta.records.customers.c1=local;
  x.meta.conflicts=[{
    key:'records/customers:c1:101:phone:99:pc',scope:'records/customers',collection:'customers',id:'c1',
    local,remote,baseVersion:base.version
  }];
  const store={value:null,getItem(){return this.value;},setItem(key,value){this.value=value;}};
  const outbox=require('../docs/sync-v3-outbox.js').createOutbox(store);
  const result=engine.reconcileEquivalentConflicts(x.meta,'phone',core,outbox);
  assert.equal(outbox.list().length,1);
  assert.equal(result.resolved.length,1);
  assert.equal(result.remoteApplied,false);
  assert.equal(result.meta.conflicts.length,0);
  assert.equal(result.meta.records.customers.c1.version.clock,102);
  assert.deepEqual(result.meta.records.customers.c1.baseVersion,remote.version);
  assert.deepEqual(engine.pendingOperations(result.meta,'phone').map(x=>x.path),['records/customers/c1']);
});
test('saved equivalent conflict adopts the newer remote value without creating an upload',()=>{
  const x=seeded(),base=x.meta.records.customers.c1;
  const local=core.stamp({...base.value},99,'pc',base.version);
  const remote=core.stamp({...base.value,fields:[],interactions:[],notesLog:[]},101,'phone',base.version);
  x.meta.records.customers.c1=local;
  x.meta.conflicts=[{
    key:'records/customers:c1:99:pc:101:phone',scope:'records/customers',collection:'customers',id:'c1',
    local,remote,baseVersion:base.version
  }];
  const store={value:null,getItem(){return this.value;},setItem(key,value){this.value=value;}};
  const outbox=require('../docs/sync-v3-outbox.js').createOutbox(store);
  outbox.enqueue('records/customers/c1',local.version);
  const result=engine.reconcileEquivalentConflicts(x.meta,'pc',core,outbox);
  assert.equal(outbox.list().length,0,'adopting the equivalent newer remote revision removes its stale local queued write');
  assert.equal(result.resolved.length,1);
  assert.equal(result.remoteApplied,true);
  assert.equal(result.operations.length,0);
  assert.equal(result.meta.conflicts.length,0);
  const materialized=engine.materializeData(result.meta,core);
  assert.deepEqual(materialized.data.customers[0].fields,[]);
  assert.deepEqual(materialized.data.customers[0].interactions,[]);
  assert.deepEqual(materialized.data.customers[0].notesLog,[]);
});
test('successful upload acknowledgement advances the base revision for future clean remote updates',()=>{
  const x=seeded(),clock=core.createClock('phone',100);
  x.state.data.customers[0].name='Local';
  const tracked=engine.trackData(x.state.data,x.meta,clock,x.state.settings);
  const op=tracked.operations[0], envelope=engine.resolveOperation(tracked.meta,op);
  const ack=engine.acknowledge(tracked.meta,op,envelope);
  const saved=engine.resolveOperation(ack,op);
  assert.deepEqual(saved.baseVersion,saved.version);
  const remote=core.stamp({id:'c1',name:'Later remote'},saved.version.clock+1,'pc');
  const merged=core.mergeMaps({c1:saved},{c1:remote});
  assert.equal(merged.conflicts.length,0);
  assert.equal(merged.records.c1.value.name,'Later remote');
});

test('remote settings and order events update metadata without rewriting record arrays',()=>{
  const x=seeded();
  const remoteSetting=core.stamp('light',101,'pc');
  const settings=engine.applyRemoteKeyedEvent(x.meta,'settings',{event:'put',data:{path:'/agency',data:remoteSetting}},core,require('../docs/sync-v3-keyed-events.js'));
  const remoteOrder=core.stamp(['c1'],102,'pc');
  const order=engine.applyRemoteKeyedEvent(settings.meta,'order',{event:'put',data:{path:'/customerOrder',data:remoteOrder}},core,require('../docs/sync-v3-keyed-events.js'));
  const state=engine.materializeData(order.meta,core);
  assert.equal(state.settings.agency,'light');
  assert.deepEqual(state.data.order,['c1']);
});
test('offline settings conflict is retained and can be resolved explicitly',()=>{
  const x=seeded(),clock=core.createClock('phone',100);
  x.state.settings.agency='offline';
  const tracked=engine.trackData(x.state.data,x.meta,clock,x.state.settings);
  const remote=core.stamp('online',102,'pc');
  const applied=engine.applyRemoteKeyedEvent(tracked.meta,'settings',{event:'put',data:{path:'/agency',data:remote}},core,require('../docs/sync-v3-keyed-events.js'));
  assert.equal(applied.conflicts.length,1);
  const resolved=engine.resolveConflict(applied.meta,applied.meta.conflicts[0].key,'local','phone',core);
  assert.equal(resolved.envelope.value,'offline');
  assert.equal(resolved.envelope.baseVersion.clock,102);
});

test('multiple offline edits preserve the original server base version',()=>{
  const x=seeded(),clock=core.createClock('phone',100);
  x.state.data.customers[0].name='First offline edit';
  const first=engine.trackData(x.state.data,x.meta,clock,x.state.settings);
  const originalBase=x.meta.records.customers.c1.version;
  x.state.data.customers[0].name='Second offline edit';
  const second=engine.trackData(x.state.data,first.meta,clock,x.state.settings);
  const latest=second.meta.records.customers.c1;
  assert.equal(latest.version.clock,102);
  assert.deepEqual(latest.baseVersion,originalBase);
});

test('deleting a record after an offline edit keeps the original server base version',()=>{
  const x=seeded(),clock=core.createClock('phone',100);
  x.state.data.customers[0].name='Edited before delete';
  const first=engine.trackData(x.state.data,x.meta,clock,x.state.settings);
  const originalBase=x.meta.records.customers.c1.version;
  x.state.data.customers=[];
  const second=engine.trackData(x.state.data,first.meta,clock,x.state.settings,{authorizedDeletes:{'customers/c1':true}});
  assert.equal(second.meta.records.customers.c1.deleted,true);
  assert.deepEqual(second.meta.records.customers.c1.baseVersion,originalBase);
});

test('multiple offline setting edits preserve the original server base version',()=>{
  const x=seeded(),clock=core.createClock('phone',100);
  x.state.settings.agency='first';
  const first=engine.trackData(x.state.data,x.meta,clock,x.state.settings);
  const originalBase=x.meta.settings.agency.version;
  x.state.settings.agency='second';
  const second=engine.trackData(x.state.data,first.meta,clock,x.state.settings);
  assert.deepEqual(second.meta.settings.agency.baseVersion,originalBase);
});

test('a received remote record revision becomes the base for the next local edit',()=>{
  const x=seeded(),remoteBase=x.meta.records.customers.c1.version;
  const remote=core.stamp({id:'c1',name:'Remote update',_u:10},101,'pc',remoteBase);
  const applied=engine.applyRemoteCollectionEvent(x.meta,'customers',{event:'put',data:{path:'/c1',data:remote}},core,require('../docs/sync-v3-events.js'));
  assert.deepEqual(applied.meta.records.customers.c1.baseVersion,applied.meta.records.customers.c1.version);
  const state=engine.materializeData(applied.meta,core);
  state.data.customers[0].name='Local after remote';
  const tracked=engine.trackData(state.data,applied.meta,core.createClock('phone',101),state.settings);
  assert.deepEqual(tracked.meta.records.customers.c1.baseVersion,remote.version);
});

test('a received remote setting revision becomes the base for the next local edit',()=>{
  const x=seeded(),remoteBase=x.meta.settings.agency.version;
  const remote=core.stamp('remote-theme',101,'pc',remoteBase);
  const applied=engine.applyRemoteKeyedEvent(x.meta,'settings',{event:'put',data:{path:'/agency',data:remote}},core,require('../docs/sync-v3-keyed-events.js'));
  assert.deepEqual(applied.meta.settings.agency.baseVersion,applied.meta.settings.agency.version);
  const state=engine.materializeData(applied.meta,core);
  state.settings.agency='local-theme';
  const tracked=engine.trackData(state.data,applied.meta,core.createClock('phone',101),state.settings);
  assert.deepEqual(tracked.meta.settings.agency.baseVersion,remote.version);
});

test('choosing the remote side of a conflict marks that revision as the new base',()=>{
  const x=seeded(),clock=core.createClock('phone',100);
  x.state.data.customers[0].name='Offline local';
  const tracked=engine.trackData(x.state.data,x.meta,clock,x.state.settings);
  const remote=core.stamp({id:'c1',name:'Online remote'},102,'pc',x.meta.records.customers.c1.version);
  const applied=engine.applyRemoteCollectionEvent(tracked.meta,'customers',{event:'put',data:{path:'/c1',data:remote}},core,require('../docs/sync-v3-events.js'));
  const resolved=engine.resolveConflict(applied.meta,applied.meta.conflicts[0].key,'remote','phone',core);
  assert.deepEqual(resolved.envelope.baseVersion,resolved.envelope.version);
  const state=engine.materializeData(resolved.meta,core);
  state.data.customers[0].name='Later local edit';
  const next=engine.trackData(state.data,resolved.meta,core.createClock('phone',102),state.settings);
  assert.deepEqual(next.meta.records.customers.c1.baseVersion,remote.version);
});

test('conflict keys distinguish different peer devices with identical logical clocks',()=>{
  const x=seeded(),clock=core.createClock('phone',100);
  x.state.data.customers[0].name='Local edit';
  const tracked=engine.trackData(x.state.data,x.meta,clock,x.state.settings);
  const base=x.meta.records.customers.c1.version;
  const remoteA=core.stamp({id:'c1',name:'Peer A'},101,'pc',base);
  const first=engine.applyRemoteCollectionEvent(tracked.meta,'customers',{event:'put',data:{path:'/c1',data:remoteA}},core,require('../docs/sync-v3-events.js'));
  const remoteB=core.stamp({id:'c1',name:'Peer B'},101,'tablet',base);
  const second=engine.applyRemoteCollectionEvent(first.meta,'customers',{event:'put',data:{path:'/c1',data:remoteB}},core,require('../docs/sync-v3-events.js'));
  assert.equal(second.meta.conflicts.length,2);
  assert.notEqual(second.meta.conflicts[0].key,second.meta.conflicts[1].key);
});

test('pendingOperations recovers every unacknowledged local revision and omits acknowledged or remote records',()=>{
  const x=seeded(),clock=core.createClock('phone',100);
  x.state.data.customers[0].name='Offline pending';
  x.state.settings.agency='local theme';
  x.state.data.order=['c1','c2'];
  x.state.data.customers.push({id:'c2',name:'New local'});
  const tracked=engine.trackData(x.state.data,x.meta,clock,x.state.settings);
  const pending=engine.pendingOperations(tracked.meta,'phone');
  assert.deepEqual(pending.map(op=>op.path).sort(),tracked.operations.map(op=>op.path).sort());
  assert.ok(pending.some(op=>op.path==='records/customers/c2'),'new local records without a base version must be recovered');
  const first=pending[0],envelope=engine.resolveOperation(tracked.meta,first);
  const acknowledged=engine.acknowledge(tracked.meta,first,envelope);
  const afterAck=engine.pendingOperations(acknowledged,'phone');
  assert.equal(afterAck.some(op=>op.path===first.path),false,'acknowledged revisions must not be re-enqueued');
  const withRemote=JSON.parse(JSON.stringify(acknowledged));
  withRemote.records.policies.p1=core.stamp({id:'p1',customerId:'c1',label:'remote'},999,'other-device');
  assert.equal(engine.pendingOperations(withRemote,'phone').some(op=>op.path==='records/policies/p1'),false);
});


test('device presentation preferences are local-only while business settings remain synchronized',()=>{
  const x=seeded(),clock=core.createClock('phone',100);
  const local={
    theme:'light',accent:'rose',font:'Vazirmatn',fsize:3,tint:2,currency:'rial',
    viewMode:'mobile',dash:'modern',settingsCollapsed:['s0','s4'],navOrder:['dashboard','customers','tools'],dashOrder:['overview','sales'],
    reminderGrouped:false,reminderOpen:true,installmentsOpenByDefault:true,appMark:'car',last:'2026-12-23',
    agent:'نماینده',agency:'نمایندگی نمونه',tpl:'متن تمدید',tpli:'متن قسط',remDays:12,
    goal:500000000,finance:{fixedMonthly:1200000,variablePct:7},
    xsig:'signature-data',xstamp:'stamp-data',xshow:true,
    bbReportPresets:[{title:'گزارش من'}]
  };
  const result=engine.trackData(x.state.data,x.meta,clock,local);
  assert.equal(Object.keys(result.meta.settings).some(engine.isDevicePresentationSetting),false);
  assert.equal(Object.prototype.hasOwnProperty.call(result.meta.settings,'navOrder'),false);
  assert.equal(Object.prototype.hasOwnProperty.call(result.meta.settings,'dashOrder'),false);
  assert.ok(engine.isDevicePresentationSetting('navOrder'));
  assert.ok(engine.isDevicePresentationSetting('dashOrder'));
  const deviceKeys=engine.DEVICE_PRESENTATION_SETTINGS;
  assert.equal(result.operations.some(op=>op.path.startsWith('settings/')&&deviceKeys.includes(op.path.slice(9))),false);
  for(const key of ['agent','agency','tpl','tpli','remDays','goal','finance','xsig','xstamp','xshow','bbReportPresets']){
    assert.ok(result.meta.settings[key],key+' should stay synchronized');
  }
  assert.ok(result.operations.some(op=>op.path==='settings/agency'));
});

test('legacy device-only setting records and conflicts are removed from sync metadata',()=>{
  const x=seeded();
  x.meta.settings.settingsCollapsed=core.stamp(['s0'],110,'pc');
  x.meta.settings.navOrder=core.stamp(['dashboard','installments','tools'],111,'pc');
  x.meta.settings.dashOrder=core.stamp(['overview','sales'],112,'pc');
  x.meta.conflicts.push(
    {scope:'settings',id:'settingsCollapsed',key:'settings:settingsCollapsed:110:pc:111:phone',
      local:core.stamp(['s0'],110,'pc'),remote:core.stamp(['s1'],111,'phone')},
    {scope:'settings',id:'navOrder',key:'settings:navOrder:111:pc:113:phone',
      local:core.stamp(['dashboard','installments','tools'],111,'pc'),remote:core.stamp(['dashboard','tools','installments'],113,'phone')},
    {scope:'settings',id:'dashOrder',key:'settings:dashOrder:112:pc:114:phone',
      local:core.stamp(['overview','sales'],112,'pc'),remote:core.stamp(['sales','overview'],114,'phone')}
  );
  const result=engine.trackData(x.state.data,x.meta,core.createClock('pc',120),{agent:'نماینده'});
  for(const key of ['settingsCollapsed','navOrder','dashOrder']){
    assert.equal(Object.prototype.hasOwnProperty.call(result.meta.settings,key),false,key+' must be removed from legacy shared metadata');
    assert.equal(result.meta.conflicts.some(item=>item.scope==='settings'&&item.id===key),false,key+' conflict must be retired');
    assert.equal(result.operations.some(op=>op.path==='settings/'+key),false,key+' must not be queued for upload');
  }
});

test('remote device-only setting events from older app versions are ignored',()=>{
  const x=seeded();
  for(const key of ['settingsCollapsed','navOrder','dashOrder']){
    const value=key==='navOrder'?['dashboard','tools','installments']:key==='dashOrder'?['overview','sales']:['s0','s2'];
    const remote=core.stamp(value,130,'old-client');
    const result=engine.applyRemoteKeyedEvent(x.meta,'settings',{
      event:'put',data:{path:'/'+key,data:remote}
    },core,keyed,null);
    assert.equal(Object.prototype.hasOwnProperty.call(result.meta.settings,key),false,key+' must be ignored');
    assert.equal(result.conflicts.length,0);
    assert.equal(result.operations.length,0);
  }
});

test('remote settings snapshots discard device-only keys but retain shared business settings',()=>{
  const x=seeded();
  const result=engine.applyRemoteKeyedEvent(x.meta,'settings',{
    event:'put',data:{path:'/',data:{
      settingsCollapsed:core.stamp(['s0'],130,'old-client'),
      navOrder:core.stamp(['dashboard','tools'],130,'old-client'),
      dashOrder:core.stamp(['overview','sales'],130,'old-client'),
      theme:core.stamp('light',130,'old-client'),
      agency:core.stamp('نمایندگی مشترک',130,'peer')
    }}
  },core,keyed,null);
  for(const key of ['settingsCollapsed','navOrder','dashOrder','theme'])
    assert.equal(Object.prototype.hasOwnProperty.call(result.meta.settings,key),false,key+' must be filtered from the remote snapshot');
  assert.equal(result.meta.settings.agency.value,'نمایندگی مشترک');
});

test('remote shared settings merge with this device presentation preferences without overwriting shared values',()=>{
  const local={theme:'light',accent:'rose',currency:'rial',settingsCollapsed:['s4'],navOrder:['dashboard','installments','tools'],dashOrder:['overview','sales'],agency:'old agency'};
  const remote={theme:'dark',accent:'blue',currency:'toman',settingsCollapsed:['s0'],navOrder:['dashboard','tools','installments'],dashOrder:['sales','overview'],agency:'new agency',tpl:'shared template'};
  const merged=engine.mergeDeviceSettings(remote,local);
  assert.equal(merged.theme,'light');
  assert.equal(merged.accent,'rose');
  assert.equal(merged.currency,'rial');
  assert.deepEqual(merged.settingsCollapsed,['s4']);
  assert.deepEqual(merged.navOrder,['dashboard','installments','tools']);
  assert.deepEqual(merged.dashOrder,['overview','sales']);
  assert.equal(merged.agency,'new agency');
  assert.equal(merged.tpl,'shared template');
});

test('equivalent referral-program rules differing only in object key order are reconciled, but real rule differences remain conflicts',()=>{
  const x=seeded();
  const localValue={enabled:true,codePrefix:'BB',rules:[
    {id:'rp-default-1',name:'شروع باشگاه',threshold:1,rewardType:'percent',rewardValue:5,active:true}
  ]};
  const reorderedValue={rules:[
    {active:true,rewardValue:5,rewardType:'percent',threshold:1,name:'شروع باشگاه',id:'rp-default-1'}
  ],codePrefix:'BB',enabled:true};
  const local=core.stamp(localValue,200,'wife');
  const remote=core.stamp(reorderedValue,200,'phone');
  x.meta.settings.referralProgram=local;
  x.meta.conflicts.push({scope:'settings',id:'referralProgram',key:'settings:referralProgram:200:wife:200:phone',local,remote,baseVersion:null});
  const same=engine.reconcileEquivalentConflicts(x.meta,'wife',core,null);
  assert.equal(same.meta.conflicts.some(item=>item.id==='referralProgram'),false,
    'canonical comparison must remove a stored conflict caused only by object property order');

  const different=seeded();
  const changed=core.stamp({enabled:true,codePrefix:'BB',rules:[
    {id:'rp-default-1',name:'شروع باشگاه',threshold:2,rewardType:'percent',rewardValue:5,active:true}
  ]},200,'phone');
  const original=core.stamp(localValue,200,'wife');
  different.meta.settings.referralProgram=original;
  different.meta.conflicts.push({scope:'settings',id:'referralProgram',key:'settings:referralProgram:200:wife:200:phone',local:original,remote:changed,baseVersion:null});
  const realDifference=engine.reconcileEquivalentConflicts(different.meta,'wife',core,null);
  assert.equal(realDifference.meta.conflicts.some(item=>item.id==='referralProgram'),true,
    'a different reward threshold must remain an explicit conflict');
});
