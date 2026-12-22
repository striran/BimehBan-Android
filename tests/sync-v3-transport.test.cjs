'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const transportLib = require('../docs/sync-v3-transport.js');

test('Firebase paths encode each key segment', () => {
  assert.equal(transportLib.encodePath('/records/customer one/a.b/'), 'records/customer%20one/a.b');
});

test('SSE parser handles event and JSON data', () => {
  assert.deepEqual(transportLib.parseSseBlock('event: put\ndata: {"path":"/a","data":{"id":"a"}}'), {
    event:'put', data:{path:'/a',data:{id:'a'}}
  });
});

test('SSE parser joins multiline data fields', () => {
  assert.deepEqual(transportLib.parseSseBlock('event: patch\ndata: {"path":"/","data":\ndata: {"x":1}}'), {
    event:'patch', data:{path:'/',data:{x:1}}
  });
});

test('SSE comments and empty frames are ignored', () => {
  assert.equal(transportLib.parseSseBlock(': keep-alive\n\n'), null);
});

test('transport sends ETag reads and conditional writes', async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({url,init});
    return {ok:true,status:200,headers:{get:()=> 'etag-1'},text:async()=> '{"ok":true}'};
  };
  const tr = transportLib.createTransport({databaseURL:'https://demo-default-rtdb.firebaseio.com',getToken:async()=> 'token',fetch:fakeFetch});
  const read = await tr.request('/v3/records/customers', 'GET');
  assert.equal(read.etag,'etag-1');
  assert.equal(calls[0].init.headers['X-Firebase-ETag'],'true');
  await tr.request('/v3/records/customers/c1','PUT',{value:1},'etag-1');
  assert.equal(calls[1].init.headers['if-match'],'etag-1');
  assert.equal(calls[1].init.body,'{"value":1}');
});

test('transport surfaces precondition conflicts without overwriting', async () => {
  const tr = transportLib.createTransport({databaseURL:'https://demo-default-rtdb.firebaseio.com',getToken:async()=> 'token',
    fetch:async()=>({ok:false,status:412,headers:{get:()=> 'new-etag'},text:async()=> 'null'})});
  const result = await tr.request('/v3/records/customers/c1','PUT',{v:2},'old-etag');
  assert.equal(result.conflict,true);
  assert.equal(result.etag,'new-etag');
});

test('SSE stream consumes initial and incremental events without silent mode', async () => {
  const calls = [], events = [], traffic = [];
  const encoder = new TextEncoder();
  const chunks = [
    encoder.encode('event: put\ndata: {"path":"/","data":{"c1":{"id":"c1"}}}\n\n'),
    encoder.encode('event: put\ndata: {"path":"/c2","data":{"id":"c2"}}\n\n')
  ];
  const fakeFetch = async (url, init) => {
    calls.push({url,init});
    let i = 0;
    return {ok:true,status:200,body:{getReader:()=>({read:async()=>i<chunks.length?{done:false,value:chunks[i++]}:{done:true}})}};
  };
  const tr = transportLib.createTransport({databaseURL:'https://demo-default-rtdb.firebaseio.com',getToken:async()=> 'token',fetch:fakeFetch,onTraffic:(d,n)=>traffic.push([d,n])});
  await tr.openStream('/v3/records/customers',{onData:e=>events.push(e)});
  assert.equal(calls.length,1);
  assert.equal(calls[0].url.includes('print=silent'),false);
  assert.equal(events.length,2);
  assert.equal(events[1].data.path,'/c2');
  assert.equal(traffic.filter(x=>x[0]==='down').length,2);
});

test('SSE parser survives arbitrary chunk boundaries and flushes the final event at EOF',async()=>{
  const text='event: put\ndata: {"path":"/final","data":{"name":"مشتری"}}';
  const bytes=new TextEncoder().encode(text);
  const cut=Math.floor(bytes.length/2), chunks=[bytes.slice(0,cut),bytes.slice(cut)];
  let i=0; const events=[];
  const tr=transportLib.createTransport({databaseURL:'https://demo-default-rtdb.firebaseio.com',getToken:async()=>'token',
    fetch:async()=>({ok:true,status:200,body:{getReader:()=>({read:async()=>i<chunks.length?{done:false,value:chunks[i++]}:{done:true}})}})});
  await tr.openStream('/v3/records/customers',{onData:e=>events.push(e)});
  assert.equal(events.length,1);
  assert.equal(events[0].data.data.name,'مشتری');
});
test('SSE auth revocation is surfaced to the caller',async()=>{
  const bytes=new TextEncoder().encode('event: auth_revoked\ndata: {"reason":"permission_denied"}\n\n');
  let i=0; const errors=[];
  const tr=transportLib.createTransport({databaseURL:'https://demo-default-rtdb.firebaseio.com',getToken:async()=>'token',
    fetch:async()=>({ok:true,status:200,body:{getReader:()=>({read:async()=>i++===0?{done:false,value:bytes}:{done:true}})}})});
  await tr.openStream('/v3/records/customers',{onError:e=>errors.push(e)});
  assert.equal(errors.length,1);
  assert.match(errors[0].message,/auth_revoked/);
});

