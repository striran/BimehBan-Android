(function(root,factory){
  var api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.BBSyncV3KeyedEvents=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  function clone(v){return v==null?v:JSON.parse(JSON.stringify(v));}
  function cloneMap(map){var out=Object.create(null);Object.keys(map||{}).forEach(function(k){out[k]=clone(map[k]);});return out;}
  function apply(current,event,core){
    if(!core||typeof core.validEnvelope!=='function'||typeof core.mergeMaps!=='function')throw new Error('Sync core is required.');
    if(!event||!['put','patch'].includes(event.event)||!event.data||typeof event.data.path!=='string'||!Object.prototype.hasOwnProperty.call(event.data,'data'))throw new Error('Invalid Firebase keyed event.');
    var path=event.data.path,data=event.data.data,records=cloneMap(current||{}),conflicts=[],toRemote=Object.create(null),toLocal=Object.create(null);
    function one(key,envelope){
      if(!core.validEnvelope(envelope))throw new Error('Invalid keyed envelope at '+key+'.');
      var local=Object.create(null),incoming=Object.create(null);
      if(Object.prototype.hasOwnProperty.call(records,key))local[key]=records[key];
      incoming[key]=envelope;
      var merged=core.mergeMaps(local,incoming);
      if(Object.prototype.hasOwnProperty.call(merged.records,key))records[key]=merged.records[key];else delete records[key];
      conflicts.push.apply(conflicts,merged.conflicts);
      if(merged.toRemote[key])toRemote[key]=merged.toRemote[key];
      if(merged.toLocal[key])toLocal[key]=merged.toLocal[key];
    }
    if(path==='/'||path===''){
      if(data===null){
        if(event.event==='put')Object.keys(records).forEach(function(k){toRemote[k]=records[k];});
        return {records:records,conflicts:conflicts,toRemote:toRemote,toLocal:toLocal};
      }
      if(!data||typeof data!=='object'||Array.isArray(data))throw new Error('Keyed snapshot must be an object.');
      var remoteIds=Object.create(null);
      Object.keys(data).forEach(function(key){remoteIds[key]=1;one(key,data[key]);});
      if(event.event==='put')Object.keys(current||{}).forEach(function(key){if(!remoteIds[key])toRemote[key]=clone(current[key]);});
      return {records:records,conflicts:conflicts,toRemote:toRemote,toLocal:toLocal};
    }
    var parts=path.split('/').filter(Boolean);
    if(parts.length!==1)throw new Error('Nested keyed patches are not supported.');
    var key;try{key=decodeURIComponent(parts[0]);}catch(_){throw new Error('Invalid encoded key.');}
    if(data===null)throw new Error('Null keyed events are not accepted; use tombstones.');
    one(key,data);
    return {records:records,conflicts:conflicts,toRemote:toRemote,toLocal:toLocal};
  }
  return {apply:apply};
});
