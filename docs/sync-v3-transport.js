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
    if (!base || typeof getToken !== 'function' || typeof fetcher !== 'function') throw new Error('Database URL, token provider and fetch are required.');
    function url(path, token, extra) {
      return base + '/' + encodePath(path) + '.json?auth=' + encodeURIComponent(token) + (extra ? '&' + extra : '');
    }
    function request(path, method, body, etag) {
      return Promise.resolve(getToken()).then(function (token) {
        var headers = { 'Content-Type': 'application/json' };
        if (method === 'GET') headers['X-Firebase-ETag'] = 'true';
        if (etag) headers['if-match'] = etag;
        var target = url(path, token), payload = body === undefined ? undefined : JSON.stringify(body);
        return fetcher(target, { method: method || 'GET', headers: headers, body: payload, cache: 'no-store' }).then(function (response) {
          traffic('up', byteLength(target) + (payload ? byteLength(payload) : 0));
          return response.text().then(function (raw) {
            traffic('down', byteLength(raw));
            var data = null;
            try { data = raw ? JSON.parse(raw) : null; } catch (_) { throw new Error('Firebase returned invalid JSON.'); }
            if (response.status === 412) return { conflict: true, etag: response.headers && response.headers.get('ETag') };
            if (!response.ok) throw new Error('Firebase HTTP ' + response.status + (data && data.error ? ': ' + data.error : ''));
            return { data: data, etag: response.headers && response.headers.get('ETag') };
          });
        });
      });
    }
    function openStream(path, handlers, signal) {
      handlers = handlers || {};
      return Promise.resolve(getToken()).then(function (token) {
        var target = url(path, token);
        traffic('up', byteLength(target));
        return fetcher(target, { method: 'GET', headers: { Accept: 'text/event-stream' }, cache: 'no-store', signal: signal }).then(function (response) {
          if (!response.ok || !response.body || !response.body.getReader) throw new Error('Firebase stream unavailable (HTTP ' + response.status + ').');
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
        });
      }).catch(function (err) { if (handlers.onError) handlers.onError(err); else throw err; });
    }
    return { request: request, openStream: openStream };
  }
  return { createTransport: createTransport, parseSseBlock: parseSseBlock, encodePath: encodePath };
});
