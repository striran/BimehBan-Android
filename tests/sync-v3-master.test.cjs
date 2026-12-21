'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const migration=require('../docs/sync-v3-migration.js');
const master=require('../docs/sync-v3-master.js');

function source(){
  return {
    schema:2,updatedAt:10,
    data:{
      customers:[{id:'c1',name:'مرجع',_u:10},{id:'c2',name:'دوم',_u:12}],
      policies:[{id:'p1',customerId:'c1',number:'REF-1',_u:11}],
      types:[{id:'t1',name:'نوع',_u:8}],
      rem:[{id:'r1',customerId:'c1',_u:9}],
      views:[{id:'v1',name:'فیلتر',_u:7}],
      campaigns:[{id:'m1',title:'کمپین',_u:9}],
      claims:[{id:'h1',customerId:'c1',_u:9}],
      files:[{id:'f1',name:'مدرک',img:'data:image/png;base64,AAAA',_u:9}],
      order:['c2','stale','c2'],
      logos:{a:'data:image/png;base64,BBBB'},tint:{a:'#abc'},
      tomb:{'customers:old-customer':17,'policies:old-policy':19,'customers:c1':8}
    },
    settings:{theme:'dark',agency:'Agency'},
    settingsMeta:{theme:20,agency:16,removedSetting:18},
    mapMeta:{logos:{a:12,removedLogo:14},tint:{a:13,removedTint:15}}
  };
}

test('master preparation creates a monotonic snapshot without mutating its source',()=>{
  const input=source(),before=JSON.stringify(input);
  const prepared=master.prepare(input,15,migration);
  assert.equal(JSON.stringify(input),before,'source device state must remain untouched');
  assert.ok(prepared.updatedAt>20,'master revision must exceed every prior record and metadata timestamp');
  const stamp=prepared.updatedAt,data=prepared.payload.data;
  for(const name of migration.COLLECTIONS)data[name].forEach(row=>assert.equal(row._u,stamp));
  Object.values(data.tomb).forEach(value=>assert.equal(value,stamp));
  assert.deepEqual(data.order,['c2','c1'],'invalid and duplicate customer order items are removed and missing customers appended');
  assert.equal(data.tomb['policies:old-policy'],stamp,'deletion history must be retained');
  assert.equal(data.tomb['customers:c1'],undefined,'a live master record must not keep an old deletion marker');
  assert.equal(prepared.payload.settingsMeta.removedSetting,stamp,'removed setting metadata must be retained');
  assert.equal(prepared.payload.mapMeta.logos.removedLogo,stamp,'deleted map keys must keep deletion timestamps');
  assert.equal(prepared.payload.mapMeta.tint.removedTint,stamp);
  assert.equal(prepared.document.payload.data.files[0].img,'data:image/png;base64,AAAA');
});

test('prepared master snapshot is valid for v3 migration and exact UTF-8 bytes are enforced',()=>{
  const prepared=master.prepare(source(),100,migration);
  const restored=migration.toV3(prepared.payload);
  assert.equal(restored.records.customers.c1.value.name,'مرجع');
  assert.equal(restored.records.policies['old-policy'].deleted,true);
  assert.equal(prepared.bytes,Buffer.byteLength(JSON.stringify(prepared.document),'utf8'));
  assert.ok(prepared.bytes<=master.MAX_BYTES);
  assert.ok(prepared.v3Bytes<=master.MAX_BYTES);
  assert.equal(master.validate(prepared.payload,migration).valid,true);
});

test('duplicate IDs and malformed collections are rejected before any cloud write',()=>{
  const duplicate=source();duplicate.data.policies.push({id:'p1',customerId:'c1'});
  assert.throws(()=>master.prepare(duplicate,100,migration),/Duplicate record id/);
  const malformed=source();malformed.data.files={id:'f1'};
  assert.throws(()=>master.prepare(malformed,100,migration),/must be an array/);
});

test('oversized UTF-8 master snapshots are rejected by byte count before upload',()=>{
  const oversized=source();
  oversized.data.files[0].note='A'.repeat(master.MAX_BYTES);
  assert.throws(()=>master.prepare(oversized,100,migration),/12 MB safety limit|12 MB/);
});

test('validation rejects incomplete cloud master snapshots without touching the source',()=>{
  const invalid=source();delete invalid.data.customers;
  const before=JSON.stringify(invalid);
  assert.throws(()=>master.validate(invalid,migration));
  assert.equal(JSON.stringify(invalid),before);
});

