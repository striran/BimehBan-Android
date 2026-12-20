(function(root,factory){
  var api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.BBSyncV3Session=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  function join(a,b){return [String(a||'').replace(/^\/+|\/+$/g,''),String(b||'').replace(/^\/+|\/+$/g,'')].filter(Boolean).join('/');}
  function createSession(options){
    options=options||{};
    var transport=options.transport,core=options.core,engine=options.engine,events=options.events,keyed=options.keyedEvents;
    var outbox=options.outbox,sender=options.sender;
    if(!transport||typeof transport.superviseStream!=='function'||!core||!engine||!events||!keyed||!outbox||!sender)
      throw new Error('All sync session components are required.');
    if(typeof options.getMeta!=='function'||typeof options.setMeta!=='function'||typeof options.applyRemoteState!=='function')
      throw new Error('Sync session state callbacks are required.');
    var streams=[],stopped=false,started=false,flushing=false;
    var recordCollections=engine.COLLECTIONS;
    var keyedScopes=['settings','order','maps/logos','maps/tint'];
    function report(status,detail){if(options.onStatus)options.onStatus(status,detail);}
    function publish(meta){
      options.setMeta(meta);
      var state=engine.materializeData(meta,core),data={};
      recordCollections.forEach(function(name){data[name]=state[name];});
      data.order=state.order;data.logos=state.logos;data.tint=state.tint;data.tomb={};
      recordCollections.forEach(function(name){
        Object.keys(meta.records&&meta.records[name]||{}).forEach(function(id){
          var e=meta.records[name][id];if(e&&e.deleted)data.tomb[name+':'+id]=Number(e.version.clock)||0;
        });
      });
      options.applyRemoteState({data:data,settings:state.settings},meta);
    }
    function reconcileSenderConflict(op,result){
      if(!result.remote)return;
      var parts=op.path.split('/'),event={event:'put',data:{path:'/'+encodeURIComponent(parts[parts.length-1]),data:result.remote}},meta=options.getMeta(),applied;
      if(parts[0]==='records'&&parts.length===3){
        applied=engine.applyRemoteCollectionEvent(meta,parts[1],event,core,events,outbox);
      }else{
        var scope=parts.slice(0,parts.length-1).join('/');
        applied=engine.applyRemoteKeyedEvent(meta,scope,event,core,keyed,outbox);
      }
      publish(applied.meta);
      if(options.onConflict)options.onConflict(applied.meta.conflicts);
    }
    async function flush(){
      if(stopped)return {status:'stopped'};
      if(flushing)return {status:'busy'};
      flushing=true;report('syncing');
      try{
        var result=await outbox.drain(
          function(op){return engine.resolveOperation(options.getMeta(),op);},
          function(path,envelope){return sender.send(path,envelope);},
          function(op,envelope){options.setMeta(engine.acknowledge(options.getMeta(),op,envelope));},
          function(op,envelope,detail){reconcileSenderConflict(op,detail);}
        );
        report(result.status,result);
        return result;
      }catch(error){report('error',error);if(options.onError)options.onError(error);return {status:'error',error:error};}
      finally{flushing=false;}
    }
    function handleCollection(name,event){
      if(stopped)return;
      try{
        var applied=engine.applyRemoteCollectionEvent(options.getMeta(),name,event,core,events,outbox);
        if(applied.remoteApplied||applied.conflicts.length)publish(applied.meta);else options.setMeta(applied.meta);
        if(applied.conflicts.length&&options.onConflict)options.onConflict(applied.meta.conflicts);
        if(applied.operations.length)flush();
      }catch(error){report('error',error);if(options.onError)options.onError(error);}
    }
    function handleKeyed(scope,event){
      if(stopped)return;
      try{
        var applied=engine.applyRemoteKeyedEvent(options.getMeta(),scope,event,core,keyed,outbox);
        if(applied.remoteApplied||applied.conflicts.length)publish(applied.meta);else options.setMeta(applied.meta);
        if(applied.conflicts.length&&options.onConflict)options.onConflict(applied.meta.conflicts);
        if(applied.operations.length)flush();
      }catch(error){report('error',error);if(options.onError)options.onError(error);}
    }
    function start(){
      if(stopped||started)return;
      started=true;
      report('connecting');
      recordCollections.forEach(function(name){
        streams.push(transport.superviseStream(join(options.basePath,'records/'+name),{
          onData:function(event){handleCollection(name,event);},
          onError:function(error){if(options.onError)options.onError(error);}
        },options.reconnect||{}));
      });
      keyedScopes.forEach(function(scope){
        streams.push(transport.superviseStream(join(options.basePath,scope),{
          onData:function(event){handleKeyed(scope,event);},
          onError:function(error){if(options.onError)options.onError(error);}
        },options.reconnect||{}));
      });
      flush();
    }
    function stop(){
      stopped=true;streams.forEach(function(s){s.stop();});streams=[];
      report('stopped');
    }
    return {start:start,stop:stop,flush:flush,isStopped:function(){return stopped;}};
  }
  return {createSession:createSession};
});
