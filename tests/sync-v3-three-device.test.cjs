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
const rolloutLib=require('../docs/sync-v3-rollout.js');
const bootstrapLib=require('../docs/sync-v3-bootstrap.js');

function clone(v){return v===undefined?undefined:JSON.parse(JSON.stringify(v));}
function sample(){return {schema:2,data:{customers:[{id:'c1',name:'Original'}],policies:[{id:'p1',customerId:'c1',number:'P-1'}],types:[],rem:[],views:[],campaigns:[],claims:[],files:[],order:['c1'],logos:{},tint:{},tomb:{}},settings:{theme:'dark'},settingsMeta:{theme:1},mapMeta:{logos:{},tint:{}}};}
function fakeCrypto(seed){
  return {
    getRandomValues(bytes){bytes.fill(seed);return bytes;},
    subtle:{async digest(algorithm,bytes){
      let h=2166136261;for(let i=0;i<bytes.length;i++)h=Math.imul(h^bytes[i],16777619)>>>0;
      const out=new Uint8Array(32);for(let i=0;i<32;i++)out[i]=(h>>>((i%4)*8))&255;return out.buffer;
    }}
  };
}
function fakeStorage(){const values={};return {getItem:k=>values[k]??null,setItem:(k,v)=>{values[k]=String(v);},removeItem:k=>{delete values[k];},dump:()=>clone(values)};}
function fakeFirebase(initial){
  const root={bimehban:{shared:{state:{payload:clone(initial)},v3Ready:{devices:{}},v3:null}}};
  const rev=new Map(),subscribers=new Set();
  function parts(path){return path.split('/').filter(Boolean);}
  function get(path){let n=root;for(const p of parts(path)){if(n===null||n===undefined)return null;n=n[p];}return n===undefined?null:n;}
  function set(path,value){const ps=parts(path);let n=root;for(let i=0;i<ps.length-1;i++){if(!n[ps[i]]||typeof n[ps[i]]!=='object')n[ps[i]]={};n=n[ps[i]];}if(value===null)delete n[ps[ps.length-1]];else n[ps[ps.length-1]]=clone(value);}
  function tag(path){return get(path)===null?'null_etag':'e'+(rev.get(path)||0);}
  function notify(path,value){
    for(const s of subscribers){
      if(path.startsWith(s.path+'/')){
        const key=path.slice(s.path.length+1);
        if(key.includes('/'))continue;
        s.handlers.onData({event:'put',data:{path:'/'+key,data:clone(value)}});
      }
    }
  }
  function transport(prefix){
    return {
      async request(path,method='GET',body,etag){
        const full=prefix+(path?'/'+path:'');
        if(method==='GET')return {data:clone(get(full)),etag:tag(full)};
        if(method==='PUT'){
          if(etag&&etag!==tag(full))return {conflict:true};
          set(full,body);rev.set(full,(rev.get(full)||0)+1);
          if(full.includes('/changes/'))notify(full,body);
          return {ok:true,etag:tag(full)};
        }
        throw new Error('Unsupported fake Firebase method '+method);
      },
      superviseStream(path,handlers,opts){
        const full=prefix+(path?'/'+path:'');
        let start='0000000000000000';
        const match=String(opts&&opts.query||'').match(/startAt=%22([^%]+)%22/);
        if(match)start=decodeURIComponent(match[1]);
        const data=get(full),filtered={};
        if(data&&typeof data==='object')Object.keys(data).sort().forEach(k=>{if(k>=start)filtered[k]=clone(data[k]);});
        handlers.onData({event:'put',data:{path:'/',data:Object.keys(filtered).length?filtered:null}});
        const sub={path:full,handlers};subscribers.add(sub);
        return {stop(){subscribers.delete(sub);},reconnectNow(){}};
      }
    };
  }
  return {shared:transport('bimehban/shared'),v3:transport('bimehban/shared/v3'),read:path=>clone(get(path)),root};
}
function makeDevice(seed,cloud){
  const storage=fakeStorage(),cryptoObject=fakeCrypto(seed),deviceId=core.getDeviceId(storage,cryptoObject);
  let local={data:clone(sample().data),settings:clone(sample().settings)},meta=null,session=null;
  const outbox=outboxLib.createOutbox(storage),sender=senderLib.createSender(cloud.v3,core),rollout=rolloutLib.createRollout(cloud.shared,3);
  const bootstrap=bootstrapLib.createBootstrap({
    core,migration,engine,rollout,sharedTransport:cloud.shared,storage,cryptoObject,
    getLocalState:()=>local,getMeta:()=>meta,setMeta:m=>{meta=m;storage.setItem('bb_sync_v3_meta',JSON.stringify(m));},
    applyRemoteState:s=>{local=clone(s);},
    createSession:ctx=>{
      session=sessionLib.createSession({transport:cloud.v3,core,engine,events,keyedEvents:keyed,outbox,sender,
        deviceId:ctx.deviceId,sources:ctx.meta.rolloutDevices,cursorStore:storage,
        getMeta:()=>meta,setMeta:m=>{meta=m;storage.setItem('bb_sync_v3_meta',JSON.stringify(m));},
        applyRemoteState:s=>{local=clone(s);}
      });
      return session;
    }
  });
  return {deviceId,storage,bootstrap,outbox,setMeta:m=>{meta=m;storage.setItem('bb_sync_v3_meta',JSON.stringify(m));},get local(){return local;},get meta(){return meta;},get session(){return session;}};
}
async function wait(){await new Promise(resolve=>setImmediate(resolve));await new Promise(resolve=>setImmediate(resolve));}
async function change(device,mutate){
  const state=clone(device.local);mutate(state.data,state.settings);
  const clock=core.createPersistentClock(device.storage,device.deviceId);
  const tracked=engine.trackData(state.data,device.meta,clock,state.settings);
  device.setMeta(tracked.meta);
  tracked.operations.forEach(op=>device.outbox.enqueue(op.path,op.version));
  await device.session.flush();
}

