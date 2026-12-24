'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const core=require('../docs/sync-v3-core.js');
const migration=require('../docs/sync-v3-migration.js');
const engine=require('../docs/sync-v3-engine.js');
const bootstrapLib=require('../docs/sync-v3-bootstrap.js');
function sample(){return {schema:2,data:{customers:[{id:'c1',name:'A'}],policies:[],types:[],rem:[],views:[],campaigns:[],claims:[],files:[],order:['c1'],logos:{},tint:{},tomb:{}},settings:{theme:'dark',agency:'Base agency'},settingsMeta:{theme:1,agency:1},mapMeta:{logos:{},tint:{}}};}
function setup(local,existing,opts){
  opts=opts||{};
  const legacy=opts.legacy||sample();let v3=existing||null,setMetaError=opts.setMetaError||null;const reads={state:0,v3:0,writes:0},seeded=[];
  const shared={request:async(path,method,body,etag)=>{
    if(path==='state'){reads.state++;return {data:{v:2,payload:legacy},etag:'state-etag'};}
    if(path==='v3'&&method==='GET'){reads.v3++;return {data:v3,etag:v3?'v3-etag':'null_etag'};}
    if(path==='v3'&&method==='PUT'){reads.writes++;seeded.push(body);v3=body;return {ok:true};}
    throw new Error('unexpected path');
  }};
  const readiness=[];let commonHash=null;const rollout={status:async()=>{if(opts.statusError)throw opts.statusError;return {canMigrate:true,expected:3,readyCount:3,pausedCount:3,commonStateHash:commonHash,readyIds:['aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb','cccccccccccccccccccccccccccccccc']};},registerReady:async(id,version,hash)=>{readiness.push({id,version,hash});commonHash=hash;},setPaused:async()=>{}};
  const values={};const storage={getItem:k=>values[k]??null,setItem:(k,v)=>{values[k]=v;}};
  let meta=null,started=false,applied=null;
  const bootstrap=bootstrapLib.createBootstrap({core,migration,engine,rollout,sharedTransport:shared,storage,
    cryptoObject:{getRandomValues:b=>{for(let i=0;i<b.length;i++)b[i]=i+1;return b;},subtle:{digest:async(a,b)=>{let h=2166136261;for(let i=0;i<b.length;i++)h=Math.imul(h^b[i],16777619)>>>0;const out=new Uint8Array(32);for(let i=0;i<32;i++)out[i]=(h>>>((i%4)*8))&255;return out.buffer;}}},
    getLocalState:()=>local,getMeta:()=>meta,setMeta:async m=>{if(setMetaError)throw setMetaError;meta=m;},prepareMeta:opts.prepareMeta,applyRemoteState:state=>{applied=state;},createSession:()=>({start(){started=true;},stop(){started=false;}})});
  return {bootstrap,reads,readiness,storage,getMeta:()=>meta,getApplied:()=>applied,getSeeded:()=>seeded[0],setMetaError:error=>{setMetaError=error;},isStarted:()=>started};
}
test('bootstrap migrates only after rollout gate and starts v3 session after exact local verification',async()=>{
  const x=setup(sample());await x.bootstrap.registerReady('3.0');
  const result=await x.bootstrap.activate();
  assert.equal(result.status,'active');assert.equal(x.reads.state,1);assert.equal(x.reads.writes,1);
  assert.equal(x.isStarted(),true);assert.ok(x.getMeta().records.customers.c1);
  assert.ok(Array.isArray(x.getApplied().data.customers));assert.equal(x.getApplied().data.data,undefined);assert.equal(x.getApplied().settings.agency,'Base agency');
});

test('bootstrap prepares saved metadata before committing it and starting the session',async()=>{
  let preparedDevice=null;
  const x=setup(sample(),null,{prepareMeta:async(meta,deviceId)=>{preparedDevice=deviceId;meta.preparedFor=deviceId;return meta;}});
  await x.bootstrap.registerReady('3.0');
  await x.bootstrap.activate();
  assert.match(preparedDevice,/^[a-f0-9]{32}$/);
  assert.equal(x.getMeta().preparedFor,preparedDevice);
  assert.equal(x.isStarted(),true);
});
test('failed local metadata commit leaves activation off and safely retries an already-seeded cloud snapshot',async()=>{
  const x=setup(sample(),null,{setMetaError:new Error('local metadata quota')});
  await x.bootstrap.registerReady('3.0');
  await assert.rejects(()=>x.bootstrap.activate(),/local metadata quota/);
  assert.equal(x.reads.writes,1,'the legacy snapshot is seeded once before the local metadata commit');
  assert.equal(x.storage.getItem('bb_sync_v3_active'),null,'a failed metadata commit must not mark this device active');
  assert.equal(x.isStarted(),false);
  x.setMetaError(null);
  const retry=await x.bootstrap.activate();
  assert.equal(retry.status,'active');
  assert.equal(x.reads.writes,1,'retry must reuse the already-seeded cloud snapshot, not rewrite it');
  assert.equal(x.isStarted(),true);
});

