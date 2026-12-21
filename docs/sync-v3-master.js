(function(root,factory){
  var api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.BBSyncV3Master=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  var MAX_BYTES=12*1024*1024;
  function clone(value){return value==null?value:JSON.parse(JSON.stringify(value));}
  function own(object,key){return Object.prototype.hasOwnProperty.call(object,key);}
  function isObject(value){return !!value&&typeof value==='object'&&!Array.isArray(value);}
  function byteLength(value){
    var serialized=JSON.stringify(value);
    if(typeof TextEncoder==='function')return new TextEncoder().encode(serialized).length;
    return unescape(encodeURIComponent(serialized)).length;
  }
  function requireMigration(migration){
    if(!migration||typeof migration.toV3!=='function'||typeof migration.assertMigrationSize!=='function')
      throw new Error('Migration validator is required before a master snapshot can be prepared.');
  }
  function validate(payload,migration){
    requireMigration(migration);
    if(!payload||payload.schema!==2||!isObject(payload.data)||!isObject(payload.settings))
      throw new Error('Master data or settings are missing or use an unsupported schema.');
    var data=payload.data;
    migration.COLLECTIONS.forEach(function(name){
      if(!Array.isArray(data[name]))throw new Error('Master collection is missing or invalid: '+name+'.');
    });
    if(!Array.isArray(data.order))throw new Error('Master customer order is missing or invalid.');
    if(!isObject(data.logos)||!isObject(data.tint)||!isObject(data.tomb))
      throw new Error('Master maps or deletion markers are missing or invalid.');
    if(payload.settingsMeta!=null&&!isObject(payload.settingsMeta))
      throw new Error('Master settings metadata is missing or invalid.');
    if(payload.mapMeta!=null&&!isObject(payload.mapMeta))
      throw new Error('Master map metadata is missing or invalid.');
    var v3=migration.toV3(payload);
    var v3Bytes=migration.assertMigrationSize(v3);
    var bytes=byteLength({v:2,updatedAt:Number(payload.updatedAt)||0,payload:payload});
    if(bytes>MAX_BYTES)throw new Error('Master snapshot exceeds the 12 MB safety limit; no Firebase write was attempted.');
    return {bytes:bytes,v3Bytes:v3Bytes,counts:counts(data),valid:true};
  }
  function counts(data){
    var out={};
    ['customers','policies','types','rem','views','campaigns','claims','files'].forEach(function(name){
      out[name]=Array.isArray(data[name])?data[name].length:0;
    });
    out.tombstones=isObject(data.tomb)?Object.keys(data.tomb).length:0;
    out.logos=isObject(data.logos)?Object.keys(data.logos).length:0;
    out.tint=isObject(data.tint)?Object.keys(data.tint).length:0;
    return out;
  }
  function prepare(source,now,migration){
    requireMigration(migration);
    if(!source||!isObject(source.data)||!isObject(source.settings))throw new Error('Master source must contain data and settings objects.');
    var data=clone(source.data),settings=clone(source.settings);
    if(source.settingsMeta!=null&&!isObject(source.settingsMeta))throw new Error('Master settings metadata must be an object.');
    if(source.mapMeta!=null&&!isObject(source.mapMeta))throw new Error('Master map metadata must be an object.');
    var settingsMeta=isObject(source.settingsMeta)?clone(source.settingsMeta):{};
    var mapMeta=isObject(source.mapMeta)?clone(source.mapMeta):{};
    if(!isObject(data.tomb))throw new Error('Master deletion markers must be an object.');
    var maxTimestamp=0,live=Object.create(null),customerIds=Object.create(null);
    migration.COLLECTIONS.forEach(function(name){
      if(!Array.isArray(data[name]))throw new Error('Master collection '+name+' is missing or must be an array.');
      var seen=Object.create(null);
      data[name].forEach(function(row){
        if(!isObject(row)||typeof row.id!=='string'||!row.id)throw new Error('A stable record id is missing in '+name+'.');
        if(own(seen,row.id))throw new Error('Duplicate record id in '+name+': '+row.id);
        seen[row.id]=true;live[name+':'+row.id]=true;
        maxTimestamp=Math.max(maxTimestamp,Math.floor(Number(row._u)||0));
        if(name==='customers')customerIds[row.id]=true;
      });
    });
    Object.keys(data.tomb).forEach(function(key){
      var split=key.indexOf(':');
      if(split<1||migration.COLLECTIONS.indexOf(key.slice(0,split))<0||!key.slice(split+1))
        throw new Error('Invalid deletion marker: '+key);
      maxTimestamp=Math.max(maxTimestamp,Math.floor(Number(data.tomb[key])||0));
      if(live[key])delete data.tomb[key];
    });
    Object.keys(settingsMeta).forEach(function(key){maxTimestamp=Math.max(maxTimestamp,Math.floor(Number(settingsMeta[key])||0));});
    Object.keys(mapMeta).forEach(function(name){
      if(mapMeta[name]==null)mapMeta[name]={};else if(!isObject(mapMeta[name]))throw new Error('Master map metadata '+name+' must be an object.');
      Object.keys(mapMeta[name]).forEach(function(key){maxTimestamp=Math.max(maxTimestamp,Math.floor(Number(mapMeta[name][key])||0));});
    });
    ['logos','tint'].forEach(function(name){if(!isObject(data[name]))throw new Error('Master map '+name+' is missing or must be an object.');});
    var requested=Math.floor(Number(now)||Date.now()),stamp=Math.max(requested,maxTimestamp+1,1);
    if(!Number.isSafeInteger(stamp))throw new Error('A safe monotonic master timestamp could not be created.');
    migration.COLLECTIONS.forEach(function(name){data[name].forEach(function(row){row._u=stamp;});});
    Object.keys(data.tomb).forEach(function(key){data.tomb[key]=stamp;});
    if(!Array.isArray(data.order))throw new Error('Master customer order is missing or must be an array.');
    var ordered=[],orderedSet=Object.create(null);
    data.order.forEach(function(id){
      if(typeof id==='string'&&customerIds[id]&&!orderedSet[id]){orderedSet[id]=true;ordered.push(id);}
    });
    data.customers.forEach(function(row){if(!orderedSet[row.id]){orderedSet[row.id]=true;ordered.push(row.id);}});
    data.order=ordered;
    Object.keys(settingsMeta).forEach(function(key){Object.defineProperty(settingsMeta,key,{value:stamp,enumerable:true,writable:true,configurable:true});});
    Object.keys(settings).forEach(function(key){Object.defineProperty(settingsMeta,key,{value:stamp,enumerable:true,writable:true,configurable:true});});
    ['logos','tint'].forEach(function(name){
      Object.keys(data[name]).forEach(function(key){Object.defineProperty(mapMeta[name],key,{value:stamp,enumerable:true,writable:true,configurable:true});});
      Object.keys(mapMeta[name]).forEach(function(key){Object.defineProperty(mapMeta[name],key,{value:stamp,enumerable:true,writable:true,configurable:true});});
    });
    var payload={schema:2,updatedAt:stamp,data:data,settings:settings,settingsMeta:settingsMeta,mapMeta:mapMeta};
    var v3=migration.toV3(payload);
    var v3Bytes=migration.assertMigrationSize(v3);
    var document={v:2,updatedAt:stamp,payload:clone(payload)};
    var bytes=byteLength(document);
    if(bytes>MAX_BYTES)throw new Error('Master snapshot is '+bytes+' bytes; the 12 MB safety limit was not met. No cloud write was attempted.');
    return {payload:payload,document:document,updatedAt:stamp,bytes:bytes,v3Bytes:v3Bytes,counts:counts(data)};
  }
  async function replaceCloud(options){
    options=options||{};
    if(typeof options.read!=='function'||typeof options.write!=='function')
      throw new Error('Master replacement requires ETag read and conditional write adapters.');
    requireMigration(options.migration);
    var prepared=options.prepared||prepare(options.source,options.now,options.migration);
    if(!prepared||!prepared.document||!prepared.document.payload||JSON.stringify(prepared.document.payload)!==JSON.stringify(prepared.payload))
      throw new Error('Prepared master document does not match the validated payload.');
    validate(prepared.payload,options.migration);
    if(byteLength(prepared.document)>MAX_BYTES)throw new Error('Prepared master document exceeds the 12 MB safety limit.');
    var current=await options.read();
    if(!current||!current.etag)throw new Error('Firebase ETag is required; no master replacement was attempted.');
    if(typeof options.backup==='function')await options.backup(current.data,prepared);
    var result=await options.write(prepared.document,current.etag);
    if(result&&result.conflict)throw new Error('Firebase changed during master replacement; the conditional write was rejected.');
    if(!result||result.ok===false)throw new Error('Firebase did not confirm the master replacement.');
    return {prepared:prepared,previous:current.data,result:result};
  }
  return {MAX_BYTES:MAX_BYTES,byteLength:byteLength,counts:counts,validate:validate,prepare:prepare,replaceCloud:replaceCloud};
});
