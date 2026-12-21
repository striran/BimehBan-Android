'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const html=fs.readFileSync(path.join(__dirname,'../docs/index.html'),'utf8');
function extractFunction(source,signature){
  const start=source.indexOf(signature);
  assert.notEqual(start,-1,'function exists in app source');
  const open=source.indexOf('{',start);
  let depth=0,quote=null,escape=false;
  for(let i=open;i<source.length;i++){
    const ch=source[i];
    if(quote){if(escape)escape=false;else if(ch==='\\')escape=true;else if(ch===quote)quote=null;continue;}
    if(ch==='"'||ch==="'"||ch==='\x60'){quote=ch;continue;}
    if(ch==='{')depth++;
    else if(ch==='}'&&--depth===0)return source.slice(start,i+1);
  }
  throw new Error('Unclosed function');
}
function runMerge(local,remote){
  const data={policies:[local],tomb:{}};
  const context={ST:{data},XCOLS:['policies'],xhash:(collection,row)=>{
    const copy=Object.assign({},row);delete copy._u;
    return JSON.stringify(copy);
  }};
  const fn=vm.runInNewContext('('+extractFunction(html,'function xmerge(R)')+')',context);
  return {result:fn({policies:[remote],tomb:{}}),data};
}
test('legacy sync blocks equal-timestamp divergent records without changing local data',()=>{
  const local={id:'policy-private',_u:123,value:'local-version'};
  const remote={id:'policy-private',_u:123,value:'remote-version'};
  const x=runMerge(local,remote);
  assert.equal(x.result.ch,false);
  assert.equal(x.result.push,false);
  assert.equal(x.result.conflicts.length,1);
  assert.equal(x.result.conflicts[0].collection,'policies');
  assert.equal(x.data.policies[0].value,'local-version');
});
test('legacy sync still accepts a strictly newer remote record',()=>{
  const local={id:'policy-private',_u:123,value:'old'};
  const remote={id:'policy-private',_u:124,value:'new'};
  const x=runMerge(local,remote);
  assert.equal(x.result.conflicts.length,0);
  assert.equal(x.result.ch,true);
  assert.equal(x.data.policies[0].value,'new');
});

test('legacy tracker advances an edited record timestamp even when the wall clock has not advanced',()=>{
  const local={id:'p1',_u:500,value:'before'};
  const ctx={ST:{data:{policies:[local],tomb:{}}},XS:{h:{},init:false,dirty:false},XCOLS:['policies'],Date:{now:()=>500},xhash:(collection,row)=>{const copy=Object.assign({},row);delete copy._u;return JSON.stringify(copy);}};
  const track=vm.runInNewContext('('+extractFunction(html,'function xtrack()')+')',ctx);
  track();
  assert.equal(local._u,500,'first pass only records the baseline');
  local.value='after';
  track();
  assert.equal(local._u,501,'an edit must get a strictly newer timestamp');
  assert.equal(ctx.XS.dirty,true);
});
test('both legacy transports check equal-timestamp conflicts before cloud writes',()=>{
  const encrypted=extractFunction(html,'function xsync(force, mode)');
  const firebase=extractFunction(html,'function fbSync(force)');
  assert.match(encrypted,/m\.conflicts\s*&&\s*m\.conflicts\.length/);
  assert.match(firebase,/merge\.conflicts\s*&&\s*merge\.conflicts\.length/);
  assert.ok(encrypted.indexOf('m.conflicts')<encrypted.indexOf("fetch(xurl(c), { method: 'PUT'"));
  assert.ok(firebase.indexOf('merge.conflicts')<firebase.indexOf("fbDbFetch('PUT'"));
});

test('master normalization runs before stamping and master apply does not mutate stamped rows afterward',()=>{
  const helper=extractFunction(html,'function fbNormalizeMasterSnapshot(source)');
  const apply=extractFunction(html,'function fbApplyPayloadToDevice(payload, options)');
  const publish=extractFunction(html,'function fbPublishLocalMaster()');
  const adopt=extractFunction(html,'function fbAdoptCloud()');
  assert.match(helper,/ST\s*=\s*\{\s*data:\s*clone\(source\.data\)/);
  assert.match(helper,/migrate\(\)/);
  assert.match(helper,/finally\s*\{\s*ST\s*=\s*previous/);
  assert.match(apply,/options\.skipMigrate\s*!==\s*true\)\s*migrate\(\)/);
  assert.match(publish,/fbNormalizeMasterSnapshot\(/);
  assert.match(publish,/fbApplyPayloadToDevice\\(result\\.prepared\\.payload,\\s*\\{\\s*skipMigrate:\\s*true,\\s*clearMasterHold:\\s*true\\s*\\}\\)/);
  assert.match(adopt,/fbApplyPayloadToDevice\\(got\\.data\\.payload,\\s*\\{\\s*skipMigrate:\\s*true,\\s*clearMasterHold:\\s*true\\s*\\}\\)/);
});

test('unresolved master adoption hold prevents automatic sync from entering Firebase',async()=>{
  const firebase=extractFunction(html,'function fbSync(force)');
  const calls=[];
  const context={
    FB:{busy:false},XS:{busy:false},
    xl:(key)=>key==='bb_fb_master_adopt_required'?{reason:'equal-timestamp-conflicts'}:null,
    xstat:(message)=>calls.push(message),
    Promise,navigator:{onLine:true}
  };
  const sync=vm.runInNewContext('('+firebase+')',context);
  await sync(false);
  assert.equal(context.FB.busy,false);
  assert.equal(context.XS.busy,false);
  assert.equal(calls.length,1);
  assert.match(calls[0],/موقتاً متوقف/);
});

test('manual master adoption locks sync before its confirmation dialog',()=>{
  const adopt=extractFunction(html,'function fbAdoptCloud()');
  assert.ok(adopt.indexOf("xs('bb_fb_master_adopt_required'")<adopt.indexOf('confirmD('));
  assert.ok(adopt.indexOf('FB.busy = true; XS.busy = true;')<adopt.indexOf('confirmD('));
  assert.match(adopt,/clearMasterHold:\\s*true/);
  assert.match(adopt,/fbMasterShapeReport\\(got\\.data, validationError\\)/);
});

test('master structure diagnostic contains only collection shapes and counts, not customer records',()=>{
  const helper=extractFunction(html,'function fbMasterShapeReport(document, validationError)');
  const context={
    window:{BBSyncV3Migration:{COLLECTIONS:['customers','rem']}},
    BBSyncV3Migration:{COLLECTIONS:['customers','rem']},Date,Array,Object
  };
  const report=vm.runInNewContext('('+helper+')',context)(
    {payload:{schema:2,updatedAt:123,data:{customers:[{id:'private-customer-id'}]},settings:{theme:'dark'}}},
    new Error('missing rem')
  );
  const serialized=JSON.stringify(report);
  assert.match(serialized,/"name":"customers"/);
  assert.match(serialized,/"count":1/);
  assert.match(serialized,/"name":"rem"/);
  assert.doesNotMatch(serialized,/private-customer-id/);
});