test('existing v3 marker avoids downloading legacy state again',async()=>{
  const existing=migration.toV3(sample());existing.meta.migration='legacy-v2';
  const x=setup(sample(),existing);await x.bootstrap.registerReady('3.0');existing.meta.rolloutStateHash=x.readiness[0].hash;existing.meta.rolloutDevices=['aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb','cccccccccccccccccccccccccccccccc'];
  const result=await x.bootstrap.activate();
  assert.equal(result.status,'active');assert.equal(x.reads.state,0);assert.equal(x.reads.writes,0);
});

test('bootstrap safely adopts v3 snapshots whose empty maps and tombstones were omitted by Firebase',async()=>{
  const local=sample();local.data.logos={};local.data.tint={};local.data.tomb={};
  const existing=migration.toV3(local);existing.meta.migration='legacy-v2';
  delete existing.maps;delete existing.tombstones;
  const x=setup(local,existing);await x.bootstrap.registerReady('3.0');
  existing.meta.rolloutStateHash=x.readiness[0].hash;
  existing.meta.rolloutDevices=['aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb','cccccccccccccccccccccccccccccccc'];
  const result=await x.bootstrap.activate();
  assert.equal(result.status,'active');assert.equal(x.reads.state,0);assert.equal(x.reads.writes,0);
  assert.deepEqual(x.getApplied().data.logos,{});assert.deepEqual(x.getApplied().data.tint,{});
});

test('bootstrap restores Firebase-omitted empty order values, empty record maps, and null settings before seeding',async()=>{
  const local=sample();local.settings.nullSetting=null;
  const existing=migration.toV3(local);existing.meta.migration='legacy-v2';
  migration.COLLECTIONS.forEach(name=>{
    if(Object.keys(existing.records[name]||{}).length===0)delete existing.records[name];
    if(existing.order[name]&&!existing.order[name].deleted&&Array.isArray(existing.order[name].value)&&existing.order[name].value.length===0)delete existing.order[name].value;
  });
  if(existing.order.customerOrder&&existing.order.customerOrder.value.length===0)delete existing.order.customerOrder.value;
  delete existing.maps;delete existing.tombstones;
  delete existing.settings.nullSetting.value;
  const x=setup(local,existing);await x.bootstrap.registerReady('3.0');
  existing.meta.rolloutStateHash=x.readiness[0].hash;
  existing.meta.rolloutDevices=['aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb','cccccccccccccccccccccccccccccccc'];
  const result=await x.bootstrap.activate();
  assert.equal(result.status,'active');assert.equal(x.reads.state,0);assert.equal(x.reads.writes,0);
  assert.deepEqual(x.getApplied().data.policies,[]);assert.deepEqual(x.getApplied().data.order,['c1']);
  assert.equal(x.getApplied().settings.nullSetting,null);
});
test('bootstrap refuses activation if a device local state differs from migrated v3',async()=>{
  const local=sample();local.data.customers[0].name='Different local data';
  const x=setup(local);await x.bootstrap.registerReady('3.0');
  const result=await x.bootstrap.activate();
  assert.equal(result.status,'data-mismatch');assert.equal(x.isStarted(),false);assert.equal(x.reads.writes,0);
});
test('bootstrap pause gate waits until three ready devices share one state fingerprint',async()=>{
  let paused=false;
  const rollout={status:async()=>({expected:3,readyCount:3,stateHashCount:1,canMigrate:false}),setPaused:async()=>{paused=true;return true;}};
  const values={},storage={getItem:k=>values[k]??null,setItem:(k,v)=>{values[k]=v;}};
  const b=bootstrapLib.createBootstrap({core,migration,engine,rollout,sharedTransport:{request:async()=>({})},storage,
    cryptoObject:{getRandomValues:b=>{b.fill(1);return b;},subtle:{digest:async(a,b)=>{let h=2166136261;for(let i=0;i<b.length;i++)h=Math.imul(h^b[i],16777619)>>>0;const out=new Uint8Array(32);for(let i=0;i<32;i++)out[i]=(h>>>((i%4)*8))&255;return out.buffer;}}},getLocalState:sample,setMeta:()=>{},applyRemoteState:()=>{},createSession:()=>({start(){}})});
  const result=await b.pauseDevice();
  assert.equal(result.status,'waiting-for-pause');assert.equal(paused,true);
});


