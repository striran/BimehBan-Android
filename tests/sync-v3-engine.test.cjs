'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const migration=require('../docs/sync-v3-migration.js');
const core=require('../docs/sync-v3-core.js');
const engine=require('../docs/sync-v3-engine.js');
function sample(){
  return {schema:2,data:{customers:[{id:'c1',name:'A',_u:10}],policies:[{id:'p1',customerId:'c1'}],
    types:[{id:'t1',name:'Type'}],rem:[],views:[],campaigns:[],claims:[],files:[{id:'f1',img:'data:image/png;base64,AAAA'}],
    order:['c1'],logos:{logoA:'data:image/png;base64,BBBB'},tint:{logoA:'#abc'},tomb:{}},
    settings:{theme:'dark',currency:'toman'},settingsMeta:{theme:10,currency:10},mapMeta:{logos:{logoA:10},tint:{logoA:10}}};
}
function seeded(){
  const v3=migration.toV3(sample());
  return {v3,meta:engine.seedMeta(v3),state:sample()};
}
test('seeded v3 state produces no false local changes',()=>{
  const x=seeded(),clock=core.createClock('phone',100);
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
test('deleting a record creates a tombstone operation',()=>{
  const x=seeded(),clock=core.createClock('phone',100);
  x.state.data.customers=[];
  const result=engine.trackData(x.state.data,x.meta,clock,x.state.settings);
  assert.equal(result.operations.some(o=>o.path==='records/customers/c1'),true);
  assert.equal(result.meta.records.customers.c1.deleted,true);
});
test('editing an existing file image is detected as a record change',()=>{
  const x=seeded(),clock=core.createClock('phone',100);
  x.state.data.files[0].img='data:image/png;base64,CCCC';
  const result=engine.trackData(x.state.data,x.meta,clock,x.state.settings);
  assert.deepEqual(result.operations.map(o=>o.path),['records/files/f1']);
});
test('settings, map deletion and custom order are tracked independently',()=>{
  const x=seeded(),clock=core.createClock('phone',100);
  x.state.settings.theme='light';delete x.state.data.logos.logoA;x.state.data.order=['c9'];
  const result=engine.trackData(x.state.data,x.meta,clock,x.state.settings);
  const paths=result.operations.map(o=>o.path).sort();
  assert.deepEqual(paths,['maps/logos/logoA','order/customerOrder','settings/theme']);
});
test('materialization restores collections, maps, settings and explicit order',()=>{
  const x=seeded(),out=engine.materializeData(x.meta,core);
  assert.deepEqual(out.customers,x.state.data.customers);
  assert.deepEqual(out.order,x.state.data.order);
  assert.deepEqual(out.settings,x.state.settings);
  assert.deepEqual(out.logos,x.state.data.logos);
});
test('local tracking rejects duplicate ids rather than losing records',()=>{
  const x=seeded(),clock=core.createClock('phone',100);
  x.state.data.customers.push({id:'c1',name:'duplicate'});
  assert.throws(()=>engine.trackData(x.state.data,x.meta,clock,x.state.settings),/Duplicate record id/);
});
