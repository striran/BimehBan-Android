'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const storageLib=require('../docs/sync-v3-storage.js');

function fakeIndexedDB(){
  const databases=new Map();
  return {
    open(name,version){
      const request={};
      queueMicrotask(()=>{
        let db=databases.get(name);
        if(!db){
          const stores=new Map();
          db={version:0,stores,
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
                      try{req.result=store.has(key)?structuredClone(store.get(key)):undefined; if(req.onsuccess)req.onsuccess({target:req});}
                      catch(error){req.error=error;if(req.onerror)req.onerror({target:req});}
                      queueMicrotask(()=>{if(tx.oncomplete)tx.oncomplete({target:tx});});
                    });
                    return req;
                  },
                  put(value,key){
                    const req={result:key,error:null,onsuccess:null,onerror:null};
                    queueMicrotask(()=>{
                      try{store.set(key,structuredClone(value));if(req.onsuccess)req.onsuccess({target:req});}
                      catch(error){tx.error=error;if(req.onerror)req.onerror({target:req});if(tx.onabort)tx.onabort({target:tx});return;}
                      queueMicrotask(()=>{if(tx.oncomplete)tx.oncomplete({target:tx});});
                    });
                    return req;
                  },
                  delete(key){
                    const req={};
                    queueMicrotask(()=>{
                      store.delete(key);
                      queueMicrotask(()=>{if(tx.oncomplete)tx.oncomplete({target:tx});});
                    });
                    return req;
                  }
                };
              };
              return tx;
            },
            close(){}
          };
          databases.set(name,db);
        }
        request.result=db;
        if(db.version<version){
          db.version=version;
          if(request.onupgradeneeded)request.onupgradeneeded({target:request});
        }
        if(request.onsuccess)request.onsuccess({target:request});
      });
      return request;
    }
  };
}

test('IndexedDB metadata store durably round-trips large structured metadata without localStorage',async()=>{
  const store=storageLib.createMetaStore({indexedDB:fakeIndexedDB(),databaseName:'test-sync-meta'});
  const original={records:{customers:{c1:{value:{name:'مشتری',photo:'x'.repeat(200000)}}}},settings:{agency:{value:'Agency'}},maps:{},order:{},conflicts:[]};
  await store.set(original,'meta');
  original.records.customers.c1.value.name='changed-after-write';
  const loaded=await store.get('meta');
  assert.equal(loaded.records.customers.c1.value.name,'مشتری');
  assert.equal(loaded.records.customers.c1.value.photo.length,200000);
  loaded.records.customers.c1.value.name='mutated-read';
  const reloaded=await store.get('meta');
  assert.equal(reloaded.records.customers.c1.value.name,'مشتری');
  await store.remove('meta');
  assert.equal(await store.get('meta'),null);
  store.close();
});

test('IndexedDB metadata store fails closed when browser IndexedDB is unavailable',async()=>{
  const store=storageLib.createMetaStore({indexedDB:null});
  await assert.rejects(()=>store.set({records:{},settings:{},maps:{},order:{}},'meta'),/IndexedDB/);
});