test('presentation-only settings do not create a false rollout mismatch',async()=>{
  const a=sample(),b=sample();
  b.settings=Object.assign({},a.settings,{
    theme:'light',accent:'blue',font:'OtherFont',fsize:3,tint:2,currency:'rial',
    viewMode:'mobile',dash:'modern',settingsCollapsed:['s1','s2'],
    reminderGrouped:false,reminderOpen:true,installmentsOpenByDefault:true,
    appMark:'car',last:'1405/09/29'
  });
  const x=setup(a),y=setup(b);
  await x.bootstrap.registerReady('3.0');await y.bootstrap.registerReady('3.0');
  assert.equal(x.readiness[0].hash,y.readiness[0].hash);
});
test('business settings remain part of rollout fingerprint',async()=>{
  const a=sample(),b=sample();a.settings.agency='Agency A';b.settings.agency='Agency B';
  const x=setup(a),y=setup(b);
  await x.bootstrap.registerReady('3.0');await y.bootstrap.registerReady('3.0');
  assert.notEqual(x.readiness[0].hash,y.readiness[0].hash);
});
test('customer and policy data differences remain part of rollout fingerprint',async()=>{
  const a=sample(),b=sample();b.data.customers[0].name='Changed customer';
  const x=setup(a),y=setup(b);
  await x.bootstrap.registerReady('3.0');await y.bootstrap.registerReady('3.0');
  assert.notEqual(x.readiness[0].hash,y.readiness[0].hash);
});

test('bootstrap publishes only a compact SHA-256 fingerprint, not customer data',async()=>{
  const x=setup(sample());await x.bootstrap.registerReady('3.0');
  assert.equal(x.readiness.length,1);
  assert.match(x.readiness[0].hash,/^[a-f0-9]{64}$/);
  assert.equal(x.readiness[0].hash.includes('Customer'),false);
});

test('diagnostic report contains per-section hashes and setting keys but no raw customer values',async()=>{
  const local=sample();local.data.customers[0].name='PRIVATE CUSTOMER NAME';
  const x=setup(local);const report=await x.bootstrap.diagnose();
  assert.equal(report.sections.customers.count,1);
  assert.match(report.sections.customers.hash,/^[a-f0-9]{12}$/);
  assert.equal(JSON.stringify(report).includes('PRIVATE CUSTOMER NAME'),false);
  assert.equal(Object.prototype.hasOwnProperty.call(report.settings,'theme'),false);
  assert.match(report.settings.agency,/^[a-f0-9]{12}$/);
});

