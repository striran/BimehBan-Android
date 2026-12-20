(function(root,factory){
  var api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.BBSyncV3Events=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  function clone(v){return v==null?v:JSON.parse(JSON.stringify(v));}
  function applyCollectionEvent(current,event,core){
    if(!core||typeof core.validEnvelope!=='function'||typeof core.applyEvent!=='function')throw new Error('Sync core is required.');
    if(!event||!['put','patch'].includes(event.event)||!event.data||typeof event.data!=='object'||
       typeof event.data.path!=='string'||!Object.prototype.hasOwnProperty.call(event.data,'data'))throw new Error('Invalid Firebase collection event.');
    var path=event.data.path, data=event.data.data;
    if(path==='/'||path===''){
      if(data===null)return clone(current||{});\n      if(typeof data!=='object'||Array.isArray(data))throw new Error('A collection snapshot must be an object.');
      var out=clone(current||{});
      Object.keys(data).forEach(function(id){
        if(!data[id]||!core.validEnvelope(data[id]))throw new Error('Invalid record envelope at '+id+'.');
        out=core.applyEvent(out,id,data[id]);
      });
      return out;
    }
    var parts=path.split('/').filter(Boolean);
    if(parts.length!==1)throw new Error('Nested record patches are not supported; records must be replaced atomically.');
    var id;
    try{id=decodeURIComponent(parts[0]);}catch(_){throw new Error('Invalid encoded record id.');}
    if(data===null)throw new Error('Null record events are not accepted; deletions must use tombstones.');
    if(!core.validEnvelope(data))throw new Error('Invalid record envelope at '+id+'.');
    return core.applyEvent(current||{},id,data);
  }
  return {applyCollectionEvent:applyCollectionEvent};
});
