(function(root,factory){
  var api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.BBSyncV3Bootstrap=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  function canonical(value){
    if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
    if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(function(k){return JSON.stringify(k)+':'+canonical(value[k]);}).join(',')+'}';
    return JSON.stringify(value);
  }
  // Presentation-only preferences are local to each device and must not block data readiness.
  // Business/document settings (templates, agency details, finance, signatures, goals, etc.) remain fingerprinted.
  var DEVICE_PRESENTATION_SETTINGS=['theme','accent','font','fsize','tint','currency','viewMode','dash','settingsCollapsed','reminderGrouped','reminderOpen','installmentsOpenByDefault','appMark','last'];
  function sharedSettings(settings){
    var out={};Object.keys(settings||{}).forEach(function(key){if(DEVICE_PRESENTATION_SETTINGS.indexOf(key)<0)out[key]=settings[key];});return out;
  }
  // Realtime Database omits empty arrays at every depth. Normalize known app
  // row arrays on a private copy so local state and the raw legacy cloud payload
  // produce the same fingerprint and the seeded v3 records keep the full schema.
  var NESTED_ARRAY_FIELDS={
    customers:['fields','interactions','notesLog'],
    policies:['fields','installments'],
    types:['docs']
  };
  function normalizeState(state,collections){
    if(!state||!state.data||typeof state.data!=='object'||Array.isArray(state.data)||
       !state.settings||typeof state.settings!=='object'||Array.isArray(state.settings))
      throw new Error('ساختار اطلاعات مرجع برای بررسی مهاجرت کامل نیست.');
    var normalized=Object.assign({},state),data=Object.assign({},state.data);
    collections.forEach(function(name){
      if(data[name]==null)data[name]=[];
      if(!Array.isArray(data[name]))throw new Error('فهرست «'+name+'» در نسخه مرجع معتبر نیست.');
      var nested=NESTED_ARRAY_FIELDS[name]||[];
      data[name]=data[name].map(function(row,index){
        if(!row||typeof row!=='object'||Array.isArray(row))
          throw new Error('رکورد شماره '+(index+1)+' در «'+name+'» معتبر نیست.');
        var copy=Object.assign({},row);
        nested.forEach(function(field){
          if(copy[field]==null)copy[field]=[];
          if(!Array.isArray(copy[field]))
            throw new Error('فیلد «'+field+'» در رکورد «'+name+'» معتبر نیست؛ مهاجرت متوقف شد.');
        });
        return copy;
      });
    });
    if(data.order==null)data.order=[];
    if(!Array.isArray(data.order))throw new Error('ترتیب مشتریان در نسخه مرجع معتبر نیست.');
    ['logos','tint','tomb'].forEach(function(name){
      if(data[name]==null)data[name]={};
      if(!data[name]||typeof data[name]!=='object'||Array.isArray(data[name]))
        throw new Error('نقشه «'+name+'» در نسخه مرجع معتبر نیست.');
    });
    normalized.data=data;
    return normalized;
  }
  function view(state,collections){
    var normalized=normalizeState(state,collections),data=normalized.data,out={data:{},settings:sharedSettings(normalized.settings)};
    collections.forEach(function(name){out.data[name]=data[name];});
    out.data.order=data.order;
    out.data.logos=data.logos;out.data.tint=data.tint;out.data.tomb=data.tomb;
    return out;
  }
  function createBootstrap(options){
    options=options||{};
    var core=options.core,migration=options.migration,engine=options.engine,rollout=options.rollout,shared=options.sharedTransport,storage=options.storage;
    if(!core||!migration||!engine||!rollout||!shared||!storage||typeof options.getLocalState!=='function'||typeof options.setMeta!=='function'||typeof options.createSession!=='function')
      throw new Error('Bootstrap dependencies are incomplete.');
    var deviceId=null,session=null,clock=null;
    function id(){if(!deviceId)deviceId=core.getDeviceId(storage,options.cryptoObject||(typeof crypto!=='undefined'?crypto:null));return deviceId;}
    async function hashState(state){
      var cryptoObject=options.cryptoObject||(typeof crypto!=='undefined'?crypto:null);
      if(!cryptoObject||!cryptoObject.subtle||typeof cryptoObject.subtle.digest!=='function')throw new Error('Secure SHA-256 is unavailable; rollout readiness was not registered.');
      var bytes=new TextEncoder().encode(canonical(view(state,engine.COLLECTIONS)));
      var digest=await cryptoObject.subtle.digest('SHA-256',bytes),arr=new Uint8Array(digest),hex='';
      for(var i=0;i<arr.length;i++)hex+=arr[i].toString(16).padStart(2,'0');
      return hex;
    }
    function localHash(){return hashState(options.getLocalState());}
    async function diagnose(){
      var state=options.getLocalState()||{},data=state.data||{},settings=sharedSettings(state.settings||{}),sections={},settingHashes={};
      async function digest(value){
        var bytes=new TextEncoder().encode(canonical(value));
        var result=await (options.cryptoObject||(typeof crypto!=='undefined'?crypto:null)).subtle.digest('SHA-256',bytes);
        var arr=new Uint8Array(result),hex='';for(var i=0;i<arr.length;i++)hex+=arr[i].toString(16).padStart(2,'0');
        return hex.slice(0,12);
      }
      var recordDetails={},orderItems=[];
      for(var i=0;i<engine.COLLECTIONS.length;i++){
        var name=engine.COLLECTIONS[i],rows=Array.isArray(data[name])?data[name]:[];
        sections[name]={count:rows.length,hash:await digest(rows)};
        recordDetails[name]=[];
        for(var ri=0;ri<rows.length;ri++){
          var row=rows[ri]||{};
          var contentOnly=Object.assign({},row);delete contentOnly._u;
          recordDetails[name].push({idHash:await digest(String(row.id||'')),updatedAt:Number(row._u)||0,contentHash:await digest(contentOnly)});
        }
        recordDetails[name].sort(function(a,b){return a.idHash.localeCompare(b.idHash);});
      }
      for(var j=0;j<4;j++){
        var key=['order','logos','tint','tomb'][j],value=data[key]||(key==='order'?[]:{});
        sections[key]={count:Array.isArray(value)?value.length:Object.keys(value).length,hash:await digest(value)};
      }
      var keys=Object.keys(settings).sort();
      for(var k=0;k<keys.length;k++)settingHashes[keys[k]]=await digest(settings[keys[k]]);
      var deletedRecords=[],tombstoneRefs=[],metaSnapshot=typeof options.getMeta==='function'?(options.getMeta()||{}):{};
      var customerVersions=[],customerBucket=metaSnapshot.records&&metaSnapshot.records.customers||{};
      var customerIds=Object.keys(customerBucket);
      for(var ci=0;ci<customerIds.length;ci++){
        var customerId=customerIds[ci],customerEnvelope=customerBucket[customerId],customerVersion=customerEnvelope&&customerEnvelope.version||{},customerBase=customerEnvelope&&customerEnvelope.baseVersion||{};
        if(!customerEnvelope||!customerVersion)continue;
        customerVersions.push({
          idHash:await digest(String(customerId)),
          clock:Number(customerVersion.clock)||0,
          device:String(customerVersion.device||'').slice(-6),
          deleted:customerEnvelope.deleted===true,
          baseClock:Number(customerBase.clock)||0,
          baseDevice:String(customerBase.device||'').slice(-6)
        });
      }
      customerVersions.sort(function(a,b){return a.idHash.localeCompare(b.idHash);});
      engine.COLLECTIONS.forEach(function(collection){
        var bucket=metaSnapshot.records&&metaSnapshot.records[collection]||{};
        Object.keys(bucket).forEach(function(recordId){
          var envelope=bucket[recordId];
          if(envelope&&envelope.deleted===true){
            tombstoneRefs.push({
              collection:collection,recordId:recordId,
              clock:Number(envelope.version&&envelope.version.clock)||0,
              device:String(envelope.version&&envelope.version.device||'').slice(-6)
            });
          }
        });
      });
      for(var ti=0;ti<tombstoneRefs.length;ti++){
        var entry=tombstoneRefs[ti];
        deletedRecords.push({
          collection:entry.collection,idHash:await digest(String(entry.recordId)),
          clock:entry.clock,device:entry.device
        });
      }
      deletedRecords.sort(function(a,b){return a.collection.localeCompare(b.collection)||a.idHash.localeCompare(b.idHash);});
      var readiness=null,readinessError=null;
      try{readiness=await rollout.status();}catch(error){readinessError=String(error&&error.message||error||'Firebase connection unavailable');}
      var registered=(readiness&&readiness.readyIds||[]).map(function(deviceId){return {device:String(deviceId).slice(-6),appVersion:String((readiness.devices&&readiness.devices[deviceId]&&readiness.devices[deviceId].appVersion)||''),hash:String((readiness.devices&&readiness.devices[deviceId]&&readiness.devices[deviceId].stateHash)||'').slice(0,12),paused:!!(readiness.devices&&readiness.devices[deviceId]&&readiness.devices[deviceId].paused)};});
      return {appVersion:'sync-v3-2026.12.23-r59',device:id().slice(-6),sections:sections,records:recordDetails,deletedRecords:deletedRecords,customerVersions:customerVersions,settings:settingHashes,readiness:readiness?{expected:readiness.expected,readyCount:readiness.readyCount,stateHashCount:readiness.stateHashCount,devices:registered}:null,readinessError:readinessError};
    }
    async function registerReady(appVersion){
      var hash=await localHash();await rollout.registerReady(id(),appVersion,hash);
      var s=await rollout.status();if(options.onStatus)options.onStatus('ready',s);return s;
    }
    async function pauseDevice(){
      var s=await rollout.status();
      if(s.readyCount!==s.expected||s.stateHashCount!==1)return {status:'waiting-for-devices',readiness:s};
      await rollout.setPaused(id(),true,await localHash());
      storage.setItem('bb_sync_v3_paused','true');if(typeof options.onPaused==='function')options.onPaused();
      s=await rollout.status();if(options.onStatus)options.onStatus('paused',s);
      return {status:s.canMigrate?'all-paused':'waiting-for-pause',readiness:s};
    }
    async function resumeDevice(){
      await rollout.setPaused(id(),false,await localHash());
      var s=await rollout.status();if(options.onStatus)options.onStatus('resumed',s);return s;
    }
    async function startSession(meta,status){
      // Give the app a safe opportunity to reconcile content-equivalent conflicts
      // already stored by an older client before the stream/outbox starts.
      if(typeof options.prepareMeta==='function'){
        var prepared=await options.prepareMeta(meta,id());
        if(prepared)meta=prepared;
      }
      // Commit the potentially large metadata snapshot before setting the active flag.
      // The app adapter stores it in IndexedDB, not the small localStorage quota.
      await options.setMeta(meta);
      var clocks=engine.maxClocks(meta),savedClock=Number(storage.getItem('bb_sync_v3_clock'))||0;
      var observedClock=Object.keys(clocks).reduce(function(max,device){return Math.max(max,Number(clocks[device])||0);},0);
      clock=core.createClock(id(),Math.max(savedClock,observedClock));
      storage.setItem('bb_sync_v3_active','true');
      session=options.createSession({meta:meta,clock:clock,deviceId:id()});
      session.start();
      if(options.onStatus)options.onStatus('active',status);
      return {status:'active',migration:status,meta:meta,clock:clock,session:session};
    }
    async function activate(){
      if(storage.getItem('bb_sync_v3_active')==='true'){
        if(session)return {status:'active',migration:'already-active',session:session};
        var saved=typeof options.getMeta==='function'?options.getMeta():null;
        if(!saved){try{saved=JSON.parse(storage.getItem('bb_sync_v3_meta')||'null');}catch(_){saved=null;}}
        if(!saved||!saved.records||!saved.settings||!saved.maps||!saved.order)throw new Error('Saved incremental-sync metadata is incomplete; activation stopped safely.');
        return startSession(saved,'already-active');
      }
      var currentHash=await localHash(),current=await shared.request('v3','GET'),seeded;
      if(current&&current.data!==null&&current.data!==undefined){
        if(!migration.isCompleteV3(current.data))throw new Error('The v3 path is non-empty but has no valid migration marker; refusing to overwrite it.');
        if(current.data.meta.rolloutStateHash!==currentHash){
          if(options.onStatus)options.onStatus('data-mismatch');
          return {status:'data-mismatch',reason:'local-state-fingerprint'};
        }
        seeded={status:'already-seeded',snapshot:current.data};
      }else{
        var ready=await rollout.status();
        if(!ready.canMigrate)return {status:'waiting-for-devices',readiness:ready};
        if(!ready.commonStateHash||currentHash!==ready.commonStateHash){
          if(options.onStatus)options.onStatus('data-mismatch');
          return {status:'data-mismatch',reason:'local-state-fingerprint'};
        }
        var firstRead=true;
        seeded=await migration.ensureSeeded(async function(){
          var got=await shared.request('state','GET');
          if(!got||!got.data||!got.data.payload)throw new Error('Legacy Firebase state is missing or invalid; migration stopped without changing local data.');
          return normalizeState(got.data.payload,engine.COLLECTIONS);
        },async function(){
          if(firstRead){firstRead=false;return current;}
          return shared.request('v3','GET');
        },function(snapshot,etag){return shared.request('v3','PUT',snapshot,etag);},
        ready.commonStateHash,async function(payload){return await hashState(payload)===currentHash;},ready.readyIds);
        if(seeded.status==='legacy-mismatch'){
          if(options.onStatus)options.onStatus('data-mismatch');
          return {status:'data-mismatch',reason:'legacy-cloud-differs'};
        }
      }
      if(!seeded.snapshot||!seeded.snapshot.meta||seeded.snapshot.meta.rolloutStateHash!==currentHash){
        if(options.onStatus)options.onStatus('data-mismatch');
        return {status:'data-mismatch',reason:'migration-fingerprint'};
      }
      var normalizedSnapshot=migration.normalizeV3Snapshot(seeded.snapshot);
      var meta=engine.seedMeta(normalizedSnapshot),expected=engine.materializeData(meta,core);
      await options.applyRemoteState({data:expected.data,settings:expected.settings},meta);
      return startSession(meta,seeded.status);
    }
    function stop(){if(session){session.stop();session=null;}}
    return {getDeviceId:id,registerReady:registerReady,diagnose:diagnose,pauseDevice:pauseDevice,resumeDevice:resumeDevice,activate:activate,stop:stop,status:rollout.status};
  }
  return {createBootstrap:createBootstrap,canonical:canonical,view:view};
});
