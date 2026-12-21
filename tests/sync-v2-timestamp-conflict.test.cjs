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
  assert.equal(x.result.conflicts,undefined);
  assert.equal(x.result.ch,true);
  assert.equal(x.data.policies[0].value,'new');
});
