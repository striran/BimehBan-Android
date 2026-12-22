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
  const rev=new Map(),subscribers=new Set(),staleReadQueues=new Map();
  const metrics={up:0,down:0,requests:[],streams:0,streamPaths:[],streamDown:0};
  let pushSequence=0;
  function bytes(value){return Buffer.byteLength(JSON.stringify(value===undefined?null:value),'utf8');}
  function resetMetrics(){metrics.up=0;metrics.down=0;metrics.requests=[];metrics.streams=0;metrics.streamPaths=[];metrics.streamDown=0;}
  function staleReads(path,count,value){
    if(typeof path!=='string'||!Number.isSafeInteger(count)||count<1)throw new Error('Invalid stale-read fixture.');
    staleReadQueues.set(path,{remaining:count,value:clone(value)});
  }
  function parts(path){return path.split('/').filter(Boolean);}
  function get(path){let n=root;for(const p of parts(path)){if(n===null||n===undefined)return null;n=n[p];}return n===undefined?null:n;}
  function set(path,value){const ps=parts(path);let n=root;for(let i=0;i<ps.length-1;i++){if(!n[ps[i]]||typeof n[ps[i]]!=='object')n[ps[i]]={};n=n[ps[i]];}if(value===null)delete n[ps[ps.length-1]];else n[ps[ps.length-1]]=clone(value);}
  function tag(path){return get(path)===null?'null_etag':'e'+(rev.get(path)||0);}
  function notify(path,value){
    for(const s of subscribers){
      if(path.startsWith(s.path+'/')){
        const key=path.slice(s.path.length+1);
        if(key.includes('/'))continue;
        const event={event:'put',data:{path:'/'+key,data:clone(value)}};
        metrics.down+=bytes(event);metrics.streamDown+=bytes(event);
        s.handlers.onData(event);
      }
    }
  }
  function transport(prefix){
    return {
      async request(path,method='GET',body,etag){
        const full=prefix+(path?'/'+path:'');
        metrics.up+=Buffer.byteLength(full,'utf8')+(body===undefined?0:bytes(body));
        metrics.requests.push({path:full,method:method,body:clone(body)});
        if(method==='GET'){
          const stale=staleReadQueues.get(full);
          let data;
          if(stale&&stale.remaining>0){data=clone(stale.value);stale.remaining--;if(!stale.remaining)staleReadQueues.delete(full);}
          else data=clone(get(full));
          metrics.down+=bytes(data);return {data:data,etag:tag(full)};
        }
        if(method==='PUT'){
          if(etag&&etag!==tag(full))return {conflict:true};
          set(full,body);rev.set(full,(rev.get(full)||0)+1);
          if(full.includes('/changes/')||full.includes('/changesV2/'))notify(full,body);
          metrics.down+=bytes(body);
          // Firebase Realtime Database REST PUT responds with the stored JSON
          // value, allowing the sender to confirm its revision before journaling.
          return {data:clone(body),etag:tag(full)};
        }
        if(method==='POST'){
          pushSequence++;
          const name='-O'+String(pushSequence).padStart(18,'0'),child=full+'/'+name;
          set(child,body);rev.set(child,(rev.get(child)||0)+1);
          if(full.includes('/changes/')||full.includes('/changesV2/'))notify(child,body);
          metrics.down+=bytes({name:name});
          return {data:{name:name},etag:tag(child)};
        }
        throw new Error('Unsupported fake Firebase method '+method);
      },
      superviseStream(path,handlers,opts){
        const full=prefix+(path?'/'+path:'');
        metrics.streams++;metrics.streamPaths.push(full);
        metrics.up+=Buffer.byteLength(full+String(opts&&opts.query||''),'utf8');
        let start='',end='\uffff';
        const match=String(opts&&opts.query||'').match(/startAt=%22([^%]+)%22/);
        const endMatch=String(opts&&opts.query||'').match(/endAt=%22([^%]+)%22/);
        if(match)start=decodeURIComponent(match[1]);
        if(endMatch)end=decodeURIComponent(endMatch[1]);
        const data=get(full),filtered={};
        if(data&&typeof data==='object')Object.keys(data).sort().forEach(k=>{if(k>=start&&k<=end)filtered[k]=clone(data[k]);});
        const initialEvent={event:'put',data:{path:'/',data:Object.keys(filtered).length?filtered:null}};
        metrics.down+=bytes(initialEvent);metrics.streamDown+=bytes(initialEvent);
        handlers.onData(initialEvent);
        const sub={path:full,handlers};subscribers.add(sub);
        return {stop(){subscribers.delete(sub);},reconnectNow(){}};
      }
    };
  }
  return {shared:transport('bimehban/shared'),v3:transport('bimehban/shared/v3'),read:path=>clone(get(path)),root,metrics,resetMetrics,staleReads};
}
function makeDevice(seed,cloud,initial,options){
  options=options||{};
  const storage=fakeStorage(),cryptoObject=fakeCrypto(seed),deviceId=core.getDeviceId(storage,cryptoObject),source=initial||sample();
  let local={data:clone(source.data),settings:clone(source.settings)},meta=null,session=null,clock=null;
  const outbox=outboxLib.createOutbox(storage),sender=senderLib.createSender(cloud.v3,core),rollout=rolloutLib.createRollout(cloud.shared,3);
  const bootstrap=bootstrapLib.createBootstrap({
    core,migration,engine,rollout,sharedTransport:cloud.shared,storage,cryptoObject,
    getLocalState:()=>local,getMeta:()=>meta,setMeta:m=>{meta=m;storage.setItem('bb_sync_v3_meta',JSON.stringify(m));},
    applyRemoteState:s=>{local=clone(s);},
    createSession:ctx=>{
      clock=ctx.clock;
      const persistTrackedLocal=()=>{
        const tracked=engine.trackData(local.data,meta,clock,local.settings);
        meta=tracked.meta;storage.setItem('bb_sync_v3_meta',JSON.stringify(meta));
        outbox.reconcile(engine.pendingOperations(meta,ctx.deviceId));
      };
      session=sessionLib.createSession({transport:cloud.v3,core,engine,events,keyedEvents:keyed,outbox,sender,
        deviceId:ctx.deviceId,sources:ctx.meta.rolloutDevices,cursorStore:storage,
        getMeta:()=>meta,setMeta:m=>{meta=m;storage.setItem('bb_sync_v3_meta',JSON.stringify(m));},
        observeRemote:envelope=>clock.observe(envelope),
        beforeRemoteApply:options.autoTrackAfterApply?async()=>{persistTrackedLocal();}:undefined,
        applyRemoteState:s=>{local=clone(s);},
        afterApply:options.autoTrackAfterApply?async()=>{persistTrackedLocal();if(outbox.list().length)await session.flush();}:undefined
      });
      return session;
    }
  });
  return {deviceId,storage,bootstrap,outbox,setMeta:m=>{meta=m;storage.setItem('bb_sync_v3_meta',JSON.stringify(m));},setLocal:s=>{local=clone(s);},get local(){return local;},get meta(){return meta;},get session(){return session;},get clock(){return clock;}};
}
async function wait(){for(let i=0;i<12;i++)await new Promise(resolve=>setImmediate(resolve));}
function largeSample(){
  const initial=sample();
  for(let i=2;i<=401;i++){
    initial.data.customers.push({id:'c'+i,name:'Customer '+i,phone:'09'+String(i).padStart(9,'0'),note:'sample customer data '.repeat(5),_u:10});
    initial.data.policies.push({id:'p'+i,customerId:'c'+i,number:'P-'+i,premium:12000000,commission:1200000,_u:10});
    initial.data.order.push('c'+i);
  }
  initial.data.files.push({id:'large-photo',name:'unrelated-image.jpg',img:'data:image/jpeg;base64,'+'A'.repeat(260000),_u:10});
  initial.updatedAt=Date.now();
  return initial;
}
async function change(device,mutate){
  const state=clone(device.local);mutate(state.data,state.settings);device.setLocal(state);
  const tracked=engine.trackData(state.data,device.meta,device.clock,state.settings);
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
  const before=JSON.parse(b.storage.getItem('bb_sync_v3_journal_cursors'));
  b.bootstrap.stop();
  await change(a,(data)=>{data.policies[0].number='P-2';});
  await wait();
  assert.equal(c.local.data.policies[0].number,'P-2');
  assert.equal(b.local.data.policies[0].number,'P-1');
  assert.equal((await b.bootstrap.activate()).status,'active');
  await wait();
  assert.equal(b.local.data.policies[0].number,'P-2');
  const after=JSON.parse(b.storage.getItem('bb_sync_v3_journal_cursors'));
  assert.ok(after[a.deviceId]>before[a.deviceId]);
  for(const d of devices)d.bootstrap.stop();
});