test('stream supervisor reconnects with bounded exponential backoff and can stop',async()=>{
  const timers=[]; let nextId=0,opens=0;
  const tr=transportLib.createTransport({databaseURL:'https://demo-default-rtdb.firebaseio.com',getToken:async()=>'token',
    fetch:async()=>{opens++;return {ok:true,status:200,body:{getReader:()=>({read:async()=>({done:true})})}};}});
  const manager=tr.superviseStream('/v3/records/customers',{},{
    baseDelay:100,maxDelay:250,
    setTimeout:(fn,delay)=>{const item={id:++nextId,fn,delay};timers.push(item);return item.id;},
    clearTimeout:id=>{const i=timers.findIndex(x=>x.id===id);if(i>=0)timers.splice(i,1);}
  });
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(opens,1); assert.equal(timers[0].delay,100);
  const first=timers.shift(); first.fn();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(opens,2); assert.equal(timers[0].delay,200);
  manager.stop(); assert.equal(manager.isStopped(),true); assert.equal(timers.length,0);
});
test('stream supervisor refreshes the token and reconnects after auth revocation',async()=>{
  const timers=[];let opens=0,tokens=0;
  const bytes=new TextEncoder().encode('event: auth_revoked\\ndata: {"reason":"expired"}\\n\\n');
  const tr=transportLib.createTransport({databaseURL:'https://demo-default-rtdb.firebaseio.com',getToken:async()=> 'token-'+(++tokens),
    fetch:async()=>{
      opens++;
      if(opens===1){let i=0;return {ok:true,status:200,body:{getReader:()=>({read:async()=>i++===0?{done:false,value:bytes}:{done:true}})}};}
      return {ok:false,status:401,headers:{get:()=>null},text:async()=> 'unauthorized'};
    }});
  const manager=tr.superviseStream('/v3/records/customers',{onError:()=>{}},{
    setTimeout:(fn,delay)=>{const item={fn,delay};timers.push(item);return timers.length;},
    clearTimeout:id=>{const index=id-1;if(index>=0)timers[index]=null;}
  });
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(manager.isStopped(),false);assert.equal(opens,1);assert.ok(timers.some(Boolean));
  const next=timers.find(Boolean);next.fn();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(opens,2);assert.equal(tokens,2);assert.equal(manager.isStopped(),false);
  manager.stop();
});
test('supervised SSE stream appends cursor query parameters',async()=>{
  let target='';
  const tr=transportLib.createTransport({databaseURL:'https://example.firebaseio.com/v3',getToken:async()=>'token',
    fetch:async url=>{target=url;return {ok:false,status:401};}});
  const stream=tr.superviseStream('changes/device',{onError:()=>{}},{query:'orderBy=%22$key%22&startAt=%220000000000000001%22',setTimeout:()=>1,clearTimeout:()=>{}});
  await new Promise(resolve=>setImmediate(resolve));stream.stop();
  assert.ok(target.includes('orderBy=%22$key%22'));
  assert.ok(target.includes('startAt=%220000000000000001%22'));
});

test('failed network attempts still count outbound payload bytes',async()=>{
  const traffic=[];
  const tr=transportLib.createTransport({
    databaseURL:'https://demo-default-rtdb.firebaseio.com',
    getToken:async()=>'token',
    fetch:async()=>{throw new TypeError('offline');},
    onTraffic:(direction,bytes)=>traffic.push({direction,bytes})
  });
  await assert.rejects(()=>tr.request('records/customers/c1','PUT',{name:'changed'},'etag'),/offline/);
  assert.equal(traffic.length,1);
  assert.equal(traffic[0].direction,'up');
  assert.ok(traffic[0].bytes>0);
});

test('supervised streams defer a retry for an explicit cooldown without opening immediately',async()=>{
  const timers=[];let nextId=0,opens=0;
  const tr=transportLib.createTransport({databaseURL:'https://demo-default-rtdb.firebaseio.com',getToken:async()=>'token',
    fetch:async()=>{opens++;return {ok:true,status:200,body:{getReader:()=>({read:()=>new Promise(()=>{})})}};}});
  const manager=tr.superviseStream('/v3/changes/device',{},{ 
    setTimeout:(fn,delay)=>{const item={id:++nextId,fn,delay};timers.push(item);return item.id;},
    clearTimeout:id=>{const i=timers.findIndex(x=>x.id===id);if(i>=0)timers.splice(i,1);}
  });
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(opens,1);
  manager.reconnectAfter(45000);
  assert.equal(timers.length,1);
  assert.equal(timers[0].delay,45000);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(opens,1,'the old stream is not reopened immediately');
  const retry=timers.shift();retry.fn();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(opens,2,'the stream reopens only after the cooldown');
  manager.stop();
});


