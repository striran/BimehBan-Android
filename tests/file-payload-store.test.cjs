'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const root=path.join(__dirname,'..');
const html=fs.readFileSync(path.join(root,'docs/index.html'),'utf8');
const app=fs.readFileSync(path.join(root,'docs/sync-v3-app.js'),'utf8');
const engine=fs.readFileSync(path.join(root,'docs/sync-v3-engine.js'),'utf8');
const session=fs.readFileSync(path.join(root,'docs/sync-v3-session.js'),'utf8');
const storage=fs.readFileSync(path.join(root,'docs/sync-v3-storage.js'),'utf8');
const payloadStore=fs.readFileSync(path.join(root,'docs/file-payload-store.js'),'utf8');
const worker=fs.readFileSync(path.join(root,'docs/service-worker.js'),'utf8');
const edge=fs.readFileSync(path.join(root,'supabase/functions/bimehban-file-payloads/index.ts'),'utf8');

function fakeIndexedDB(){
  const databases=new Map();
  return {
    open(name,version){
      const request={};
      queueMicrotask(()=>{
        let db=databases.get(name);
        if(!db){
          const stores=new Map();
          db={stores,
            objectStoreNames:{contains:key=>stores.has(key)},
            createObjectStore:key=>{if(!stores.has(key))stores.set(key,new Map());},
            transaction(storeName){
              const tx={error:null,oncomplete:null,onerror:null,onabort:null};
              tx.objectStore=function(){
                const store=stores.get(storeName);
                if(!store)throw new Error('object store missing');
                return {
                  get(key){
                    const req={result:undefined,error:null,onsuccess:null,onerror:null};
                    queueMicrotask(()=>{
                      try{req.result=store.has(key)?structuredClone(store.get(key)):undefined;if(req.onsuccess)req.onsuccess({target:req});}
                      catch(error){req.error=error;if(req.onerror)req.onerror({target:req});}
                      queueMicrotask(()=>{if(tx.oncomplete)tx.oncomplete({target:tx});});
                    });
                    return req;
                  },
                  put(value,key){
                    const req={error:null};
                    queueMicrotask(()=>{
                      try{store.set(key,structuredClone(value));}
                      catch(error){tx.error=error;if(tx.onerror)tx.onerror({target:tx});return;}
                      queueMicrotask(()=>{if(tx.oncomplete)tx.oncomplete({target:tx});});
                    });
                    return req;
                  },
                  delete(key){
                    queueMicrotask(()=>{store.delete(key);queueMicrotask(()=>{if(tx.oncomplete)tx.oncomplete({target:tx});});});
                    return {};
                  }
                };
              };
              return tx;
            }
          };
          databases.set(name,db);
        }
        request.result=db;
        if(request.onupgradeneeded)request.onupgradeneeded({target:request});
        if(request.onsuccess)request.onsuccess({target:request});
      });
      return request;
    }
  };
}

function loadPayloadStore(options={}){
  const uploads=[];
  const files=new Map();
  const window={
    indexedDB:fakeIndexedDB(),
    Blob,
    TextEncoder,
    atob,
    navigator:{onLine:options.online!==false},
    ST:{data:{files:[]}},
    fbConfig:()=>({apiKey:'public-test-key'}),
    fbGetToken:async()=> 'firebase-id-token',
    _save:()=>true
  };
  class TestFileReader{
    readAsDataURL(blob){
      blob.arrayBuffer().then(buffer=>{
        this.result='data:'+(blob.type||'application/octet-stream')+';base64,'+Buffer.from(buffer).toString('base64');
        if(this.onload)this.onload();
      }).catch(error=>{this.error=error;if(this.onerror)this.onerror(error);});
    }
  }
  window.FileReader=TestFileReader;
  const fetch=async(url,request)=>{
    uploads.push({url,request});
    if(request.method==='PUT'){
      const id=url.split('/').slice(-2,-1)[0],field=url.split('/').pop();
      files.set(id+'/'+field,request.body);
      return new Response(JSON.stringify({ok:true}),{status:200,headers:{'Content-Type':'application/json'}});
    }
    if(request.method==='GET'){
      const id=url.split('/').slice(-2,-1)[0],field=url.split('/').pop();
      const blob=files.get(id+'/'+field);
      return blob?new Response(blob,{status:200}):new Response('{}',{status:404});
    }
    return new Response('{}',{status:200});
  };
  vm.runInNewContext(payloadStore,{window,fetch,Blob,TextEncoder,atob,FileReader:TestFileReader,Response,Uint8Array,Date,Promise,console});
  return {window,uploads,files,store:window.BBFilePayloadStore};
}

test('the sync controller moves attachments out before r61 tracks the files collection',()=>{
  const guard=app.indexOf('root.BBFilePayloadStore.prepareForSync()');
  const track=app.indexOf('BBSyncV3Engine.trackData(ST.data');
  assert.ok(guard>=0&&track>guard,'private payload preparation must complete before the r61 engine hashes files');
  assert.ok(app.includes("syncPerfEnd('filePayload.prepare',filePayloadStarted)"));
  assert.ok(app.includes('filePayloadResult.deferred'),'offline uploads must defer file metadata sync safely');
});