test('new customer creation synchronizes both the customer record and customer ordering to all three devices',async()=>{
  const cloud=fakeFirebase(sample()),a=makeDevice(21,cloud),b=makeDevice(22,cloud),c=makeDevice(23,cloud);
  const devices=[a,b,c];
  for(const device of devices)await device.bootstrap.registerReady('sync-v3-new-customer');
  for(const device of devices)await device.bootstrap.pauseDevice();
  for(const device of devices)assert.equal((await device.bootstrap.activate()).status,'active');
  await change(a,data=>{
    data.customers.push({id:'c-new',name:'New customer from A'});
    data.order.unshift('c-new');
  });
  await wait();
  for(const device of devices){
    assert.ok(device.local.data.customers.some(row=>row.id==='c-new'),'customer record must reach every device');
    assert.equal(device.local.data.customers[0].id,'c1','storage order must remain stable');
    assert.equal(device.local.data.order[0],'c-new','custom customer order must reach every device');
  }
  const storedCustomer=cloud.read('bimehban/shared/v3/records/customers/c-new');
  const storedOrder=cloud.read('bimehban/shared/v3/order/customers');
  assert.equal(storedCustomer.version.device,a.deviceId);
  assert.equal(storedOrder.version.device,'legacy','an appended record does not need a collection-order rewrite');
  assert.deepEqual(storedOrder.value,['c1'],'a newly appended record is materialized without an unnecessary collection-order write');
  assert.deepEqual(cloud.read('bimehban/shared/v3/order/customerOrder').value,['c-new','c1']);
  for(const device of devices)device.bootstrap.stop();
});

