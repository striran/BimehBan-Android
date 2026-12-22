(function(root,factory){
  var api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.BBSyncV3Outbox=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  function clone(v){return v==null?v:JSON.parse(JSON.stringify(v));}
  function validVersion(v){return !!v&&Number.isSafeInteger(Number(v.clock))&&Number(v.clock)>=1&&typeof v.device==='string'&&!!v.device;}
  function cmp(a,b){if(Number(a.clock)!==Number(b.clock))return Number(a.clock)<Number(b.clock)?-1:1;return String(a.device)===String(b.device)?0:(String(a.device)<String(b.device)?-1:1);}
  function createOutbox(storage,key){
    if(!storage||typeof storage.getItem!=='function'||typeof storage.setItem!=='function')throw new Error('Persistent storage adapter required.');
    key=key||'bb_sync_v3_outbox';
    var items=[],busy=false;
    try{var raw=storage.getItem(key);if(raw){var parsed=JSON.parse(raw);if(!Array.isArray(parsed))throw new Error('Outbox data is invalid.');parsed.forEach(function(item){if(!item||typeof item.path!=='string'||!item.path||!validVersion(item.version))throw new Error('Outbox item is invalid.');});items=parsed;sortItems();}}catch(e){throw new Error('Cannot safely read sync outbox: '+e.message);}
    function sortItems(){items.sort(function(a,b){var v=cmp(a.version,b.version);return v|| (a.path<b.path?-1:a.path>b.path?1:0);});}
    function persist(){sortItems();storage.setItem(key,JSON.stringify(items));}
    function enqueue(path,version){
      if(typeof path!=='string'||!path||!validVersion(version))throw new Error('Outbox path and version are required.');
      var at=items.findIndex(function(x){return x.path===path;});
      if(at<0)items.push({path:path,version:clone(version),queuedAt:Date.now()});
      else if(cmp(version,items[at].version)>0)items[at].version=clone(version);
      sortItems();
      persist();return list();
    }
    function list(){return clone(items);}
    function reconcile(operations){
      if(!Array.isArray(operations))throw new Error('Pending operations must be an array.');
      var byPath=Object.create(null);
      operations.forEach(function(operation){
        if(!operation||typeof operation.path!=='string'||!operation.path||!validVersion(operation.version))
          throw new Error('Pending operation path and version are required.');
        var previous=byPath[operation.path];
        if(!previous||cmp(operation.version,previous.version)>0){
          byPath[operation.path]={path:operation.path,version:clone(operation.version),queuedAt:Date.now()};
        }
      });
      var next=Object.keys(byPath).map(function(path){
        var candidate=byPath[path],existing=items.find(function(item){return item.path===path&&cmp(item.version,candidate.version)===0;});
        if(existing)candidate.queuedAt=existing.queuedAt;
        return candidate;
      });
      var previousItems=items;items=next;
      try{persist();}catch(error){items=previousItems;throw error;}
      return list();
    }
    function remove(path,version){
      var before=items.length;
      items=items.filter(function(x){return !(x.path===path&&(!version||cmp(x.version,version)===0));});
      if(items.length!==before)persist();
      return items.length!==before;
    }
    async function drain(resolve,send,onAck,onConflict){
      if(busy)return {status:'busy'};
      if(typeof resolve!=='function'||typeof send!=='function')throw new Error('Outbox resolve and send callbacks are required.');
      busy=true;
      sortItems();
      try{
        while(items.length){
          var op=clone(items[0]), envelope=await resolve(op);
          if(!envelope||!envelope.version||!validVersion(envelope.version))return {status:'missing-local',operation:op};
          if(cmp(envelope.version,op.version)>0){enqueue(op.path,envelope.version);continue;}
          if(cmp(envelope.version,op.version)<0)return {status:'stale-local',operation:op};
          var result=await send(op.path,envelope);
          if(result&&result.conflict){if(onConflict)await onConflict(op,envelope,result);return {status:'conflict',operation:op,reason:result.reason};}
          if(!result||result.ok===false)return {status:'failed',operation:op};
          if(onAck)await onAck(op,envelope,result);
          remove(op.path,op.version);
        }
        return {status:'drained'};
      }finally{busy=false;}
    }
    return {enqueue:enqueue,list:list,remove:remove,reconcile:reconcile,drain:drain};
  }
  return {createOutbox:createOutbox};
});