test('the r61 core, stream session and IndexedDB metadata engine remain untouched',()=>{
  assert.equal(engine.includes("var COLLECTIONS=['customers','policies','types','rem','views','campaigns','claims','files'];"),true);
  assert.ok(session.includes('async function applyRemoteItem'));
  assert.ok(storage.includes('function set(value,key)'));
});

test('new uploads are locally durable and no longer enumerable before sync',async()=>{
  const {window,uploads,store}=loadPayloadStore();
  const record={id:'xabc123',name:'test.pdf'};
  await store.adoptNewRecord(record,'data','data:application/pdf;base64,JVBERi0xLjQ=');
  window.ST.data.files.push(record);
  assert.equal(Object.keys(record).includes('data'),false);
  assert.equal(record.payloadPending.data.contentType,'application/pdf');
  assert.equal(JSON.stringify(window.ST.data).includes('JVBERi0xLjQ='),false);

  const result=await store.prepareForSync();
  assert.equal(result.status,'ready');
  assert.equal(uploads.length,1);
  assert.equal(uploads[0].request.method,'PUT');
  assert.equal(uploads[0].request.headers['x-firebase-api-key'],'public-test-key');
  assert.equal(record.payloadRefs.data.contentType,'application/pdf');
  assert.equal(record.payloadRefs.data.size>0,true);
  assert.equal(record.payloadPending,undefined);
  assert.equal(Object.keys(record).includes('data'),false);
  assert.equal(record.data,'data:application/pdf;base64,JVBERi0xLjQ=');
  assert.equal(JSON.stringify(window.ST.data).includes('JVBERi0xLjQ='),false);
});

test('offline file additions stay recoverable from local IndexedDB and resume later',async()=>{
  const {window,uploads,store}=loadPayloadStore({online:false});
  const record={id:'xoffline1',name:'scan.png'};
  await store.adoptNewRecord(record,'img','data:image/png;base64,iVBORw0KGgo=');
  window.ST.data.files.push(record);
  const deferred=await store.prepareForSync();
  assert.equal(deferred.deferred,true);
  assert.equal(uploads.length,0);
  assert.equal(record.payloadPending.img.contentType,'image/png');
  const local=await store.hydrateRecord(record.id,'img');
  assert.equal(local,'data:image/png;base64,iVBORw0KGgo=');
  window.navigator.onLine=true;
  const resumed=await store.prepareForSync();
  assert.equal(resumed.status,'ready');
  assert.equal(uploads.length,1);
  assert.ok(record.payloadRefs.img);
});

test('backup reconstruction restores full attachment payload while live sync state stays compact',async()=>{
  const {window,store}=loadPayloadStore();
  const record={id:'xbackup1',name:'proof.pdf'};
  await store.adoptNewRecord(record,'data','data:application/pdf;base64,JVBERi0xLjQ=');
  window.ST.data.files.push(record);
  await store.prepareForSync();
  const backup=await store.createBackupData(window.ST.data);
  assert.equal(backup.files[0].data,'data:application/pdf;base64,JVBERi0xLjQ=');
  assert.equal(JSON.stringify(window.ST.data).includes('JVBERi0xLjQ='),false);
});

test('customer archive and claim image viewers lazily restore payloads after cloud sync',()=>{
  assert.match(html,/function openCustomerFile[\s\S]*?BBFilePayloadStore\.hydrateRecord\(id,'data'\)/);
  assert.match(html,/function xview\(id\)[\s\S]*?BBFilePayloadStore\.hydrateRecord\(id,'img'\)/);
  assert.match(html,/data-bb-file-id=/);
  assert.match(html,/data-bb-file-field="img"/);
});

test('JSON and encrypted backups include hydrated files, and the worker caches the payload module',()=>{
  assert.match(html,/createBackupData\(ST\.data\)/);
  assert.match(html,/file-payload-store\.js\?v=file-store-1/);
  assert.match(worker,/bimehban-pro-enterprise-v140-customer-360-dossier-r297/);
  assert.match(worker,/file-payload-store\.js\?v=file-store-1/);
  assert.match(html,/14\.0\.76/);
});

test('the private Edge Function requires Firebase identity and never exposes a public bucket',()=>{
  assert.match(edge,/accounts:lookup/);
  assert.match(edge,/EXPECTED_FIREBASE_UID/);
  assert.match(edge,/BUCKET = "bimehban-private-files"/);
  assert.ok(edge.includes('authorization: "Bearer " + SERVICE_KEY'));
  assert.match(edge,/Access-Control-Allow-Origin/);
  assert.match(edge,/MAX_BYTES = 8 \* 1024 \* 1024/);
  assert.doesNotMatch(edge,/console\.log\(/);
  assert.doesNotMatch(payloadStore,/SUPABASE_SERVICE_ROLE_KEY|service_role/i);
});