test('three-device migration, record journal delivery, and cursor-based offline recovery',async()=>{
  const cloud=fakeFirebase(sample()),a=makeDevice(1,cloud),b=makeDevice(2,cloud),c=makeDevice(3,cloud);
  const devices=[a,b,c];
  for(const d of devices)await d.bootstrap.registerReady('sync-v3-integration-1');
  for(const d of devices)await d.bootstrap.pauseDevice();
  const first=await a.bootstrap.activate();assert.equal(first.status,'active');
  assert.equal((await b.bootstrap.activate()).status,'active');
  assert.equal((await c.bootstrap.activate()).status,'active');
  assert.deepEqual(a.meta.rolloutDevices,[a.deviceId,b.deviceId,c.deviceId].sort());
  await change(a,(data)=>{data.customers[0].name='Changed on A';data.campaigns.push({id:'ca1',goal:7});});
  await wait();
  assert.equal(b.local.data.customers[0].name,'Changed on A');
  assert.equal(c.local.data.customers[0].name,'Changed on A');
  assert.deepEqual(b.local.data.campaigns,[{id:'ca1',goal:7}]);
  assert.deepEqual(c.local.data.campaigns,[{id:'ca1',goal:7}]);
  const before=JSON.parse(b.storage.getItem('bb_sync_v3_cursors'));
  b.bootstrap.stop();
  await change(a,(data)=>{data.policies[0].number='P-2';});
  await wait();
  assert.equal(c.local.data.policies[0].number,'P-2');
  assert.equal(b.local.data.policies[0].number,'P-1');
  assert.equal((await b.bootstrap.activate()).status,'active');
  await wait();
  assert.equal(b.local.data.policies[0].number,'P-2');
  const after=JSON.parse(b.storage.getItem('bb_sync_v3_cursors'));
  assert.ok(after[a.deviceId]>before[a.deviceId]);
  for(const d of devices)d.bootstrap.stop();
});
