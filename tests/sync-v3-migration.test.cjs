'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const m=require('../docs/sync-v3-migration.js');
function sample(){
  return {schema:2,updatedAt:123,data:{
    customers:[{id:'c1',name:'A',_u:10},{id:'c2',name:'B',_u:20}],
    policies:[{id:'p1',customerId:'c1',installments:[{id:'i1',paid:true}],_u:30}],
    types:[{id:'t1',docs:['a']}],rem:[{id:'r1'}],views:[{id:'v1'}],
    campaigns:[{id:'ca1'}],claims:[{id:'cl1'}],files:[{id:'f1',img:'data:image/png;base64,AAAA'}],
    order:['c2','c1'],logos:{insurerA:'data:image/png;base64,BBBB'},tint:{insurerA:'#abc'},
    tomb:{'customers:c9':99}
  },settings:{theme:'dark',tpl:{renew:'hello'},last:null},settingsMeta:{theme:100,tpl:101},mapMeta:{logos:{insurerA:102,removed:104},tint:{insurerA:103}}};
}
test('migration covers every live collection and preserves nested fields and images',()=>{
  const v=m.toV3(sample());
  assert.deepEqual(Object.keys(v.records).sort(),m.COLLECTIONS.slice().sort());
  assert.equal(v.records.files.f1.value.img,'data:image/png;base64,AAAA');
  assert.equal(v.records.customers.c9.deleted,true);
  assert.equal(v.maps.logos.removed.deleted,true);
  assert.deepEqual(v.records.policies.p1.value.installments,[{id:'i1',paid:true}]);
});
test('legacy to v3 and back round-trips the application data exactly',()=>{
  const source=sample(), v=m.toV3(source), back=m.fromV3(v,source);
  assert.deepEqual(back.data,source.data);
  assert.deepEqual(back.settings,source.settings);
  assert.deepEqual(back.mapMeta,source.mapMeta);
});
test('explicit customer order survives independently from record map order',()=>{
  const v=m.toV3(sample());
  assert.deepEqual(v.order.customerOrder.value,['c2','c1']);
  assert.deepEqual(m.fromV3(v,sample()).data.order,['c2','c1']);
});
test('migration rejects duplicate ids instead of dropping a record',()=>{
  const s=sample(); s.data.customers.push({id:'c1',name:'duplicate'});
  assert.throws(()=>m.toV3(s),/Duplicate record id/);
});
test('migration rejects malformed collection and tombstone keys',()=>{
  const s=sample(); s.data.files={bad:true}; assert.throws(()=>m.toV3(s),/must be an array/);
  const t=sample(); t.data.tomb={'unknown:x':1}; assert.throws(()=>m.toV3(t),/Unrecognized tombstone/);
});
test('deleted records stay absent when v3 is materialized',()=>{
  const v=m.toV3(sample()); v.records.customers.c1={version:{clock:999,device:'test'},deleted:true};
  const back=m.fromV3(v,sample());
  assert.deepEqual(back.data.customers.map(x=>x.id),['c2']);
});

test('materialization rejects malformed remote envelopes instead of silently omitting data',()=>{
  const v=m.toV3(sample()); v.records.customers.c1={version:{clock:0,device:''},deleted:false,value:{id:'c1'}};
  assert.throws(()=>m.fromV3(v,sample()),/Invalid v3 envelope/);
});

test('one-time migration seeds v3 only when the node is empty and ETag is present',async()=>{
  let saved=null, writes=0;
  const result=await m.seedIfEmpty(sample(),async()=>({data:null,etag:'null_etag'}),async(value,etag)=>{
    writes++; saved=value; assert.equal(etag,'null_etag'); return {ok:true};
  });
  assert.equal(result.status,'seeded');
  assert.equal(writes,1);
  assert.equal(m.isCompleteV3(saved),true);
});
test('migration never overwrites a non-empty unmarked v3 path',async()=>{
  let writes=0;
  await assert.rejects(()=>m.seedIfEmpty(sample(),async()=>({data:{partial:true},etag:'e1'}),async()=>{writes++;return {ok:true};}),/refusing to overwrite/);
  assert.equal(writes,0);
});

test('Firebase-omitted empty maps and tombstones do not invalidate a complete v3 snapshot',()=>{
  const source=sample();source.data.logos={};source.data.tint={};source.data.tomb={};
  const snapshot=m.toV3(source);snapshot.meta.migration='legacy-v2';
  const firebaseValue=JSON.parse(JSON.stringify(snapshot));
  // Realtime Database drops empty object nodes when persisting JSON.
  delete firebaseValue.maps;delete firebaseValue.tombstones;
  assert.equal(m.isCompleteV3(firebaseValue),true);
  const restored=m.fromV3(firebaseValue,source);
  assert.deepEqual(restored.data.logos,{});
  assert.deepEqual(restored.data.tint,{});
  assert.deepEqual(restored.data.tomb,{});
});

