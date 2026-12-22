(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.BBSyncV3Transport = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  function byteLength(value) { return new TextEncoder().encode(String(value || '')).byteLength; }
  function encodePath(path) {
    return String(path || '').split('/').filter(Boolean).map(encodeURIComponent).join('/');
  }
  function parseSseBlock(block) {
    var event = 'message', data = [];
    block.split(/\r?\n/).forEach(function (line) {
      if (!line || line.charAt(0) === ':') return;
      var i = line.indexOf(':'), field = i < 0 ? line : line.slice(0, i);
      var value = i < 0 ? '' : line.slice(i + 1).replace(/^ /, '');
      if (field === 'event') event = value || 'message';
      else if (field === 'data') data.push(value);
    });
    if (!data.length) return null;
    var parsed;
    try { parsed = JSON.parse(data.join('\n')); } catch (_) { throw new Error('Invalid Firebase stream JSON.'); }
    return { event: event, data: parsed };
  }
  function createTransport(options) {
    options = options || {};
    var base = String(options.databaseURL || '').replace(/\/+$/, '');
    var getToken = options.getToken;
    var fetcher = options.fetch || (typeof fetch === 'function' ? fetch : null);
    var traffic = options.onTraffic || function () {};
    var requestTimeoutMs=Math.max(10,Number(options.requestTimeoutMs)||20000);
    if (!base || typeof getToken !== 'function' || typeof fetcher !== 'function') throw new Error('Database URL, token provider and fetch are required.');
    function url(path, token, extra) {
      return base + '/' + encodePath(path) + '.json?auth=' + encodeURIComponent(token) + (extra ? '&' + extra : '');
    }
    function contextualError(error, stage) {
      var message=error&&error.message?error.message:String(error||'network error');
      var wrapped=new Error(stage+': '+message);
      wrapped.name=error&&error.name?error.name:'Error';
      if(error&&error.code)wrapped.code=error.code;
      if(error)wrapped.cause=error;
      wrapped.syncNetworkError=!!(error&&error.name==='TypeError') || /Failed to fetch|network error|NetworkError|offline|timeout|timed out/i.test(message);
      return wrapped;
    }
    function request(path, method, body, etag, extra) {
      return Promise.resolve().then(getToken).catch(function(error){throw contextualError(error,'Firebase token for '+(method||'GET')+' '+path);}).then(function (token) {
        var headers = { 'Content-Type': 'application/json' };
        if (method === 'GET') headers['X-Firebase-ETag'] = 'true';
        if (etag) headers['if-match'] = etag;
        var target = url(path, token, extra), payload = body === undefined ? undefined : JSON.stringify(body);
        var controller=typeof AbortController==='function'?new AbortController():null,timedOut=false;
        var timeout=controller?setTimeout(function(){timedOut=true;controller.abort();},requestTimeoutMs):null;
        traffic('up', byteLength(target) + (payload ? byteLength(payload) : 0));
        var requestOptions={method:method||'GET',headers:headers,body:payload,cache:'no-store'};
        if(controller)requestOptions.signal=controller.signal;
        var operation=fetcher(target,requestOptions).then(function (response) {
          return response.text().then(function (raw) {
            traffic('down', byteLength(raw));
            var data = null;
            try { data = raw ? JSON.parse(raw) : null; } catch (_) { throw new Error('Firebase returned invalid JSON.'); }
            if (response.status === 412) return { conflict: true, etag: response.headers && response.headers.get('ETag') };
            if (!response.ok) throw new Error('Firebase HTTP ' + response.status + (data && data.error ? ': ' + data.error : ''));
            return { data: data, etag: response.headers && response.headers.get('ETag') };
          });
        }).catch(function(error){
          if(timedOut){var timeoutError=new Error('Firebase RTDB '+(method||'GET')+' '+path+' did not respond within '+requestTimeoutMs+'ms.');timeoutError.syncNetworkError=true;throw timeoutError;}
          throw contextualError(error,'Firebase RTDB '+(method||'GET')+' '+path);
        });
        return operation.then(function(result){if(timeout!==null)clearTimeout(timeout);return result;},function(error){if(timeout!==null)clearTimeout(timeout);throw error;});
      });
    }
    function openStream(path, handlers, signal, extra) {
      handlers = handlers || {};
      return Promise.resolve().then(getToken).catch(function(error){throw contextualError(error,'Firebase token for stream '+path);}).then(function (token) {
        var target = url(path, token, extra);
        traffic('up', byteLength(target));
        return fetcher(target, { method: 'GET', headers: { Accept: 'text/event-stream' }, cache: 'no-store', signal: signal }).then(function (response) {
          if (!response.ok || !response.body || !response.body.getReader) throw new Error('Firebase stream unavailable (HTTP ' + response.status + ').');
          if (handlers.onOpen) handlers.onOpen();
          var reader = response.body.getReader(), decoder = new TextDecoder(), buffer = '';
          function pump() {
            return reader.read().then(function (part) {
              if (part.done) {
                buffer += decoder.decode();
                if (buffer.trim()) {
                  var finalItem = parseSseBlock(buffer);
                  if (finalItem && (finalItem.event === 'put' || finalItem.event === 'patch')) {
                    if (handlers.onData) handlers.onData(finalItem);
                  } else if (finalItem && (finalItem.event === 'cancel' || finalItem.event === 'auth_revoked')) {
                    if (handlers.onError) handlers.onError(new Error('Firebase stream ' + finalItem.event + '.'));
                  }
                }
                if (handlers.onClose) handlers.onClose();
                return;
              }
              traffic('down', part.value && part.value.byteLength || 0);
              if(part.value&&part.value.byteLength&&handlers.onActivity)handlers.onActivity();
              buffer += decoder.decode(part.value, { stream: true });
              var blocks = buffer.split(/\r?\n\r?\n/); buffer = blocks.pop();
              blocks.forEach(function (block) {
                if (!block.trim()) return;
                var item = parseSseBlock(block);
                if (!item) return;
                if (item.event === 'put' || item.event === 'patch') { if (handlers.onData) handlers.onData(item); }
                else if (item.event === 'cancel' || item.event === 'auth_revoked') {
                  if (handlers.onError) handlers.onError(new Error('Firebase stream ' + item.event + '.'));
                }
              });
              return pump();
            });
          }
          return pump();
        }).catch(function(error){throw contextualError(error,'Firebase RTDB stream '+path);});
      }).catch(function (err) { if (handlers.onError) handlers.onError(err); else throw err; });
    }
    function superviseStream(path, handlers, opts) {
    handlers = handlers || {}; opts = opts || {};
    var stopped=false, timer=null, stableTimer=null, idleTimer=null, controller=null, attempt=0, generation=0;
    var schedule=opts.setTimeout || setTimeout, unschedule=opts.clearTimeout || clearTimeout;
    var now=opts.now || Date.now;
    var base=Math.max(100,Number(opts.baseDelay)||1000), max=Math.max(base,Number(opts.maxDelay)||30000);
    var stableAfter=Math.max(1000,Number(opts.stableAfter)||30000);
    var idleTimeout=Math.max(10000,Number(opts.idleTimeout)||90000);
    function clearStable(){if(stableTimer!==null){unschedule(stableTimer);stableTimer=null;}}
    function clearIdle(){if(idleTimer!==null){unschedule(idleTimer);idleTimer=null;}}
    function armIdle(gen,current){
      clearIdle();
      if(!idleTimeout)return;
      idleTimer=schedule(function(){
        idleTimer=null;
        if(stopped||gen!==generation||controller!==current)return;
        try{if(current)current.abort();}catch(_){}
      },idleTimeout);
    }
    function plan() {
      if (stopped || timer!==null) return;
      var delay=Math.min(max,base*Math.pow(2,Math.min(attempt,10)));
      attempt=Math.min(attempt+1,10);
      timer=schedule(function(){timer=null;start();},delay);
    }
    function start() {
      if (stopped) return;
      var gen=++generation,openedAt=0;
      controller=typeof AbortController==='function' ? new AbortController() : null;
      var current=controller;
      openStream(path,{
        onOpen:function(){
          if(stopped||gen!==generation)return;
          openedAt=now();
          if(handlers.onOpen)handlers.onOpen();
          armIdle(gen,current);
          clearStable();
          stableTimer=schedule(function(){
            stableTimer=null;
            if(!stopped&&gen===generation&&controller===current)attempt=0;
          },stableAfter);
        },
        onActivity:function(){if(stopped||gen!==generation)return;armIdle(gen,current);},
        onData:function(event){
          if(stopped || gen!==generation)return;
          if(openedAt&&now()-openedAt>=stableAfter){attempt=0;clearStable();}
          if(handlers.onData)handlers.onData(event);
        },
        onClose:function(){
          if(stopped || gen!==generation)return;
          if(openedAt&&now()-openedAt>=stableAfter)attempt=0;
          clearStable();clearIdle();
          if(controller===current)controller=null;
          if(handlers.onClose)handlers.onClose();
          plan();
        },
        onError:function(err){
          if(stopped || gen!==generation)return;
          if(openedAt&&now()-openedAt>=stableAfter)attempt=0;
          clearStable();clearIdle();
          if (handlers.onError) handlers.onError(err);
          if (/cancel/i.test(err && err.message || '')) { stop(); return; }
          if (/auth_revoked/i.test(err && err.message || '')) {
            generation++;
            if (controller===current) { controller=null; try { current.abort(); } catch (_) {} }
            plan(); return;
          }
          if (controller===current) controller=null;
          plan();
        }
      },current?current.signal:undefined,opts.query).catch(function(err){
        if (stopped||gen!==generation) return;
        if(openedAt&&now()-openedAt>=stableAfter)attempt=0;
        clearStable();clearIdle();
        if (handlers.onError) handlers.onError(err);
        plan();
      });
    }
    function reconnectAfter(delay) {
      if (stopped) return;
      if (timer!==null) { unschedule(timer); timer=null; }
      clearStable();clearIdle();
      generation++;
      if (controller) { try { controller.abort(); } catch (_) {} controller=null; }
      var wait=Math.max(100,Number(delay)||base);
      timer=schedule(function(){timer=null;start();},wait);
    }
    function stop() {
      stopped=true; generation++;
      clearStable();clearIdle();
      if (timer!==null) { unschedule(timer); timer=null; }
      if (controller) { try { controller.abort(); } catch (_) {} controller=null; }
    }
    start();
    return {stop:stop,reconnectNow:function(){if(stopped)return;if(timer!==null){unschedule(timer);timer=null;}clearStable();clearIdle();if(controller){try{controller.abort();}catch(_){ }controller=null;}start();},reconnectAfter:reconnectAfter,isStopped:function(){return stopped;}};
  }
  return { request: request, openStream: openStream, superviseStream: superviseStream };
  }
  return { createTransport: createTransport, parseSseBlock: parseSseBlock, encodePath: encodePath };
});
