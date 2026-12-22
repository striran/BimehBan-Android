(function(root,factory){
  var api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.BBSyncV3Session=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  function eventKey(clock){return String(Number(clock)).padStart(16,'0');}
  function matchesEventKey(key,clock){var base=eventKey(clock);return key===base||new RegExp('^'+base+'-[a-f0-9]{16}  function createSession(options){
    options=options||{};
    var transport=options.transport,core=options.core,engine=options.engine,events=options.events,keyed=options.keyedEvents;
    var outbox=options.outbox,sender=options.sender,deviceId=options.deviceId,cursorStore=options.cursorStore;
    if(!transport||typeof transport.superviseStream!=='function'||typeof transport.request!=='function'||!core||!engine||!events||!keyed||!outbox||!sender)
      throw new Error('All sync session components are required.');
    if(typeof options.getMeta!=='function'||typeof options.setMeta!=='function'||typeof options.applyRemoteState!=='function')
      throw new Error('Sync session state callbacks are required.');
    if(typeof deviceId!=='string'||!/^[a-f0-9]{32}$/.test(deviceId)||!cursorStore||typeof cursorStore.getItem!=='function'||typeof cursorStore.setItem!=='function')
      throw new Error('A stable device id and persistent cursor storage are required.');
    var sources=Array.isArray(options.sources)?Array.from(new Set(options.sources)).sort():[];
    if(!sources.length||sources.some(function(id){return !/^[a-f0-9]{32}$/.test(id);}))throw new Error('A valid source device roster is required.');
    var streams=Object.create(null),chains=Object.create(null),blocked=Object.create(null);
    var stopped=false,started=false,flushing=false,flushAgain=false,cursorKey=options.cursorKey||'bb_sync_v3_cursors',cursors={};
    try{var saved=cursorStore.getItem(cursorKey);if(saved)cursors=JSON.parse(saved)||{};}catch(e){throw new Error('Cannot safely read incremental sync cursors: '+e.message);}
    var max=engine.maxClocks(options.getMeta());
    sources.forEach(function(source){if(!Number.isSafeInteger(Number(cursors[source]))||Number(cursors[source])<0)cursors[source]=Number(max[source])||0;});
    function persistCursor(source,value){
      var next=Object.assign({},cursors);next[source]=value;
      cursorStore.setItem(cursorKey,JSON.stringify(next));cursors=next;
    }
    function report(status,detail){if(options.onStatus)options.onStatus(status,detail);}
    async function publish(meta){
      var state=engine.materializeData(meta,core);
      await options.applyRemoteState(state,meta);
      await options.setMeta(meta);
      if(typeof options.afterApply==='function')await options.afterApply(meta);
    }
    async function reconcileSenderConflict(op,result){
      if(!result.remote)return;
      var path='/'+op.path.split('/').map(encodeURIComponent).join('/');
      var event={event:'put',data:{path:path,data:result.remote}},applied=engine.applyRemoteV3Event(options.getMeta(),event,core,events,keyed,outbox);
      await publish(applied.meta);
      if(applied.conflicts.length&&options.onConflict)options.onConflict(applied.meta.conflicts);
      if(applied.operations.length)flushAgain=true;
    }
    async function flush(){
      if(stopped)return {status:'stopped'};
      if(flushing){flushAgain=true;return {status:'busy'};}
      flushing=true;report('syncing');var finalStatus='';
      try{
        var result=await outbox.drain(
          function(op){return engine.resolveOperation(options.getMeta(),op);},
          function(path,envelope){return sender.send(path,envelope);},
          async function(op,envelope){await options.setMeta(engine.acknowledge(options.getMeta(),op,envelope));},
          function(op,envelope,detail){return reconcileSenderConflict(op,detail);}
        );
        finalStatus=result.status;report(result.status,result);
        return result;
      }catch(error){finalStatus='error';report('error',error);if(options.onError)options.onError(error);return {status:'error',error:error};}
      finally{flushing=false;if(flushAgain&&!stopped&&finalStatus!=='error'){flushAgain=false;Promise.resolve().then(flush);}else if(finalStatus==='conflict'||finalStatus==='error')flushAgain=false;}
    }
    async function processEntry(source,key,item){
      if(!item||typeof item.path!=='string'||!item.version||item.version.device!==source)throw new Error('Invalid change journal entry.');
      var clock=Number(item.version.clock);
      if(!Number.isSafeInteger(clock)||clock<1||!matchesEventKey(key,clock))throw new Error('Journal key and logical clock do not match.');
      if(clock<Number(cursors[source]||0))return;
      if(source!==deviceId){
        var fetched=await transport.request(item.path,'GET'),envelope=fetched&&fetched.data;
        if(!core.validEnvelope(envelope))throw new Error('Journal points to a missing or invalid record: '+item.path);
        // Flush every local edit into durable metadata immediately before merging a peer event.
        // Otherwise publishing a snapshot built from older metadata could replace a just-saved local row.
        if(typeof options.beforeRemoteApply==='function')await options.beforeRemoteApply(item.path,envelope,item);
        if(Number(envelope.version.clock)<clock||(Number(envelope.version.clock)===clock&&String(envelope.version.device)<source))
          throw new Error('Journal event is newer than its record; retrying safely.');
        var encodedPath='/'+item.path.split('/').map(encodeURIComponent).join('/');
        var applied=engine.applyRemoteV3Event(options.getMeta(),{event:'put',data:{path:encodedPath,data:envelope}},core,events,keyed,outbox);
        if(applied.remoteApplied||applied.conflicts.length)await publish(applied.meta);else await options.setMeta(applied.meta);
        if(applied.conflicts.length&&options.onConflict)options.onConflict(applied.meta.conflicts);
        if(applied.operations.length)flush();
      }
    }
    async function processStreamEvent(source,event){
      if(!event||!event.data||typeof event.data.path!=='string'||!['put','patch'].includes(event.event))throw new Error('Invalid change stream event.');
      var path=event.data.path,data=event.data.data,entries=[];
      if(path==='/'||path===''){
        if(data&&typeof data==='object'&&!Array.isArray(data))Object.keys(data).sort().forEach(function(key){entries.push([key,data[key]]);});
      }else{
        var parts=path.split('/').filter(Boolean);
        if(parts.length!==1)throw new Error('Unexpected nested journal event.');
        var key;try{key=decodeURIComponent(parts[0]);}catch(_){throw new Error('Invalid journal event key.');}
        if(data!==null)entries.push([key,data]);
      }
      var current=Number(cursors[source]||0),maxClock=current,latest=Object.create(null);
      entries.forEach(function(entry){
        var key=entry[0],item=entry[1],clock=Number(item&&item.version&&item.version.clock);
        if(!item||typeof item.path!=='string'||!item.version||item.version.device!==source||!Number.isSafeInteger(clock)||clock<1||!matchesEventKey(key,clock))
          throw new Error('Invalid change journal entry or mismatched clock key.');
        if(clock<current)return;
        maxClock=Math.max(maxClock,clock);
        if(source!==deviceId&&(!latest[item.path]||clock>latest[item.path].clock))latest[item.path]={key:key,item:item,clock:clock};
      });
      var paths=Object.keys(latest).sort(function(a,b){return latest[a].clock-latest[b].clock;});
      for(var i=0;i<paths.length;i++){var selected=latest[paths[i]];await processEntry(source,selected.key,selected.item);}
      if(maxClock>current)persistCursor(source,maxClock);
    }
    function enqueue(source,event){
      if(blocked[source])return;
      chains[source]=(chains[source]||Promise.resolve()).then(function(){if(!blocked[source])return processStreamEvent(source,event);}).catch(function(error){
        blocked[source]=true;report('error',error);if(options.onError)options.onError(error);
        var stream=streams[source],fatal=/Invalid|Unexpected|Unknown|Nested|missing or invalid|do not match/i.test(error&&error.message||'');
        if(stream&&fatal){stream.stop();}else if(stream&&typeof stream.reconnectNow==='function'){stream.reconnectNow();blocked[source]=false;}
      });
    }
    function start(){
      if(stopped||started)return;
      started=true;report('connecting');
      sources.filter(function(source){return source!==deviceId;}).forEach(function(source){
        // Inclusive replay of the current clock allows suffixed journal entries to arrive after the base key.
        var query='orderBy=%22$key%22&startAt=%22'+eventKey(Number(cursors[source]||0))+'%22';
        streams[source]=transport.superviseStream('changes/'+source,{
          onData:function(event){blocked[source]=false;enqueue(source,event);},
          onError:function(error){if(options.onError)options.onError(error);}
        },Object.assign({},options.reconnect||{},{query:query}));
      });
      flush();
    }
    function stop(){
      stopped=true;Object.keys(streams).forEach(function(source){streams[source].stop();});streams=Object.create(null);
      report('stopped');
    }
    function getCursors(){return JSON.parse(JSON.stringify(cursors));}
    return {start:start,stop:stop,flush:flush,getCursors:getCursors,isStopped:function(){return stopped;}};
  }
  return {createSession:createSession,eventKey:eventKey};
});
).test(String(key));}
  function createSession(options){
    options=options||{};
    var transport=options.transport,core=options.core,engine=options.engine,events=options.events,keyed=options.keyedEvents;
    var outbox=options.outbox,sender=options.sender,deviceId=options.deviceId,cursorStore=options.cursorStore;
    if(!transport||typeof transport.superviseStream!=='function'||typeof transport.request!=='function'||!core||!engine||!events||!keyed||!outbox||!sender)
      throw new Error('All sync session components are required.');
    if(typeof options.getMeta!=='function'||typeof options.setMeta!=='function'||typeof options.applyRemoteState!=='function')
      throw new Error('Sync session state callbacks are required.');
    if(typeof deviceId!=='string'||!/^[a-f0-9]{32}$/.test(deviceId)||!cursorStore||typeof cursorStore.getItem!=='function'||typeof cursorStore.setItem!=='function')
      throw new Error('A stable device id and persistent cursor storage are required.');
    var sources=Array.isArray(options.sources)?Array.from(new Set(options.sources)).sort():[];
    if(!sources.length||sources.some(function(id){return !/^[a-f0-9]{32}$/.test(id);}))throw new Error('A valid source device roster is required.');
    var streams=Object.create(null),chains=Object.create(null),blocked=Object.create(null);
    var stopped=false,started=false,flushing=false,flushAgain=false,cursorKey=options.cursorKey||'bb_sync_v3_cursors',cursors={};
    try{var saved=cursorStore.getItem(cursorKey);if(saved)cursors=JSON.parse(saved)||{};}catch(e){throw new Error('Cannot safely read incremental sync cursors: '+e.message);}
    var max=engine.maxClocks(options.getMeta());
    sources.forEach(function(source){if(!Number.isSafeInteger(Number(cursors[source]))||Number(cursors[source])<0)cursors[source]=Number(max[source])||0;});
    function persistCursor(source,value){
      var next=Object.assign({},cursors);next[source]=value;
      cursorStore.setItem(cursorKey,JSON.stringify(next));cursors=next;
    }
    function report(status,detail){if(options.onStatus)options.onStatus(status,detail);}
    async function publish(meta){
      var state=engine.materializeData(meta,core);
      await options.applyRemoteState(state,meta);
      await options.setMeta(meta);
      if(typeof options.afterApply==='function')await options.afterApply(meta);
    }
    async function reconcileSenderConflict(op,result){
      if(!result.remote)return;
      var path='/'+op.path.split('/').map(encodeURIComponent).join('/');
      var event={event:'put',data:{path:path,data:result.remote}},applied=engine.applyRemoteV3Event(options.getMeta(),event,core,events,keyed,outbox);
      await publish(applied.meta);
      if(applied.conflicts.length&&options.onConflict)options.onConflict(applied.meta.conflicts);
      if(applied.operations.length)flushAgain=true;
    }
    async function flush(){
      if(stopped)return {status:'stopped'};
      if(flushing){flushAgain=true;return {status:'busy'};}
      flushing=true;report('syncing');var finalStatus='';
      try{
        var result=await outbox.drain(
          function(op){return engine.resolveOperation(options.getMeta(),op);},
          function(path,envelope){return sender.send(path,envelope);},
          async function(op,envelope){await options.setMeta(engine.acknowledge(options.getMeta(),op,envelope));},
          function(op,envelope,detail){return reconcileSenderConflict(op,detail);}
        );
        finalStatus=result.status;report(result.status,result);
        return result;
      }catch(error){finalStatus='error';report('error',error);if(options.onError)options.onError(error);return {status:'error',error:error};}
      finally{flushing=false;if(flushAgain&&!stopped&&finalStatus!=='error'){flushAgain=false;Promise.resolve().then(flush);}else if(finalStatus==='conflict'||finalStatus==='error')flushAgain=false;}
    }
    async function processEntry(source,key,item){
      if(!item||typeof item.path!=='string'||!item.version||item.version.device!==source)throw new Error('Invalid change journal entry.');
      var clock=Number(item.version.clock);
      if(!Number.isSafeInteger(clock)||clock<1||key!==eventKey(clock))throw new Error('Journal key and logical clock do not match.');
      if(clock<=Number(cursors[source]||0))return;
      if(source!==deviceId){
        var fetched=await transport.request(item.path,'GET'),envelope=fetched&&fetched.data;
        if(!core.validEnvelope(envelope))throw new Error('Journal points to a missing or invalid record: '+item.path);
        // Flush every local edit into durable metadata immediately before merging a peer event.
        // Otherwise publishing a snapshot built from older metadata could replace a just-saved local row.
        if(typeof options.beforeRemoteApply==='function')await options.beforeRemoteApply(item.path,envelope,item);
        if(Number(envelope.version.clock)<clock||(Number(envelope.version.clock)===clock&&String(envelope.version.device)<source))
          throw new Error('Journal event is newer than its record; retrying safely.');
        var encodedPath='/'+item.path.split('/').map(encodeURIComponent).join('/');
        var applied=engine.applyRemoteV3Event(options.getMeta(),{event:'put',data:{path:encodedPath,data:envelope}},core,events,keyed,outbox);
        if(applied.remoteApplied||applied.conflicts.length)await publish(applied.meta);else await options.setMeta(applied.meta);
        if(applied.conflicts.length&&options.onConflict)options.onConflict(applied.meta.conflicts);
        if(applied.operations.length)flush();
      }
    }
    async function processStreamEvent(source,event){
      if(!event||!event.data||typeof event.data.path!=='string'||!['put','patch'].includes(event.event))throw new Error('Invalid change stream event.');
      var path=event.data.path,data=event.data.data,entries=[];
      if(path==='/'||path===''){
        if(data&&typeof data==='object'&&!Array.isArray(data))Object.keys(data).sort().forEach(function(key){entries.push([key,data[key]]);});
      }else{
        var parts=path.split('/').filter(Boolean);
        if(parts.length!==1)throw new Error('Unexpected nested journal event.');
        var key;try{key=decodeURIComponent(parts[0]);}catch(_){throw new Error('Invalid journal event key.');}
        if(data!==null)entries.push([key,data]);
      }
      var current=Number(cursors[source]||0),maxClock=current,latest=Object.create(null);
      entries.forEach(function(entry){
        var key=entry[0],item=entry[1],clock=Number(item&&item.version&&item.version.clock);
        if(!item||typeof item.path!=='string'||!item.version||item.version.device!==source||!Number.isSafeInteger(clock)||clock<1||key!==eventKey(clock))
          throw new Error('Invalid change journal entry or mismatched clock key.');
        if(clock<=current)return;
        maxClock=Math.max(maxClock,clock);
        if(source!==deviceId&&(!latest[item.path]||clock>latest[item.path].clock))latest[item.path]={key:key,item:item,clock:clock};
      });
      var paths=Object.keys(latest).sort(function(a,b){return latest[a].clock-latest[b].clock;});
      for(var i=0;i<paths.length;i++){var selected=latest[paths[i]];await processEntry(source,selected.key,selected.item);}
      if(maxClock>current)persistCursor(source,maxClock);
    }
    function enqueue(source,event){
      if(blocked[source])return;
      chains[source]=(chains[source]||Promise.resolve()).then(function(){if(!blocked[source])return processStreamEvent(source,event);}).catch(function(error){
        blocked[source]=true;report('error',error);if(options.onError)options.onError(error);
        var stream=streams[source],fatal=/Invalid|Unexpected|Unknown|Nested|missing or invalid|do not match/i.test(error&&error.message||'');
        if(stream&&fatal){stream.stop();}else if(stream&&typeof stream.reconnectNow==='function'){stream.reconnectNow();blocked[source]=false;}
      });
    }
    function start(){
      if(stopped||started)return;
      started=true;report('connecting');
      sources.filter(function(source){return source!==deviceId;}).forEach(function(source){
        var query='orderBy=%22$key%22&startAt=%22'+eventKey(Number(cursors[source]||0)+1)+'%22';
        streams[source]=transport.superviseStream('changes/'+source,{
          onData:function(event){blocked[source]=false;enqueue(source,event);},
          onError:function(error){if(options.onError)options.onError(error);}
        },Object.assign({},options.reconnect||{},{query:query}));
      });
      flush();
    }
    function stop(){
      stopped=true;Object.keys(streams).forEach(function(source){streams[source].stop();});streams=Object.create(null);
      report('stopped');
    }
    function getCursors(){return JSON.parse(JSON.stringify(cursors));}
    return {start:start,stop:stop,flush:flush,getCursors:getCursors,isStopped:function(){return stopped;}};
  }
  return {createSession:createSession,eventKey:eventKey};
});