test('v3 normalizer restores values omitted by Firebase without guessing missing records',()=>{
  const source=sample();source.data.policies=[];source.settings.nullSetting=null;source.data.logos={};source.data.tint={};source.data.tomb={};
  const snapshot=m.toV3(source);snapshot.meta.migration='legacy-v2';
  const firebaseValue=JSON.parse(JSON.stringify(snapshot));
  m.COLLECTIONS.forEach(name=>{
    if(Object.keys(firebaseValue.records[name]||{}).length===0)delete firebaseValue.records[name];
    if(firebaseValue.order[name]&&!firebaseValue.order[name].deleted&&firebaseValue.order[name].value.length===0)delete firebaseValue.order[name].value;
  });
  if(firebaseValue.order.customerOrder.value.length===0)delete firebaseValue.order.customerOrder.value;
  delete firebaseValue.maps;delete firebaseValue.tombstones;
  delete firebaseValue.settings.nullSetting.value;
  const normalized=m.normalizeV3Snapshot(firebaseValue);
  assert.deepEqual(normalized.order.policies.value,[]);
  assert.deepEqual(normalized.order.customerOrder.value,source.data.order);
  assert.deepEqual(normalized.records.policies,{});
  assert.equal(normalized.settings.nullSetting.value,null);
  assert.deepEqual(normalized.maps.logos,{});assert.deepEqual(normalized.tombstones,{});
  const restored=m.fromV3(normalized,source).data;
  assert.deepEqual(restored.customers[0].fields,[]);
  assert.deepEqual(restored.customers[0].interactions,[]);
  assert.deepEqual(restored.customers[0].notesLog,[]);
  assert.deepEqual(restored.policies,[]);

});

test('v3 normalizer restores empty schema-default arrays removed by Firebase',()=>{
  const source=sample();
  source.data.customers.forEach(row=>{row.fields=[];row.interactions=[];row.notesLog=[];});
  source.data.policies.forEach(row=>{row.fields=[];row.installments=[];});
  const snapshot=m.toV3(source);
  assert.deepEqual(snapshot.records.customers.c1.value.fields,[]);
  assert.deepEqual(snapshot.records.customers.c1.value.interactions,[]);
  assert.deepEqual(snapshot.records.customers.c1.value.notesLog,[]);
  assert.deepEqual(snapshot.records.policies.p1.value.fields,[]);
  assert.deepEqual(snapshot.records.policies.p1.value.installments,[]);
  snapshot.meta.migration='legacy-v2';
  ['fields','interactions','notesLog'].forEach(key=>delete snapshot.records.customers.c1.value[key]);
  ['fields','installments'].forEach(key=>delete snapshot.records.policies.p1.value[key]);
  const normalized=m.normalizeV3Snapshot(snapshot);
  assert.deepEqual(normalized.records.customers.c1.value.fields,[]);
  assert.deepEqual(normalized.records.customers.c1.value.interactions,[]);
  assert.deepEqual(normalized.records.customers.c1.value.notesLog,[]);
  assert.deepEqual(normalized.records.policies.p1.value.fields,[]);
  assert.deepEqual(normalized.records.policies.p1.value.installments,[]);
});
test('v3 normalizer rejects a live record envelope whose value is missing',()=>{
  const snapshot=m.toV3(sample());snapshot.meta.migration='legacy-v2';
  delete snapshot.records.customers.c1.value;
  assert.throws(()=>m.normalizeV3Snapshot(snapshot),/Invalid v3 envelope|Record value/);
});

test('optional v3 containers reject malformed non-object values and required nodes stay mandatory',()=>{
  const source=sample(),valid=m.toV3(source);valid.meta.migration='legacy-v2';
  const badMaps=JSON.parse(JSON.stringify(valid));badMaps.maps=[];
  const badTombstones=JSON.parse(JSON.stringify(valid));badTombstones.tombstones=[];
  const missingRecords=JSON.parse(JSON.stringify(valid));delete missingRecords.records;
  assert.equal(m.isCompleteV3(badMaps),false);
  assert.equal(m.isCompleteV3(badTombstones),false);
  assert.equal(m.isCompleteV3(missingRecords),false);
});
test('concurrent migration winner is adopted after conditional write conflict',async()=>{
  const winner=m.toV3(sample()); winner.meta.migration='legacy-v2';
  let reads=0,writes=0;
  const result=await m.seedIfEmpty(sample(),async()=>({data:++reads===1?null:winner,etag:'etag-'+reads}),async()=>{
    writes++; return {conflict:true};
  });
  assert.equal(result.status,'seeded-by-another-device');
  assert.equal(reads,2); assert.equal(writes,1);
});
test('migration refuses to write without an ETag',async()=>{
  let writes=0;
  await assert.rejects(()=>m.seedIfEmpty(sample(),async()=>({data:null,etag:null}),async()=>{writes++;return {ok:true};}),/ETag/);
  assert.equal(writes,0);
});

test('legacy deleted customer is removed from explicit customer display order',()=>{
  const s=sample();s.data.order.push('c9');
  const v=m.toV3(s);
  assert.deepEqual(v.order.customerOrder.value,['c2','c1']);
});

test('already-seeded v3 avoids downloading the legacy full-state snapshot',async()=>{
  const existing=m.toV3(sample());existing.meta.migration='legacy-v2';
  let legacyReads=0;
  const result=await m.ensureSeeded(async()=>{legacyReads++;return sample();},async()=>({data:existing,etag:'e1'}),async()=>({ok:true}));
  assert.equal(result.status,'already-seeded');assert.equal(legacyReads,0);
});
test('empty v3 reads the legacy snapshot exactly once before conditional seed',async()=>{
  let legacyReads=0,writes=0;
  const result=await m.ensureSeeded(async()=>{legacyReads++;return sample();},async()=>({data:null,etag:'null_etag'}),async(value,etag)=>{writes++;assert.equal(etag,'null_etag');assert.equal(m.isCompleteV3(value),true);return {ok:true};});
  assert.equal(result.status,'seeded');assert.equal(legacyReads,1);assert.equal(writes,1);
});

test('oversized migration snapshot is rejected before any Firebase write',async()=>{
  const large=sample();large.data.files.push({id:'huge',img:'A'.repeat(12000100)});
  let writes=0;
  await assert.rejects(()=>m.ensureSeeded(async()=>large,async()=>({data:null,etag:'null_etag'}),async()=>{writes++;return {ok:true};}),/12 MB safety limit/);
  assert.equal(writes,0);
});