test('three-device customer creation survives a stale order read and the order pointer later reconciles',async()=>{
  const cloud=fakeFirebase(sample()),deviceOptions={autoTrackAfterApply:true},a=makeDevice(31,cloud,undefined,deviceOptions),b=makeDevice(32,cloud,undefined,deviceOptions),c=makeDevice(33,cloud,undefined,deviceOptions);
  const devices=[a,b,c];
  for(const device of devices)await device.bootstrap.registerReady('sync-v3-stale-order-race');
  for(const device of devices)await device.bootstrap.pauseDevice();
  for(const device of devices)assert.equal((await device.bootstrap.activate()).status,'active');
  const previousOrder=cloud.read('bimehban/shared/v3/order/customers');
  assert.ok(previousOrder&&previousOrder.version,'initial customer-order envelope must exist');
  // One old read is consumed by the sender's ETag preflight. The next eight
  // simulate four stale reads on each receiver after the journal POST is visible.
  cloud.staleReads('bimehban/shared/v3/order/customers',9,previousOrder);
  await change(a,data=>{
    data.customers.unshift({id:'c-stale-race',name:'Customer while order read is stale'});
    data.order.unshift('c-stale-race');
  });
  await new Promise(resolve=>setTimeout(resolve,1500));
  for(const device of [b,c]){
    assert.ok(device.local.data.customers.some(row=>row.id==='c-stale-race'),
      'the independent customer record must arrive even while order/customers is temporarily stale');
    assert.equal(device.session.getDeferredJournal(a.deviceId).length,1,
      'the stale order journal pointer must be preserved separately');
  }
  const committedOrder=cloud.read('bimehban/shared/v3/order/customers');
  assert.ok(committedOrder.version.clock>previousOrder.version.clock);
  assert.deepEqual(committedOrder.value,['c-stale-race','c1']);
  const committedCustomerOrder=cloud.read('bimehban/shared/v3/order/customerOrder');
  assert.deepEqual(committedCustomerOrder.value,['c-stale-race','c1'],'custom customer order must also be committed independently');
  await new Promise(resolve=>setTimeout(resolve,5500));
  for(const device of [b,c]){
    assert.equal(device.session.getDeferredJournal(a.deviceId).length,0,
      'deferred order pointer must clear after the committed record becomes readable');
    assert.equal(device.local.data.order[0],'c-stale-race','customerOrder should materialize from the independently committed path; cloud='+JSON.stringify(committedCustomerOrder)+' local='+JSON.stringify(device.local.data.order)+' meta='+JSON.stringify(device.meta.order.customerOrder));
    assert.ok(device.local.data.customers.some(row=>row.id==='c-stale-race'));
  }
  // Reverse direction as well: the spouse device creates a customer and the
  // other two devices must receive it without requiring a full-state transfer.
  await change(b,data=>{
    data.customers.push({id:'c-from-b',name:'Customer from device B'});
    data.order.unshift('c-from-b');
  });
  await new Promise(resolve=>setTimeout(resolve,300));
  for(const device of [a,c]){
    assert.ok(device.local.data.customers.some(row=>row.id==='c-from-b'),
      'a customer created on the spouse/source device must reach the other peers');
    assert.equal(device.local.data.order[0],'c-from-b',
      'the custom customer order must reach the other peers');
  }
  for(const device of devices)device.bootstrap.stop();
});

