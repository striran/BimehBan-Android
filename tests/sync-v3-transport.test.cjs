'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const t = require('../docs/sync-v3-transport.js');

test('Firebase paths encode each key segment', () => {
  assert.equal(t.encodePath('/records/customer one/a.b/'), 'records/customer%20one/a.b');
});

test('SSE parser handles event and JSON data', () => {
  assert.deepEqual(t.parseSseBlock('event: put\ndata: {"path":"/a","data":{"id":"a"}}'), {
    event:'put', data:{path:'/a',data:{id:'a'}}
  });
});

test('SSE parser joins multiline data fields', () => {
  assert.deepEqual(t.parseSseBlock('event: patch\ndata: {"path":"/","data":\ndata: {"x":1}}'), {
    event:'patch', data:{path:'/',data:{x:1}}
  });
});

test('SSE comments and empty frames are ignored', () => {
  assert.equal(t.parseSseBlock(': keep-alive\n\n'), null);
});

test('transport sends ETag reads and conditional writes', async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({url,init});
    return {ok:true,status:200,headers:{get:()=> 'etag-1'},text:async()=> '{"ok":true}'};
  };
  const tr = t.createTransport({databaseURL:'https://demo-default-rtdb.firebaseio.com',getToken:async()=> 'token',fetch:fakeFetch});
  const read = await tr.request('/v3/records/customers', 'GET');
  assert.equal(read.etag,'etag-1');
  assert.equal(calls[0].init.headers['X-Firebase-ETag'],'true');
  await tr.request('/v3/records/customers/c1','PUT',{value:1},'etag-1');
  assert.equal(calls[1].init.headers['if-match'],'etag-1');
  assert.equal(calls[1].init.body,'{"value":1}');
});

test('transport surfaces precondition conflicts without overwriting', async () => {
  const tr = t.createTransport({databaseURL:'https://demo-default-rtdb.firebaseio.com',getToken:async()=> 'token',
    fetch:async()=>({ok:false,status:412,headers:{get:()=> 'new-etag'},text:async()=> 'null'})});
  const result = await tr.request('/v3/records/customers/c1','PUT',{v:2},'old-etag');
  assert.equal(result.conflict,true);
  assert.equal(result.etag,'new-etag');
});