test('diagnostics show deleted record IDs only as hashes',async()=>{
  const local=sample();
  const x=setup(local);
  await x.bootstrap.registerReady('3.0');
  await x.bootstrap.activate();
  const privateId='PRIVATE-DELETED-CUSTOMER-ID';
  x.getMeta().records.customers[privateId]=core.tombstone(99,'dddddddddddddddddddddddddddddddd');
  const report=await x.bootstrap.diagnose();
  const deleted=report.deletedRecords.find(item=>item.collection==='customers');
  assert.ok(deleted,'the tombstone should appear in diagnostics');
  assert.match(deleted.idHash,/^[a-f0-9]{12}$/,'the customer ID should be represented by a compact hash');
  assert.equal(deleted.clock,99);
  assert.equal(JSON.stringify(report).includes(privateId),false,'the raw customer ID must never appear in diagnostics');
});
test('diagnostics expose hashed live customer and tombstone version metadata without raw IDs',async()=>{
  const x=setup(sample());
  await x.bootstrap.registerReady('3.0');
  await x.bootstrap.activate();
  const privateId='PRIVATE-DELETED-CUSTOMER-ID';
  x.getMeta().records.customers[privateId]=core.tombstone(99,'dddddddddddddddddddddddddddddddd');
  const report=await x.bootstrap.diagnose();
  const live=report.customerVersions.find(item=>item.idHash&&item.deleted===false);
  const deleted=report.customerVersions.find(item=>item.deleted===true);
  assert.ok(live,'the active customer version should be reported');
  assert.match(live.idHash,/^[a-f0-9]{12}$/);
  assert.ok(live.clock>0);
  assert.equal(deleted.clock,99);
  assert.equal(deleted.deleted,true);
  assert.equal(JSON.stringify(report).includes(privateId),false,'the raw customer ID must stay hidden');
});
test('bootstrap normalizes Firebase-omitted nested empty arrays before verification and v3 seeding',async()=>{
  const local=sample();
  local.data.customers[0].fields=[{id:'f1',label:'Code',value:'X'}];
  local.data.customers[0].interactions=[];
  local.data.customers[0].notesLog=[];
  local.data.policies=[{id:'p1',fields:[],installments:[]}];
  local.data.types=[{id:'t1',docs:[]}];
  const legacy=JSON.parse(JSON.stringify(local));
  delete legacy.data.customers[0].interactions;
  delete legacy.data.customers[0].notesLog;
  delete legacy.data.policies[0].fields;
  delete legacy.data.policies[0].installments;
  delete legacy.data.types[0].docs;
  const x=setup(local,null,{legacy});
  await x.bootstrap.registerReady('3.0');
  const result=await x.bootstrap.activate();
  assert.equal(result.status,'active');
  assert.equal(x.reads.writes,1);
  const seeded=x.getSeeded();
  assert.deepEqual(seeded.records.customers.c1.value.fields,[{id:'f1',label:'Code',value:'X'}]);
  assert.deepEqual(seeded.records.customers.c1.value.interactions,[]);
  assert.deepEqual(seeded.records.customers.c1.value.notesLog,[]);
  assert.deepEqual(seeded.records.policies.p1.value.fields,[]);
  assert.deepEqual(seeded.records.policies.p1.value.installments,[]);
  assert.deepEqual(seeded.records.types.t1.value.docs,[]);
});

test('bootstrap rejects malformed nested arrays in legacy cloud data without seeding',async()=>{
  const local=sample();
  local.data.customers[0].fields=[];
  const legacy=sample();
  legacy.data.customers[0].fields='not-an-array';
  const x=setup(local,null,{legacy});
  await x.bootstrap.registerReady('3.0');
  await assert.rejects(()=>x.bootstrap.activate(),/مهاجرت متوقف شد/);
  assert.equal(x.reads.writes,0);
  assert.equal(x.isStarted(),false);
});

test('repeated activation reuses the existing live session',async()=>{
  const x=setup(sample());await x.bootstrap.registerReady('3.0');
  const first=await x.bootstrap.activate(),second=await x.bootstrap.activate();
  assert.equal(first.status,'active');assert.equal(second.status,'active');
  assert.equal(first.session,second.session);
});

test('diagnostics still return local fingerprints when Firebase readiness cannot be fetched',async()=>{
  const x=setup(sample(),null,{statusError:new TypeError('Failed to fetch')});
  const report=await x.bootstrap.diagnose();
  assert.equal(report.appVersion,'sync-v3-2026.12.24-r61');
  assert.equal(report.sections.customers.count,1);
  assert.equal(report.readiness,null);
  assert.match(report.readinessError,/Failed to fetch/);
});

test('record-level diagnostics expose only hashed ids and row contents',async()=>{
  const local=sample();local.data.customers[0].id='PRIVATE-CUSTOMER-ID';local.data.customers[0].name='PRIVATE CUSTOMER NAME';
  const x=setup(local);const report=await x.bootstrap.diagnose();
  assert.equal(report.records.customers.length,1);
  assert.match(report.records.customers[0].idHash,/^[a-f0-9]{12}$/);
  assert.equal(report.records.customers[0].rowHash,undefined);
  assert.equal(report.records.customers[0].updatedAt,0);
  assert.match(report.records.customers[0].contentHash,/^[a-f0-9]{12}$/);
  assert.equal(report.orderItems,undefined);
  assert.equal(report.sections.order.count,1);
  const serialized=JSON.stringify(report);
  assert.equal(serialized.includes('PRIVATE-CUSTOMER-ID'),false);
  assert.equal(serialized.includes('PRIVATE CUSTOMER NAME'),false);
});