test('three-device single-record sync uses peer streams and stays below 2 percent of a full snapshot',async()=>{
  const initial=largeSample(),cloud=fakeFirebase(initial);
  const a=makeDevice(11,cloud,initial),b=makeDevice(12,cloud,initial),c=makeDevice(13,cloud,initial),devices=[a,b,c];
  for(const device of devices)await device.bootstrap.registerReady('sync-v3-r9-bandwidth');
  for(const device of devices)await device.bootstrap.pauseDevice();
  for(const device of devices)assert.equal((await device.bootstrap.activate()).status,'active');
  assert.equal(cloud.metrics.streams,12,'each device opens legacy and POST-journal streams for its two peers');
  const legacyStreams=cloud.metrics.streamPaths.filter(path=>/\/changes\/[a-f0-9]{32}$/.test(path));
  const journalStreams=cloud.metrics.streamPaths.filter(path=>/\/changesV2\/[a-f0-9]{32}$/.test(path));
  assert.equal(legacyStreams.length,6);
  assert.equal(journalStreams.length,6);
  cloud.resetMetrics();
  const fullBytes=Buffer.byteLength(JSON.stringify({v:2,updatedAt:initial.updatedAt,payload:initial}),'utf8');
  await change(a,data=>{data.customers[249].name='Changed once on reference device';});
  await wait();
  assert.equal(b.local.data.customers[249].name,'Changed once on reference device');
  assert.equal(c.local.data.customers[249].name,'Changed once on reference device');
  assert.equal(cloud.metrics.requests.length,5,'one local record change should be one ETag read, one conditional write, one journal write, and one record fetch per peer');
  assert.ok(cloud.metrics.requests.every(request=>!request.path.endsWith('/state')&&!request.path.endsWith('/v3')),'steady-state sync must not read or write the full-state migration paths');
  assert.equal(cloud.metrics.requests.some(request=>JSON.stringify(request.body||'').includes('large-photo')),false,'an unrelated embedded file must not be uploaded');
  assert.ok(cloud.metrics.up+cloud.metrics.down<fullBytes*0.02,'single-record synchronization must stay below 2% of the legacy full snapshot');
  for(const device of devices)device.bootstrap.stop();
});