test('cloud master replacement reads ETag, backs up current cloud, then conditionally writes',async()=>{
  const calls=[],previous={payload:{data:{customers:[{id:'old'}]}}};
  let written=null;
  const result=await master.replaceCloud({
    source:source(),now:100,migration,
    read:async()=>{calls.push('read');return {data:previous,etag:'etag-before'};},
    backup:async(cloudBefore,prepared)=>{calls.push('backup');assert.deepEqual(cloudBefore,previous);assert.ok(prepared.document);},
    write:async(document,etag)=>{calls.push('write');written={document,etag};return {ok:true};}
  });
  assert.deepEqual(calls,['read','backup','write']);
  assert.equal(written.etag,'etag-before');
  assert.equal(written.document,result.prepared.document);
  assert.equal(result.status,undefined);
  assert.equal(result.prepared.payload.data.customers[0].name,'مرجع');
});

test('missing ETag prevents backup and master writes',async()=>{
  const calls=[];
  await assert.rejects(()=>master.replaceCloud({
    source:source(),now:100,migration,
    read:async()=>{calls.push('read');return {data:null,etag:null};},
    backup:async()=>calls.push('backup'),
    write:async()=>{calls.push('write');return {ok:true};}
  }),/ETag/);
  assert.deepEqual(calls,['read']);
});

test('backup failure and ETag races both stop master replacement safely',async()=>{
  const calls=[];
  await assert.rejects(()=>master.replaceCloud({
    source:source(),now:100,migration,
    read:async()=>({data:null,etag:'etag-1'}),
    backup:async()=>{calls.push('backup');throw new Error('backup failed');},
    write:async()=>{calls.push('write');return {ok:true};}
  }),/backup failed/);
  assert.deepEqual(calls,['backup']);
  const race=[];
  await assert.rejects(()=>master.replaceCloud({
    source:source(),now:100,migration,
    read:async()=>({data:null,etag:'etag-2'}),
    backup:async()=>race.push('backup'),
    write:async(document,etag)=>{race.push('write:'+etag);return {conflict:true};}
  }),/ETag|conditional write/);
  assert.deepEqual(race,['backup','write:etag-2']);
});

test('malformed order, tombstone and metadata containers are rejected instead of silently discarded',()=>{
  const badOrder=source();badOrder.data.order={first:'c1'};
  assert.throws(()=>master.prepare(badOrder,100,migration),/customer order (is missing or )?must be an array/);
  const badTomb=source();badTomb.data.tomb=[];
  assert.throws(()=>master.prepare(badTomb,100,migration),/deletion markers must be an object/);
  const badSettingsMeta=source();badSettingsMeta.settingsMeta=[];
  assert.throws(()=>master.prepare(badSettingsMeta,100,migration),/settings metadata must be an object/);
  const badMapMeta=source();badMapMeta.mapMeta.logos=[];
  assert.throws(()=>master.prepare(badMapMeta,100,migration),/map metadata logos must be an object/);
});

test('tampered prepared document cannot be written even when its separate payload is valid',async()=>{
  const prepared=master.prepare(source(),100,migration);
  prepared.document.payload.data.customers[0].name='Different content in outbound document';
  let reads=0,writes=0;
  await assert.rejects(()=>master.replaceCloud({
    prepared,migration,
    read:async()=>{reads++;return {data:null,etag:'etag'};},
    write:async()=>{writes++;return {ok:true};}
  }),/does not match the validated payload/);
  assert.equal(reads,0);
  assert.equal(writes,0);
});

test('malformed order, deletion and metadata containers are rejected, not silently reset',()=>{
  const badOrder=source();badOrder.data.order={first:'c1'};
  assert.throws(()=>master.prepare(badOrder,100,migration),/customer order (is missing or )?must be an array/);
  const badTomb=source();badTomb.data.tomb=[];
  assert.throws(()=>master.prepare(badTomb,100,migration),/deletion markers must be an object/);
  const badSettingsMeta=source();badSettingsMeta.settingsMeta=[];
  assert.throws(()=>master.prepare(badSettingsMeta,100,migration),/settings metadata must be an object/);
  const badMapMeta=source();badMapMeta.mapMeta.logos=[];
  assert.throws(()=>master.prepare(badMapMeta,100,migration),/map metadata logos must be an object/);
});

test('master preparation rejects missing required collections, maps, order and tombstones',()=>{
  const missingCollection=source();delete missingCollection.data.files;
  assert.throws(()=>master.prepare(missingCollection,100,migration),/files is missing/);
  const missingOrder=source();delete missingOrder.data.order;
  assert.throws(()=>master.prepare(missingOrder,100,migration),/customer order is missing/);
  const missingMap=source();delete missingMap.data.logos;
  assert.throws(()=>master.prepare(missingMap,100,migration),/map logos is missing/);
  const missingTomb=source();delete missingTomb.data.tomb;
  assert.throws(()=>master.prepare(missingTomb,100,migration),/deletion markers must be an object/);
});
