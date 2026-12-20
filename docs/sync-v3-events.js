(function(root,factory){
  var api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.BBSyncV3Events=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  function clone(v){return v==null?v:JSON.parse(JSON.stringify(v));}
  function cloneMap(map){var out=Object.create(null);Object.keys(map||{}).forEach(function(k){out[k]=clone(map[k]);});return out;}
  function mergeOne(out,id,envelope,core,conflicts,toRemote,toLocal){
    var local=Object.create(null),incoming=Object.create(null);
    if(Object.prototype.hasOwnProperty.call(out,id))local[id]=out[id];
    incoming[id]=envelope;
    var merged=core.mergeMaps(local,incoming);
    if(Object.prototype.hasOwnProperty.call(merged.records,id))out[id]=merged.records[id];
    else delete out[id];
    conflicts.push.apply(conflicts,merged.conflicts);
    if(Object.prototype.hasOwnProperty.call(merged.toRemote,id))toRemote[id]=merged.toRemote[id];
    if(Object.prototype.hasOwnProperty.call(merged.toLocal,id))toLocal[id]=merged.toLocal[id];
  }
  function applyCollectionEvent(current,event,core){
    if(!core||typeof core.validEnvelope!=='function'||typeof core.mergeMaps!=='function')throw new Error('Sync core is required.');
    if(!event||!['put','patch'].includes(event.event)||!event.data||typeof event.data!=='object'||
       typeof event.data.path!=='string'||!Object.prototype.hasOwnProperty.call(event.data,'data'))throw new Error('Invalid Firebase collection event.');
    var path=event.data.path, data=event.data.data, conflicts=[], toRemote=Object.create(null), toLocal=Object.create(null);
    if(path==='/'||path===''){
      if(data===null){
        var emptyLocal=current||{};
        if(event.event==='put')Object.keys(emptyLocal).forEach(function(id){toRemote[id]=clone(emptyLocal[id]);});
        return {records:cloneMap(emptyLocal),conflicts:[],toRemote:toRemote,toLocal:toLocal};
      }
      if(typeof data!=='object'||Array.isArray(data))throw new Error('A collection snapshot must be an object.');
      var out=cloneMap(current||{});
      var remoteIds=Object.create(null);
      Object.keys(data).forEach(function(id){
        remoteIds[id]=1;
        if(!data[id]||!core.validEnvelope(data[id]))throw new Error('Invalid record envelope at '+id+'.');
        mergeOne(out,id,data[id],core,conflicts,toRemote,toLocal);
      });
      if(event.event==='put')Object.keys(current||{}).forEach(function(id){if(!remoteIds[id])toRemote[id]=clone(current[id]);});
      return {records:out,conflicts:conflicts,toRemote:toRemote,toLocal:toLocal};
    }
    var parts=path.split('/').filter(Boolean);
    if(parts.length!==1)throw new Error('Nested record patches are not supported; records must be replaced atomically.');
    var id;
    try{id=decodeURIComponent(parts[0]);}catch(_){throw new Error('Invalid encoded record id.');}
    if(data===null)throw new Error('Null record events are not accepted; deletions must use tombstones.');
    if(!core.validEnvelope(data))throw new Error('Invalid record envelope at '+id+'.');
    var out=clone(current||{}); mergeOne(out,id,data,core,conflicts,toRemote,toLocal);
    return {records:out,conflicts:conflicts,toRemote:toRemote,toLocal:toLocal};
  }
  return {applyCollectionEvent:applyCollectionEvent};
});
