(function(root,factory){
  var api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.BBSyncV3Session=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  function eventKey(clock){return String(Number(clock)).padStart(16,'0');}
  function validLegacyKey(key,clock){return key===eventKey(clock);}
  function validPushKey(key){return typeof key==='string'&&/^[A-Za-z0-9_-]{20}$/.test(key);}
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
    var streams=Object.create(null),journalStreams=Object.create(null),chains=Object.create(null),blocked=Object.create(null);
    var stopped=false,started=false,flushing=false,flushAgain=false;
    var retryAttempts=Object.create(null),retryTimers=Object.create(null);
    var deferredRetryAttempts=Object.create(null),deferredRetryTimers=Object.create(null);
    var journalPollTimers=Object.create(null),journalPollAttempts=Object.create(null),journalStreamUp=Object.create(null);
    var streamErrorLogged=Object.create(null),journalPollErrorLogged=Object.create(null),journalPollErrors=Object.create(null),processingErrors=Object.create(null);
    var flushRetryTimer=null,flushRetryAttempt=0,onlineHandler=null;
    var scheduleTimer=options.setTimeout||setTimeout,clearTimer=options.clearTimeout||clearTimeout;
    var cursorKey=options.cursorKey||'bb_sync_v3_cursors',journalCursorKey=options.journalCursorKey||'bb_sync_v3_journal_cursors';
    var journalDeferredKey=options.journalDeferredKey||'bb_sync_v3_journal_deferred';
    var MAX_JOURNAL_DEFERRED=500;
    var cursors={},journalCursors={},journalDeferred={};
    try{
      var saved=cursorStore.getItem(cursorKey);if(saved)cursors=JSON.parse(saved)||{};
      var journalSaved=cursorStore.getItem(journalCursorKey);if(journalSaved)journalCursors=JSON.parse(journalSaved)||{};
      var deferredSaved=cursorStore.getItem(journalDeferredKey);if(deferredSaved)journalDeferred=JSON.parse(deferredSaved)||{};
      if(!journalDeferred||typeof journalDeferred!=='object'||Array.isArray(journalDeferred))throw new Error('Deferred journal queue is not an object.');
    }catch(e){throw new Error('Cannot safely read incremental sync cursors: '+e.message);}
    var max=engine.maxClocks(options.getMeta());
    sources.forEach(function(source){
      if(!Number.isSafeInteger(Number(cursors[source]))||Number(cursors[source])<0)cursors[source]=Number(max[source])||0;
      if(typeof journalCursors[source]!=='string')journalCursors[source]='';
      if(!Array.isArray(journalDeferred[source]))journalDeferred[source]=[];
      journalDeferred[source].forEach(function(entry){
        if(!entry||!validPushKey(entry.key)||!entry.item||typeof entry.item.path!=='string'||!entry.item.version||
           entry.item.version.device!==source||!Number.isSafeInteger(Number(entry.item.version.clock))||Number(entry.item.version.clock)<1)
          throw new Error('Saved deferred journal item is invalid; sync stopped safely.');
      });
    });
    function persistCursor(source,value){
      var next=Object.assign({},cursors);next[source]=value;
      cursorStore.setItem(cursorKey,JSON.stringify(next));cursors=next;
    }
    function persistJournalCursor(source,value){
      var next=Object.assign({},journalCursors);next[source]=value;
      cursorStore.setItem(journalCursorKey,JSON.stringify(next));journalCursors=next;
    }
    function deferredFor(source){return Array.isArray(journalDeferred[source])?journalDeferred[source]:[];}
    function persistDeferred(source,list){
      var next=Object.assign({},journalDeferred);
      if(list&&list.length)next[source]=list;else delete next[source];
      cursorStore.setItem(journalDeferredKey,JSON.stringify(next));journalDeferred=next;
    }
    function rememberDeferred(source,key,item){
      var list=deferredFor(source);
      if(list.some(function(entry){return entry.key===key;}))return;
      if(list.length>=MAX_JOURNAL_DEFERRED)throw new Error('Deferred journal queue is full; the journal cursor was preserved.');
      var next=list.concat([{key:key,item:JSON.parse(JSON.stringify(item))}]);
      next.sort(function(a,b){return a.key<b.key?-1:a.key>b.key?1:0;});
      persistDeferred(source,next);
    }
    function report(status,detail){if(options.onStatus)options.onStatus(status,detail);}
    function errorClass(error){
      var message=String(error&&error.message||error||'');
      if(/HTTP 401|auth_revoked|unauthenticated/i.test(message))return 'authentication';
      if(/HTTP 403|permission_denied|permission denied|not authorized/i.test(message))return 'permission-denied';
      if(/BB_SYNC_JOURNAL_RECORD_BEHIND|newer than its record/i.test(message))return 'record-behind';
      if(/Failed to fetch|network error|NetworkError|offline|timeout|timed out|HTTP (408|429|5[0-9][0-9])/i.test(message)||error&&error.name==='TypeError')return 'network';
      if(/Invalid|Unexpected|Unknown|Nested|do not match/i.test(message))return 'invalid-journal';
      var httpStatus=message.match(/Firebase HTTP (\d{3})/i);
      if(httpStatus)return 'http-'+httpStatus[1];
      if(/HTTP 404/i.test(message))return 'not-found';
      return message?(error&&error.name==='TypeError'?'network':'other'):'';
    }
    function retryableNetworkError(error){
      var message=String(error&&error.message||error||'');
      return !!(error&&error.syncNetworkError)||!!(error&&error.name==='TypeError')||
        /Failed to fetch|network error|NetworkError|offline|timeout|timed out|HTTP (401|408|429|5[0-9][0-9])/i.test(message);
    }
    function clearJournalPoll(source){
      if(journalPollTimers[source]!==undefined){clearTimer(journalPollTimers[source]);delete journalPollTimers[source];}
    }
    function scheduleJournalPoll(source,error,delayOverride){
      if(stopped||journalStreamUp[source]||journalPollTimers[source]!==undefined)return;
      var delay;
      if(delayOverride!==undefined&&delayOverride!==null)delay=Math.max(0,Number(delayOverride)||0);
      else if(error){
        var attempt=Math.min((journalPollAttempts[source]||0)+1,7);journalPollAttempts[source]=attempt;
        delay=Math.min(300000,5000*Math.pow(2,attempt-1));
      }else delay=Math.max(5000,Number(options.journalPollInterval)||30000);
      journalPollTimers[source]=scheduleTimer(function(){
        delete journalPollTimers[source];
        if(stopped||journalStreamUp[source])return;
        var cursor=String(journalCursors[source]||''),query='orderBy=%22$key%22&limitToFirst=50';
        if(cursor)query+='&startAt=%22'+cursor+'%22';
        Promise.resolve().then(function(){return transport.request('changesV2/'+source,'GET',undefined,undefined,query);}).then(async function(result){
          if(stopped||journalStreamUp[source])return;
          journalPollAttempts[source]=0;delete journalPollErrors[source];
          var data=result&&result.data;
          if(data&&typeof data==='object'&&!Array.isArray(data)&&Object.keys(data).length){
            var blockedKey=source+':journal';blocked[blockedKey]=false;delete processingErrors[blockedKey];
            await enqueue(source,{event:'put',data:{path:'/',data:data}},'journal');
            if(blocked[blockedKey]){
              var processingError=processingErrors[blockedKey];
              if(retryableNetworkError(processingError)){blocked[blockedKey]=false;delete processingErrors[blockedKey];throw processingError;}
              return;
            }
          }
          if(!stopped&&!journalStreamUp[source])scheduleJournalPoll(source,null,data&&Object.keys(data).length>=50?250:(options.journalPollInterval||30000));
        }).catch(function(pollError){
          if(stopped||journalStreamUp[source])return;
          journalPollErrors[source]=errorClass(pollError);
          if(!journalPollErrorLogged[source]&&options.onError){journalPollErrorLogged[source]=true;options.onError(pollError);}
          scheduleJournalPoll(source,pollError);
        });
      },delay);
    }
    function scheduleFlushRetry(error){
      if(stopped||flushRetryTimer!==null||!retryableNetworkError(error))return;
      if(typeof outbox.list==='function'&&!outbox.list().length)return;
      flushRetryAttempt=Math.min(flushRetryAttempt+1,8);
      var delay=Math.min(300000,(Number(options.flushRetryBaseDelay)||4000)*Math.pow(2,flushRetryAttempt-1));
      flushRetryTimer=scheduleTimer(function(){flushRetryTimer=null;if(!stopped)flush();},delay);
    }
    async function publish(meta,changeContext){
      var state=engine.materializeData(meta,core);
      await options.applyRemoteState(state,meta,changeContext);
      await options.setMeta(meta);
      if(typeof options.afterApply==='function')await options.afterApply(meta);
    }
    function compareVersions(a,b){
      var ac=Number(a&&a.clock)||0,bc=Number(b&&b.clock)||0;
      if(ac!==bc)return ac<bc?-1:1;
      var ad=String(a&&a.device||''),bd=String(b&&b.device||'');
      return ad===bd?0:(ad<bd?-1:1);
    }
    function shortVersion(v){
      return String(Number(v&&v.clock)||0)+'@'+String(v&&v.device||'').slice(-6);
    }
    function shortRecordPath(path){
      var parts=String(path||'').split('/');
      return parts.slice(0,2).join('/')+'/[شناسه پنهان]';
    }
    async function readJournalRecord(source,item){
      // A journal notification may become visible just before its record read on a slow connection.
      // Retry a bounded number of times, but never advance the cursor while the record is older.
      var delays=[0,100,300,700],fetched=null,envelope=null,valid=false;
      for(var attempt=0;attempt<delays.length;attempt++){
        if(delays[attempt])await new Promise(function(resolve){scheduleTimer(resolve,delays[attempt]);});
        fetched=await transport.request(item.path,'GET');
        envelope=fetched&&fetched.data;
        valid=core.validEnvelope(envelope);
        if(valid&&compareVersions(envelope.version,item.version)>=0)return envelope;
      }
      if(!valid)throw new Error('Journal record is missing or invalid after retry: '+shortRecordPath(item.path)+'; event '+shortVersion(item.version)+'.');
      var behind=new Error('Journal event is newer than its record after 4 reads (event '+shortVersion(item.version)+', record '+shortVersion(envelope.version)+', '+shortRecordPath(item.path)+'); رویداد در صف بررسی مجدد نگهداری می‌شود.');
      behind.code='BB_SYNC_JOURNAL_RECORD_BEHIND';behind.path=item.path;
      behind.expectedVersion=item.version;behind.actualVersion=envelope.version;
      throw behind;
    }
    async function applyRemoteItem(source,item){
      var clock=Number(item&&item.version&&item.version.clock);
      if(!item||typeof item.path!=='string'||!item.version||item.version.device!==source||!Number.isSafeInteger(clock)||clock<1)
        throw new Error('Invalid change journal entry.');
      var envelope=await readJournalRecord(source,item);
      // Advance the local Lamport clock before local edits are tracked in the pre-apply hook.
      // Otherwise a device that receives a newer peer revision can keep producing lower clocks.
      if(typeof options.observeRemote==='function')options.observeRemote(envelope);
      // Flush every local edit into durable metadata immediately before merging a peer event.
      // Otherwise publishing a snapshot built from older metadata could replace a just-saved local row.
      if(typeof options.beforeRemoteApply==='function')await options.beforeRemoteApply(item.path,envelope,item);
      var encodedPath='/'+item.path.split('/').map(encodeURIComponent).join('/');
      var applied=engine.applyRemoteV3Event(options.getMeta(),{event:'put',data:{path:encodedPath,data:envelope}},core,events,keyed,outbox);
      if(applied.remoteApplied||applied.conflicts.length)await publish(applied.meta,{path:item.path,source:'peer-journal'});else await options.setMeta(applied.meta);
      if(applied.conflicts.length&&options.onConflict)options.onConflict(applied.meta.conflicts);
      if(applied.operations.length)flush();
    }
    async function processLegacyEntry(source,key,item){
      if(!item||typeof item.path!=='string'||!item.version||item.version.device!==source)throw new Error('Invalid legacy journal entry.');
      var clock=Number(item.version.clock);
      if(!Number.isSafeInteger(clock)||clock<1||!validLegacyKey(key,clock))throw new Error('Legacy journal key and record clock do not match.');
      if(clock<=Number(cursors[source]||0))return;
      await applyRemoteItem(source,item);
    }
    async function processLegacyStreamEvent(source,event){
      if(!event||!event.data||typeof event.data.path!=='string'||!['put','patch'].includes(event.event))throw new Error('Invalid legacy journal stream event.');
      var path=event.data.path,data=event.data.data,entries=[];
      if(path==='/'||path===''){
        if(data&&typeof data==='object'&&!Array.isArray(data))Object.keys(data).sort().forEach(function(key){entries.push([key,data[key]]);});
      }else{
        var parts=path.split('/').filter(Boolean);
        // The parent legacy listener also observes nested POST journal writes; those are handled by the dedicated child stream.
        if(parts[0]==='journal'||parts[0]==='_sequence')return;
        if(parts.length!==1)throw new Error('Unexpected nested legacy journal event.');
        var key;try{key=decodeURIComponent(parts[0]);}catch(_){throw new Error('Invalid legacy journal event key.');}
        if(data!==null)entries.push([key,data]);
      }
      var current=Number(cursors[source]||0),maxClock=current,latest=Object.create(null);
      entries.forEach(function(entry){
        var key=entry[0],item=entry[1],clock=Number(item&&item.version&&item.version.clock);
        // New POST-based journals live below /journal; ignore that branch on the legacy listener.
        if(key==='journal'||key==='_sequence')return;
        if(!item||typeof item.path!=='string'||!item.version||item.version.device!==source||!Number.isSafeInteger(clock)||clock<1||!validLegacyKey(key,clock))
          throw new Error('Invalid legacy journal entry or mismatched clock key.');
        if(clock<=current)return;
        maxClock=Math.max(maxClock,clock);
        if(!latest[item.path]||clock>latest[item.path].clock)latest[item.path]={key:key,item:item,clock:clock};
      });
      var paths=Object.keys(latest).sort(function(a,b){return latest[a].clock-latest[b].clock;});
      for(var i=0;i<paths.length;i++){var selected=latest[paths[i]];await processLegacyEntry(source,selected.key,selected.item);}
      if(maxClock>current)persistCursor(source,maxClock);
    }
    function scheduleDeferredRetry(source){
      if(stopped||deferredRetryTimers[source]||!deferredFor(source).length)return;
      var attempt=Math.min((deferredRetryAttempts[source]||0)+1,7);
      deferredRetryAttempts[source]=attempt;
      var delay=Math.min(300000,5000*Math.pow(2,attempt-1));
      deferredRetryTimers[source]=scheduleTimer(function(){
        delete deferredRetryTimers[source];
        if(stopped)return;
        chains[source]=(chains[source]||Promise.resolve()).then(function(){return retryDeferred(source);}).catch(function(error){
          if(options.onError)options.onError(error);
          scheduleDeferredRetry(source);
        });
      },delay);
    }
    async function retryDeferred(source){
      var pending=deferredFor(source).slice();
      if(!pending.length){deferredRetryAttempts[source]=0;return;}
      var remaining=[];
      for(var i=0;i<pending.length;i++){
        try{await applyRemoteItem(source,pending[i].item);}
        catch(error){
          remaining.push(pending[i]);
          if(!error||error.code!=='BB_SYNC_JOURNAL_RECORD_BEHIND'){
            if(options.onError)options.onError(error);
          }
        }
      }
      persistDeferred(source,remaining);
      if(remaining.length)scheduleDeferredRetry(source);
      else{
        deferredRetryAttempts[source]=0;
        if(deferredRetryTimers[source]){clearTimer(deferredRetryTimers[source]);delete deferredRetryTimers[source];}
        report('تغییر معلق با موفقیت دریافت شد.');
      }
    }
    async function processJournalEntry(source,key,item){
      if(!validPushKey(key)||!item||typeof item.path!=='string'||!item.version||item.version.device!==source)
        throw new Error('Invalid Firebase journal event key or payload.');
      if(key<=String(journalCursors[source]||''))return;
      await applyRemoteItem(source,item);
    }
    async function processJournalStreamEvent(source,event){
      if(!event||!event.data||typeof event.data.path!=='string'||!['put','patch'].includes(event.event))throw new Error('Invalid journal stream event.');
      var path=event.data.path,data=event.data.data,entries=[];
      if(path==='/'||path===''){
        if(data&&typeof data==='object'&&!Array.isArray(data))Object.keys(data).sort().forEach(function(key){entries.push([key,data[key]]);});
      }else{
        var parts=path.split('/').filter(Boolean);
        if(parts.length!==1)throw new Error('Unexpected nested journal event.');
        var key;try{key=decodeURIComponent(parts[0]);}catch(_){throw new Error('Invalid journal event key.');}
        if(data!==null)entries.push([key,data]);
      }
      var current=String(journalCursors[source]||''),maxKey=current,latest=Object.create(null),deferredPaths=Object.create(null);
      deferredFor(source).forEach(function(entry){deferredPaths[entry.item.path]=true;});
      entries.forEach(function(entry){
        var key=entry[0],item=entry[1];
        if(!validPushKey(key)||!item||typeof item.path!=='string'||!item.version||item.version.device!==source||
           !Number.isSafeInteger(Number(item.version.clock))||Number(item.version.clock)<1)
          throw new Error('Invalid Firebase journal entry.');
        if(key<=current)return;
        if(key>maxKey)maxKey=key;
        if(!latest[item.path]||key>latest[item.path].key)latest[item.path]={key:key,item:item};
      });
      var paths=Object.keys(latest).sort(function(a,b){
        return latest[a].key<latest[b].key?-1:latest[a].key>latest[b].key?1:0;
      });
      for(var i=0;i<paths.length;i++){
        var selected=latest[paths[i]];
        try{await processJournalEntry(source,selected.key,selected.item);}
        catch(error){
          if(error&&error.code==='BB_SYNC_JOURNAL_RECORD_BEHIND'){
            // Persist the exact pointer before advancing the main cursor. A stale
            // path must not block unrelated records in this peer's journal.
            rememberDeferred(source,selected.key,selected.item);
            report('یک تغییر قدیمی در صف بررسی مجدد نگهداری شد؛ دریافت سایر تغییرات ادامه دارد.');
            continue;
          }
          throw error;
        }
      }
      if(maxKey>current)persistJournalCursor(source,maxKey);
      var updatedDeferredPath=paths.some(function(path){return !!deferredPaths[path];});
      if(updatedDeferredPath)await retryDeferred(source);
      if(deferredFor(source).length)scheduleDeferredRetry(source);
    }
    async function reconcileSenderConflict(op,result){
      if(!result.remote)return;
      if(typeof options.observeRemote==='function')options.observeRemote(result.remote);
      var path='/'+op.path.split('/').map(encodeURIComponent).join('/');
      var event={event:'put',data:{path:path,data:result.remote}},applied=engine.applyRemoteV3Event(options.getMeta(),event,core,events,keyed,outbox);
      await publish(applied.meta,{path:op.path,source:'sender-conflict'});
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
        if(result.status==='drained'){
          flushRetryAttempt=0;
          if(flushRetryTimer!==null){clearTimer(flushRetryTimer);flushRetryTimer=null;}
        }
        return result;
      }catch(error){finalStatus='error';report('error',error);if(options.onError)options.onError(error);scheduleFlushRetry(error);return {status:'error',error:error};}
      finally{flushing=false;if(flushAgain&&!stopped&&finalStatus!=='error'){flushAgain=false;Promise.resolve().then(flush);}else if(finalStatus==='conflict'||finalStatus==='error')flushAgain=false;}
    }
    function enqueue(source,event,kind){
      var blockedKey=source+':'+kind;
      if(blocked[blockedKey])return;
      chains[source]=(chains[source]||Promise.resolve()).then(function(){
        if(blocked[blockedKey])return;
        var task=kind==='journal'?processJournalStreamEvent(source,event):processLegacyStreamEvent(source,event);
        return Promise.resolve(task).then(function(){
          retryAttempts[blockedKey]=0;
          delete processingErrors[blockedKey];
          if(retryTimers[blockedKey]){clearTimer(retryTimers[blockedKey]);delete retryTimers[blockedKey];}
        });
      }).catch(function(error){
        blocked[blockedKey]=true;processingErrors[blockedKey]=error;
        if(kind==='journal'&&retryableNetworkError(error)){journalStreamUp[source]=false;scheduleJournalPoll(source,error,options.journalPollFirstDelay||1200);}
        if(options.onStatus)report('error',error);
        if(options.onError&&!streamErrorLogged[blockedKey]){streamErrorLogged[blockedKey]=true;options.onError(error);}
        var stream=kind==='journal'?journalStreams[source]:streams[source];
        var fatal=/Invalid|Unexpected|Unknown|Nested|missing or invalid|do not match/i.test(error&&error.message||'');
        if(stream&&fatal){
          stream.stop();
        }else if(stream&&typeof stream.reconnectAfter==='function'){
          // A processing failure must not immediately replay the same unacknowledged
          // journal snapshot. Exponential cooldown prevents retry storms and excess
          // Firebase traffic while preserving the cursor for a safe later retry.
          var attempt=Math.min((retryAttempts[blockedKey]||0)+1,7);
          retryAttempts[blockedKey]=attempt;
          var delay=Math.min(300000,5000*Math.pow(2,attempt-1));
          stream.reconnectAfter(delay);
        }else if(stream&&typeof stream.reconnectNow==='function'){
          // Compatibility fallback for older transport adapters. Delay the replay
          // instead of reopening the stream in the same event-loop turn.
          var fallbackAttempt=Math.min((retryAttempts[blockedKey]||0)+1,7);
          retryAttempts[blockedKey]=fallbackAttempt;
          var fallbackDelay=Math.min(300000,5000*Math.pow(2,fallbackAttempt-1));
          if(retryTimers[blockedKey])clearTimer(retryTimers[blockedKey]);
          retryTimers[blockedKey]=scheduleTimer(function(){
            delete retryTimers[blockedKey];
            if(stopped)return;
            blocked[blockedKey]=false;
            stream.reconnectNow();
          },fallbackDelay);
        }
      });
      return chains[source];
    }
    function start(){
      if(stopped||started)return;
      started=true;report('connecting');
      if(typeof window!=='undefined'&&window.addEventListener){
        onlineHandler=function(){
          if(stopped)return;
          if(flushRetryTimer!==null){clearTimer(flushRetryTimer);flushRetryTimer=null;}
          flushRetryAttempt=0;flush();
          Object.keys(streams).forEach(function(source){if(streams[source]&&(!streams[source].isStopped||!streams[source].isStopped()))streams[source].reconnectNow();});
          Object.keys(journalStreams).forEach(function(source){if(journalStreams[source]&&(!journalStreams[source].isStopped||!journalStreams[source].isStopped()))journalStreams[source].reconnectNow();});
        };
        window.addEventListener('online',onlineHandler);
      }
      sources.filter(function(source){return source!==deviceId;}).forEach(function(source){
        var legacyQuery='orderBy=%22$key%22&startAt=%22'+eventKey(Number(cursors[source]||0)+1)+'%22&endAt=%229999999999999999%22';
        streams[source]=transport.superviseStream('changes/'+source,{
          onOpen:function(){streamErrorLogged[source+':legacy']=false;},
          onData:function(event){blocked[source+':legacy']=false;enqueue(source,event,'legacy');},
          onError:function(error){if(options.onError&&!streamErrorLogged[source+':legacy']){streamErrorLogged[source+':legacy']=true;options.onError(error);}}
        },Object.assign({},options.reconnect||{},{query:legacyQuery}));
        var journalQuery='orderBy=%22$key%22';
        if(journalCursors[source])journalQuery+='&startAt=%22'+journalCursors[source]+'%22';
        journalStreams[source]=transport.superviseStream('changesV2/'+source,{
          onOpen:function(){journalStreamUp[source]=true;streamErrorLogged[source+':journal']=false;journalPollErrorLogged[source]=false;delete journalPollErrors[source];journalPollAttempts[source]=0;clearJournalPoll(source);},
          onData:function(event){blocked[source+':journal']=false;delete processingErrors[source+':journal'];enqueue(source,event,'journal');},
          onClose:function(){journalStreamUp[source]=false;scheduleJournalPoll(source,null,options.journalPollFirstDelay||1200);},
          onError:function(error){journalStreamUp[source]=false;if(options.onError&&!streamErrorLogged[source+':journal']){streamErrorLogged[source+':journal']=true;options.onError(error);}scheduleJournalPoll(source,error,options.journalPollFirstDelay||1200);}
        },Object.assign({},options.reconnect||{},{query:journalQuery}));
        if(deferredFor(source).length)scheduleDeferredRetry(source);
      });
      flush();
    }
    function stop(){
      stopped=true;
      Object.keys(retryTimers).forEach(function(key){clearTimer(retryTimers[key]);delete retryTimers[key];});
      Object.keys(deferredRetryTimers).forEach(function(source){clearTimer(deferredRetryTimers[source]);delete deferredRetryTimers[source];});
      Object.keys(journalPollTimers).forEach(function(source){clearJournalPoll(source);});
      if(flushRetryTimer!==null){clearTimer(flushRetryTimer);flushRetryTimer=null;}
      if(onlineHandler&&typeof window!=='undefined'&&window.removeEventListener)window.removeEventListener('online',onlineHandler);
      Object.keys(streams).forEach(function(source){streams[source].stop();});
      Object.keys(journalStreams).forEach(function(source){journalStreams[source].stop();});
      streams=Object.create(null);journalStreams=Object.create(null);
      report('stopped');
    }
    function getCursors(){return JSON.parse(JSON.stringify(cursors));}
    function getJournalCursors(){return JSON.parse(JSON.stringify(journalCursors));}
    async function reconcileCustomerConflicts(){
      var currentMeta=options.getMeta()||{},localRecords=currentMeta.records&&currentMeta.records.customers||{};
      var localIds=Object.keys(localRecords);
      if(!localIds.length)return {status:'no-local-customers',checked:0,found:0,added:0};
      var response;
      try{response=await transport.request('records/customers','GET');}
      catch(error){return {status:errorClass(error),checked:0,found:0,added:0};}
      var remoteRecords=response&&response.data;
      if(remoteRecords===null||remoteRecords===undefined)return {status:'empty-cloud',checked:0,found:0,added:0};
      if(!remoteRecords||typeof remoteRecords!=='object'||Array.isArray(remoteRecords))
        return {status:'invalid-cloud',checked:0,found:0,added:0};
      var nextMeta=JSON.parse(JSON.stringify(currentMeta)),conflicts=Array.isArray(nextMeta.conflicts)?nextMeta.conflicts:[];
      var checked=0,found=0,added=0;
      localIds.forEach(function(id){
        var local=localRecords[id],remote=remoteRecords[id];
        if(!core.validEnvelope(local)||!core.validEnvelope(remote))return;
        checked++;
        var lv=local.version||{},rv=remote.version||{};
        var sameClock=Number(lv.clock)===Number(rv.clock);
        var sameDevice=String(lv.device||'')===String(rv.device||'');
        if(!sameClock||sameDevice||core.sameContent(local,remote))return;
        found++;
        var scope='records/customers';
        var key=scope+':'+id+':'+Number(lv.clock)+':'+String(lv.device)+':'+Number(rv.clock)+':'+String(rv.device);
        if(conflicts.some(function(item){return item&&item.key===key;}))return;
        conflicts.push({
          scope:scope,collection:'customers',id:id,
          local:JSON.parse(JSON.stringify(local)),remote:JSON.parse(JSON.stringify(remote)),
          baseVersion:JSON.parse(JSON.stringify(local.baseVersion||remote.baseVersion||null)),
          key:key
        });
        added++;
      });
      if(added){
        nextMeta.conflicts=conflicts;
        await options.setMeta(nextMeta);
        if(options.onConflict)options.onConflict(nextMeta.conflicts);
      }
      return {status:'ok',checked:checked,found:found,added:added};
    }
    async function diagnose(){
      async function inspect(source){
        var cursor=String(journalCursors[source]||''),peek=[],peekError='';
        try{
          var query='orderBy=%22$key%22&limitToFirst=50';
          if(cursor)query+='&startAt=%22'+cursor+'%22';
          var result=await transport.request('changesV2/'+source,'GET',undefined,undefined,query);
          var data=result&&result.data;
          if(data&&typeof data==='object'&&!Array.isArray(data))Object.keys(data).sort().forEach(function(key){
            var item=data[key];
            if(key>cursor&&validPushKey(key)&&item&&typeof item.path==='string'&&item.version&&item.version.device===source)
              peek.push({key:key,path:item.path,version:{clock:Number(item.version.clock)||0,device:String(item.version.device||'')}});
          });
        }catch(error){peekError=errorClass(error);}
        var journalStream=journalStreams[source],legacyStream=streams[source];
        return {
          source:source,legacyCursor:Number(cursors[source])||0,journalCursor:cursor,
          journalStreamUp:journalStreamUp[source]===true,
          journalStreamStopped:!!(journalStream&&journalStream.isStopped&&journalStream.isStopped()),
          legacyStreamStopped:!!(legacyStream&&legacyStream.isStopped&&legacyStream.isStopped()),
          journalPollScheduled:journalPollTimers[source]!==undefined,
          journalPollAttempts:Number(journalPollAttempts[source])||0,
          journalPollError:journalPollErrors[source]||'',
          journalBlocked:!!blocked[source+':journal'],legacyBlocked:!!blocked[source+':legacy'],
          processingError:errorClass(processingErrors[source+':journal']),
          deferred:JSON.parse(JSON.stringify(deferredFor(source))),
          unreadEvents:peek,peekError:peekError
        };
      }
      var peers=await Promise.all(sources.filter(function(source){return source!==deviceId;}).map(inspect));
      var ownJournal=[],ownJournalError='';
      try{
        var own=await transport.request('changesV2/'+deviceId,'GET',undefined,undefined,'orderBy=%22$key%22&limitToLast=25');
        var ownData=own&&own.data;
        if(ownData&&typeof ownData==='object'&&!Array.isArray(ownData))Object.keys(ownData).sort().forEach(function(key){
          var item=ownData[key];
          if(validPushKey(key)&&item&&typeof item.path==='string'&&item.version&&item.version.device===deviceId)
            ownJournal.push({key:key,path:item.path,version:{clock:Number(item.version.clock)||0,device:String(item.version.device||'')}});
        });
      }catch(error){ownJournalError=errorClass(error);}
      var queued=typeof outbox.list==='function'?outbox.list():[];
      return {
        started:started,stopped:stopped,flushing:flushing,
        outbox:queued.map(function(item){return {path:item.path,version:item.version,queuedAt:Number(item.queuedAt)||0};}),
        sources:peers,ownJournal:ownJournal,ownJournalError:ownJournalError
      };
    }
    return {start:start,stop:stop,flush:flush,getCursors:getCursors,getJournalCursors:getJournalCursors,diagnose:diagnose,
      reconcileCustomerConflicts:reconcileCustomerConflicts,
      getDeferredJournal:function(source){return JSON.parse(JSON.stringify(deferredFor(source)));},isStopped:function(){return stopped;}};
  }
  return {createSession:createSession,eventKey:eventKey,validPushKey:validPushKey};
});