test('request supports incremental journal cursor query parameters',async()=>{
  let target='';
  const tr=transportLib.createTransport({
    databaseURL:'https://demo-default-rtdb.firebaseio.com/v3',
    getToken:async()=>'token',
    fetch:async(url)=>{target=url;return {ok:true,status:200,headers:{get:()=> 'e'},text:async()=> 'null'};}
  });
  await tr.request('changesV2/device','GET',undefined,undefined,'orderBy=%22$key%22&startAt=%22-O012345678901234567%22');
  assert.ok(target.includes('orderBy=%22$key%22'));
  assert.ok(target.includes('startAt=%22-O012345678901234567%22'));
});

test('stream backoff is not reset by the initial Firebase put event before a quick disconnect',async()=>{
  const timers=[];let nextId=0,opens=0,onOpenCount=0;
  const bytes=new TextEncoder().encode('event: put\\ndata: {"path":"/","data":null}\\n\\n');
  const tr=transportLib.createTransport({
    databaseURL:'https://demo-default-rtdb.firebaseio.com',
    getToken:async()=>'token',
    fetch:async()=>{
      opens++;let delivered=false;
      return {ok:true,status:200,body:{getReader:()=>({read:async()=>{
        if(!delivered){delivered=true;return {done:false,value:bytes};}
        return {done:true};
      }})}};
    }
  });
  const manager=tr.superviseStream('/changes/device',{onOpen:()=>onOpenCount++},{ 
    baseDelay:100,maxDelay:1000,stableAfter:100000,
    setTimeout:(fn,delay)=>{const item={id:++nextId,fn,delay};timers.push(item);return item.id;},
    clearTimeout:id=>{const i=timers.findIndex(x=>x.id===id);if(i>=0)timers.splice(i,1);}
  });
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(opens,1);
  assert.equal(onOpenCount,1);
  assert.equal(timers[0].delay,100);
  const first=timers.shift();first.fn();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(opens,2);
  assert.equal(onOpenCount,2);
  assert.equal(timers[0].delay,200,'the initial put event must not reset the reconnect backoff');
  manager.stop();
  assert.equal(timers.length,0);
});


test('idle live streams are aborted and enter bounded recovery instead of remaining silently stuck',async()=>{
  const timers=[];let nextId=0,signal=null,errors=[];
  const tr=transportLib.createTransport({
    databaseURL:'https://demo-default-rtdb.firebaseio.com',
    getToken:async()=>'token',
    fetch:async(url,init)=>{
      signal=init.signal;
      return {ok:true,status:200,body:{getReader:()=>({read:()=>new Promise((resolve,reject)=>{
        signal.addEventListener('abort',()=>{const error=new Error('The operation was aborted');error.name='AbortError';reject(error);},{once:true});
      })})}};
    }
  });
  const manager=tr.superviseStream('/changes/device',{onError:error=>errors.push(error)},{ 
    baseDelay:100,maxDelay:1000,stableAfter:100000,
    setTimeout:(fn,delay)=>{const item={id:++nextId,fn,delay};timers.push(item);return item.id;},
    clearTimeout:id=>{const i=timers.findIndex(x=>x.id===id);if(i>=0)timers.splice(i,1);}
  });
  await new Promise(resolve=>setImmediate(resolve));
  assert.ok(signal,'stream request should open');
  const watchdog=timers.find(item=>item.delay===90000);
  assert.ok(watchdog,'stream should have an idle watchdog');
  watchdog.fn();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(signal.aborted,true,'idle watchdog should abort a dead stream');
  assert.equal(errors.length,1,'idle timeout should be surfaced to the session');
  assert.ok(timers.some(item=>item.delay===100),'the stream should reconnect with bounded backoff');
  manager.stop();
});


test('stalled Firebase REST requests time out and are classified as retryable network failures',async()=>{
  let signal=null;
  const tr=transportLib.createTransport({
    databaseURL:'https://demo-default-rtdb.firebaseio.com',
    getToken:async()=>'token',
    requestTimeoutMs:15,
    fetch:async(url,init)=>new Promise((resolve,reject)=>{
      signal=init.signal;
      signal.addEventListener('abort',()=>{
        const error=new Error('The operation was aborted');
        error.name='AbortError';
        reject(error);
      },{once:true});
    })
  });
  await assert.rejects(
    ()=>tr.request('records/customers/c1','GET'),
    error=>error&&error.syncNetworkError===true&&/did not respond within 15ms/.test(error.message)
  );
  assert.ok(signal&&signal.aborted,'the request AbortController must be triggered at the timeout');
});
