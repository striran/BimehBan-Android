(function(root,factory){
  var api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.BBSyncV3Storage=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  function createMetaStore(options){
    options=options||{};
    var indexedDB=options.indexedDB||(typeof globalThis!=='undefined'?globalThis.indexedDB:null);
    var databaseName=options.databaseName||'BimehBanProSync';
    var storeName=options.storeName||'state';
    var dbPromise=null;
    function unavailable(){
      return new Error('ذخیره‌سازی امن فراداده در IndexedDB در این مرورگر در دسترس نیست؛ اطلاعات محلی تغییر نکرد.');
    }
    function open(){
      if(!indexedDB||typeof indexedDB.open!=='function')return Promise.reject(unavailable());
      if(dbPromise)return dbPromise;
      dbPromise=new Promise(function(resolve,reject){
        var request;
        try{request=indexedDB.open(databaseName,1);}catch(error){dbPromise=null;reject(error);return;}
        request.onupgradeneeded=function(event){
          var db=event.target.result;
          if(!db.objectStoreNames.contains(storeName))db.createObjectStore(storeName);
        };
        request.onsuccess=function(event){
          var db=event.target.result;
          db.onversionchange=function(){try{db.close();}catch(_){}dbPromise=null;};
          resolve(db);
        };
        request.onerror=function(){dbPromise=null;reject(request.error||new Error('بازکردن پایگاه‌دادهٔ داخلی مرورگر ناموفق بود.'));};
        request.onblocked=function(){dbPromise=null;reject(new Error('پایگاه‌دادهٔ داخلی مرورگر توسط زبانهٔ دیگری قفل شده است؛ زبانه‌های دیگر برنامه را ببندید و دوباره تلاش کنید.'));};
      });
      return dbPromise;
    }
    function get(key){
      return open().then(function(db){
        return new Promise(function(resolve,reject){
          var tx,request,result=null,settled=false;
          function fail(error){if(settled)return;settled=true;reject(error||new Error('خواندن فرادادهٔ همگام‌سازی ناموفق بود.'));}
          try{
            tx=db.transaction(storeName,'readonly');
            request=tx.objectStore(storeName).get(key||'meta');
            request.onsuccess=function(){result=request.result===undefined?null:request.result;};
            request.onerror=function(){fail(request.error);};
            tx.oncomplete=function(){if(settled)return;settled=true;resolve(result);};
            tx.onerror=function(){fail(tx.error);};
            tx.onabort=function(){fail(tx.error);};
          }catch(error){fail(error);}
        });
      });
    }
    function set(value,key){
      if(value==null||typeof value!=='object'||Array.isArray(value))
        return Promise.reject(new Error('فرادادهٔ همگام‌سازی ساختار معتبری ندارد؛ ذخیره انجام نشد.'));
      return open().then(function(db){
        return new Promise(function(resolve,reject){
          var tx,settled=false;
          function fail(error){
            if(settled)return;settled=true;
            var name=error&&error.name||'';
            if(name==='QuotaExceededError')
              reject(new Error('فضای IndexedDB مرورگر کافی نیست؛ فراداده ذخیره نشد و همگام‌سازی آغاز نشد.'));
            else reject(error||new Error('ذخیرهٔ فرادادهٔ همگام‌سازی ناموفق بود.'));
          }
          try{
            tx=db.transaction(storeName,'readwrite');
            tx.objectStore(storeName).put(value,key||'meta');
            tx.oncomplete=function(){if(settled)return;settled=true;resolve(true);};
            tx.onerror=function(){fail(tx.error);};
            tx.onabort=function(){fail(tx.error);};
          }catch(error){fail(error);}
        });
      });
    }
    function remove(key){
      return open().then(function(db){
        return new Promise(function(resolve,reject){
          var tx,settled=false;
          function fail(error){if(settled)return;settled=true;reject(error||new Error('حذف نسخهٔ قدیمی فراداده ناموفق بود.'));}
          try{
            tx=db.transaction(storeName,'readwrite');
            tx.objectStore(storeName).delete(key||'meta');
            tx.oncomplete=function(){if(settled)return;settled=true;resolve(true);};
            tx.onerror=function(){fail(tx.error);};
            tx.onabort=function(){fail(tx.error);};
          }catch(error){fail(error);}
        });
      });
    }
    return {get:get,set:set,remove:remove,close:function(){if(dbPromise)dbPromise.then(function(db){db.close();}).catch(function(){});dbPromise=null;}};
  }
  return {createMetaStore:createMetaStore};
});
