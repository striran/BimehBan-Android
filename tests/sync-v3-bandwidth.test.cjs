'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const m=require('../docs/sync-v3-migration.js');
const bytes=v=>Buffer.byteLength(JSON.stringify(v),'utf8');
function synthetic(){
  const data={customers:[],policies:[],types:[],rem:[],views:[],campaigns:[],claims:[],files:[],order:[],logos:{},tint:{},tomb:{}};
  for(let i=0;i<500;i++){
    data.customers.push({id:'c'+i,name:'Customer '+i,phone:'09'+String(i).padStart(9,'0'),city:'Ahvaz',note:'نمونه اطلاعات مشتری '.repeat(8),_u:1700000000000+i});
    data.policies.push({id:'p'+i,customerId:'c'+i,number:'POL-'+i,premium:12500000,commission:1250000,installments:Array.from({length:6},(_,n)=>({id:'i'+i+'-'+n,amount:2000000,paid:n<2})),_u:1700000000000+i});
  }
  for(let i=0;i<20;i++) data.types.push({id:'t'+i,name:'Type '+i,docs:['identity','vehicle','address']});
  return {schema:2,updatedAt:1700000000000,data,settings:{theme:'dark',currency:'toman',tpl:{renew:'متن پیام یادآوری '.repeat(10)}},settingsMeta:{theme:1,currency:1,tpl:1},mapMeta:{logos:{},tint:{}}};
}
test('single-record payload is substantially smaller than legacy full-state payload',()=>{
  const legacy=synthetic(), v3=m.toV3(legacy);
  const full=bytes({v:2,updatedAt:legacy.updatedAt,payload:legacy});
  const one=bytes(v3.records.customers.c250);
  const ratio=one/full;
  console.log('Synthetic benchmark bytes: legacy full state='+full+', one customer envelope='+one+', ratio='+(ratio*100).toFixed(3)+'%');
  assert.ok(one<full*0.02,'single record payload should be under 2% of full snapshot');
});
test('unrelated record edit does not require serializing embedded file images',()=>{
  const legacy=synthetic();
  legacy.data.files.push({id:'photo1',cid:'c250',img:'data:image/jpeg;base64,'+'A'.repeat(160000),name:'large.jpg'});
  const v3=m.toV3(legacy);
  const changed=Object.assign({},v3.records.customers.c250.value,{note:'updated'});
  const one=bytes(m.toV3({...legacy,data:{...legacy.data,customers:[changed]}}).records.customers.c250);
  const image=bytes(v3.records.files.photo1);
  assert.ok(one<image/20,'editing a customer must not retransmit unrelated file image');
});

test('record plus compact journal marker stays small in both directions',()=>{
  const legacy=synthetic(),v3=m.toV3(legacy),record=v3.records.customers.c250;
  const journal={path:'records/customers/c250',version:{clock:1700000000001,device:'a'.repeat(32)}};
  const full=bytes({v:2,updatedAt:legacy.updatedAt,payload:legacy});
  const upload=bytes(record)+bytes(journal),download=bytes(journal)+bytes(record);
  console.log('Journal benchmark bytes: upload record+marker='+upload+', download marker+record='+download+', full snapshot='+full);
  assert.ok(upload<full*0.02);
  assert.ok(download<full*0.02);
});
