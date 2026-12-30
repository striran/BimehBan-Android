(function (root) {
  'use strict';
  if (!root || root.BBFilePayloadStore) return;

  var DB_NAME = 'BimehBanFilePayloads';
  var DB_VERSION = 1;
  var STORE_NAME = 'payloads';
  var BUCKET_FUNCTION = 'https://bnlpryssgzftxulvjqvq.supabase.co/functions/v1/bimehban-file-payloads';
  var FIELDS = ['data', 'img'];
  var MAX_BYTES = 8 * 1024 * 1024;
  var dbPromise = null;
  var pendingHydration = Object.create(null);
  var imageScanQueued = false;
  var imageObserver = null;

  function idKey(fileId, field) {
    return String(fileId) + '|' + String(field);
  }

  function validFileId(value) {
    return /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(String(value || '')) && String(value).indexOf('..') < 0;
  }

  function openDb() {
    if (dbPromise) return dbPromise;
    if (!root.indexedDB) return Promise.reject(new Error('حافظه امن فایل‌های پیوست (IndexedDB) در این مرورگر در دسترس نیست.'));
    dbPromise = new Promise(function (resolve, reject) {
      var request;
      try { request = root.indexedDB.open(DB_NAME, DB_VERSION); }
      catch (error) { reject(error); dbPromise = null; return; }
      request.onupgradeneeded = function (event) {
        var db = event.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
      };
      request.onsuccess = function (event) {
        var db = event.target.result;
        db.onversionchange = function () { try { db.close(); } catch (_) {} dbPromise = null; };
        resolve(db);
      };
      request.onerror = function () { dbPromise = null; reject(request.error || new Error('بازکردن حافظه فایل‌های پیوست ناموفق بود.')); };
      request.onblocked = function () { dbPromise = null; reject(new Error('حافظه فایل‌های پیوست در زبانه دیگری باز است؛ زبانه‌های اضافی برنامه را ببندید.')); };
    }).catch(function (error) { dbPromise = null; throw error; });
    return dbPromise;
  }

  function getCached(fileId, field) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx, request;
        try {
          tx = db.transaction(STORE_NAME, 'readonly');
          request = tx.objectStore(STORE_NAME).get(idKey(fileId, field));
          request.onsuccess = function () { resolve(request.result || null); };
          request.onerror = function () { reject(request.error || new Error('خواندن فایل از حافظه محلی ناموفق بود.')); };
          tx.onerror = function () { reject(tx.error || new Error('خواندن فایل از حافظه محلی ناموفق بود.')); };
        } catch (error) { reject(error); }
      });
    });
  }

  function putCached(fileId, field, blob, contentType) {
    if (!(blob instanceof Blob) || !blob.size || blob.size > MAX_BYTES)
      return Promise.reject(new Error('اندازه فایل پیوست معتبر نیست یا از سقف ۸ مگابایت بیشتر است.'));
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx;
        try {
          tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).put({
            blob: blob,
            contentType: contentType || blob.type || 'application/octet-stream',
            size: blob.size,
            cachedAt: Date.now()
          }, idKey(fileId, field));
          tx.oncomplete = function () { resolve(true); };
          tx.onerror = function () { reject(tx.error || new Error('ذخیره فایل پیوست در حافظه محلی ناموفق بود.')); };
          tx.onabort = function () { reject(tx.error || new Error('ذخیره فایل پیوست لغو شد.')); };
        } catch (error) { reject(error); }
      });
    });
  }

  function removeCached(fileId, field) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx;
        try {
          tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).delete(idKey(fileId, field));
          tx.oncomplete = function () { resolve(true); };
          tx.onerror = function () { reject(tx.error || new Error('پاک‌سازی فایل محلی ناموفق بود.')); };
        } catch (error) { reject(error); }
      });
    });
  }

  function dataUrlToBlob(value) {
    if (typeof value !== 'string') throw new Error('محتوای فایل پیوست در حافظه گوشی پیدا نشد.');
    var match = value.match(/^data:([^;,]+)?(;base64)?,([\s\S]*)$/i);
    if (!match) throw new Error('ساختار محتوای فایل پیوست معتبر نیست.');
    var contentType = (match[1] || 'application/octet-stream').toLowerCase();
    var bytes;
    if (match[2]) {
      var binary = root.atob(match[3]);
      bytes = new Uint8Array(binary.length);
      for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    } else {
      var decoded = decodeURIComponent(match[3]);
      bytes = new TextEncoder().encode(decoded);
    }
    if (!bytes.length || bytes.byteLength > MAX_BYTES) throw new Error('حجم فایل پیوست از سقف امن ۸ مگابایت بیشتر است.');
    return { blob: new Blob([bytes], { type: contentType }), contentType: contentType, size: bytes.byteLength };
  }

  function blobToDataUrl(blob) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result || '')); };
      reader.onerror = function () { reject(reader.error || new Error('بازخوانی فایل پیوست ناموفق بود.')); };
      reader.readAsDataURL(blob);
    });
  }

  function hiddenPayload(record, field, value) {
    try {
      Object.defineProperty(record, field, {
        configurable: true,
        enumerable: false,
        writable: true,
        value: value
      });
    } catch (error) {
      throw new Error('جداکردن فایل از فراداده همگام‌سازی ممکن نشد؛ فایل فعلی دست‌نخورده نگه داشته شد.');
    }
  }

  function currentConfig() {
    var config = typeof root.fbConfig === 'function' ? root.fbConfig() : null;
    if (!config || !config.apiKey || typeof root.fbGetToken !== 'function')
      throw new Error('برای انتقال امن فایل‌ها، اتصال Firebase این دستگاه باید فعال باشد.');
    return config;
  }

  async function authHeaders(contentType) {
    var config = currentConfig();
    var token = await root.fbGetToken(false);
    if (!token) throw new Error('نشست امن Firebase در دسترس نیست؛ فایل محلی حفظ شد.');
    var headers = {
      'Authorization': 'Bearer ' + token,
      'x-firebase-api-key': config.apiKey
    };
    if (contentType) headers['x-file-content-type'] = contentType;
    return headers;
  }

  async function uploadRemote(fileId, field, item) {
    var headers = await authHeaders(item.contentType);
    headers['Content-Type'] = item.contentType || 'application/octet-stream';
    var response = await fetch(BUCKET_FUNCTION + '/' + encodeURIComponent(fileId) + '/' + field, {
      method: 'PUT',
      headers: headers,
      body: item.blob,
      cache: 'no-store'
    });
    if (!response.ok) {
      var error = await response.json().catch(function () { return {}; });
      throw new Error(error && error.error === 'firebase_auth_required'
        ? 'نشست Firebase معتبر نیست؛ پیوست روی گوشی حفظ شد.'
        : 'بارگذاری امن پیوست ناموفق بود (HTTP ' + response.status + ')؛ فایل محلی حفظ شد.');
    }
    return { contentType: item.contentType || 'application/octet-stream', size: item.size || item.blob.size };
  }

  async function downloadRemote(fileId, field) {
    var headers = await authHeaders();
    var response = await fetch(BUCKET_FUNCTION + '/' + encodeURIComponent(fileId) + '/' + field, {
      method: 'GET',
      headers: headers,
      cache: 'no-store'
    });
    if (response.status === 404) throw new Error('فایل پیوست هنوز در فضای امن ابری پیدا نشده است.');
    if (!response.ok) throw new Error('دریافت امن پیوست ناموفق بود (HTTP ' + response.status + ').');
    var blob = await response.blob();
    if (!blob.size || blob.size > MAX_BYTES) throw new Error('حجم فایل دریافت‌شده معتبر نیست.');
    return { blob: blob, contentType: blob.type || 'application/octet-stream', size: blob.size };
  }

  function pendingMap(record) {
    if (!record.payloadPending || typeof record.payloadPending !== 'object' || Array.isArray(record.payloadPending))
      record.payloadPending = {};
    return record.payloadPending;
  }

  function refsMap(record) {
    if (!record.payloadRefs || typeof record.payloadRefs !== 'object' || Array.isArray(record.payloadRefs))
      record.payloadRefs = {};
    return record.payloadRefs;
  }

  async function adoptNewRecord(record, field, dataUrl) {
    if (!record || !validFileId(record.id) || FIELDS.indexOf(field) < 0)
      throw new Error('شناسه یا نوع فایل پیوست معتبر نیست.');
    var parsed = dataUrlToBlob(dataUrl);
    await putCached(record.id, field, parsed.blob, parsed.contentType);
    pendingMap(record)[field] = { contentType: parsed.contentType, size: parsed.size };
    hiddenPayload(record, field, dataUrl);
    return record;
  }

  async function prepareForSync() {
    var state = root.ST;
    var rows = state && state.data && Array.isArray(state.data.files) ? state.data.files : [];
    var changed = false;
    var cacheChanges = [];

    // First migrate every inline legacy payload into IndexedDB. A small pending
    // marker is written locally before the payload is hidden from JSON serialization.
    for (var i = 0; i < rows.length; i++) {
      var record = rows[i];
      if (!record || !validFileId(record.id)) continue;
      for (var f = 0; f < FIELDS.length; f++) {
        var field = FIELDS[f];
        var descriptor = Object.getOwnPropertyDescriptor(record, field);
        var value = descriptor && descriptor.value;
        if (typeof value !== 'string' || value.indexOf('data:') !== 0) continue;

        var refs = record.payloadRefs && record.payloadRefs[field];
        var pending = record.payloadPending && record.payloadPending[field];
        // A payload that is already hidden and has a verified cloud reference
        // is not decoded or rewritten again on subsequent sync cycles.
        if (!descriptor.enumerable && refs) continue;

        if (descriptor.enumerable) {
          var parsed = dataUrlToBlob(value);
          await putCached(record.id, field, parsed.blob, parsed.contentType);
          var hadPending = !!pending;
          var hadRef = !!refs;
          if (!refs) pendingMap(record)[field] = { contentType: parsed.contentType, size: parsed.size };
          hiddenPayload(record, field, value);
          changed = true;
          cacheChanges.push({ record: record, field: field, hadPending: hadPending, hadRef: hadRef });
        } else if (pending && !refs) {
          // New files adopted by the UI are already non-enumerable and cached;
          // check the small local key only, rebuilding from memory if the cache
          // was evicted before the cloud upload finished.
          var cachedPending = await getCached(record.id, field);
          if (!cachedPending || !(cachedPending.blob instanceof Blob)) {
            var restored = dataUrlToBlob(value);
            await putCached(record.id, field, restored.blob, restored.contentType);
          }
        } else if (!refs && !pending) {
          // Recover a non-enumerable in-memory payload that has not yet acquired
          // either a durable local marker or a remote reference.
          var cachedUnmarked = await getCached(record.id, field);
          if (!cachedUnmarked || !(cachedUnmarked.blob instanceof Blob)) {
            var unmarked = dataUrlToBlob(value);
            await putCached(record.id, field, unmarked.blob, unmarked.contentType);
            pendingMap(record)[field] = { contentType: unmarked.contentType, size: unmarked.size };
            changed = true;
          }
        }
      }
    }

    if (changed || cacheChanges.length) {
      if (typeof root._save !== 'function' || root._save() === false) {
        // Keep the durable localStorage copy untouched if the compact marker
        // could not be committed. Restore enumerable payloads in memory.
        cacheChanges.forEach(function (item) {
          var value = Object.getOwnPropertyDescriptor(item.record, item.field);
          if (value) {
            var dataUrl = value.value;
            Object.defineProperty(item.record, item.field, { configurable: true, enumerable: true, writable: true, value: dataUrl });
          }
          if (!item.hadPending && item.record.payloadPending) delete item.record.payloadPending[item.field];
        });
        throw new Error('ثبت مرجع محلی پیوست تأیید نشد؛ نسخه کامل فایل قبلی حفظ شد و همگام‌سازی متوقف ماند.');
      }
      changed = false;
    }

    var pendingCount = 0;
    rows.forEach(function (record) {
      var pending = record && record.payloadPending;
      if (pending && typeof pending === 'object') {
        Object.keys(pending).forEach(function (field) {
          if (FIELDS.indexOf(field) >= 0 && !(record.payloadRefs && record.payloadRefs[field])) pendingCount++;
        });
      }
    });
    if (pendingCount && !root.navigator.onLine) {
      return { status: 'deferred', deferred: true, pending: pendingCount };
    }

    for (var ri = 0; ri < rows.length; ri++) {
      var row = rows[ri];
      if (!row || !validFileId(row.id)) continue;
      var pendingFields = row.payloadPending && typeof row.payloadPending === 'object' ? Object.keys(row.payloadPending) : [];
      for (var pi = 0; pi < pendingFields.length; pi++) {
        var pendingField = pendingFields[pi];
        if (FIELDS.indexOf(pendingField) < 0 || (row.payloadRefs && row.payloadRefs[pendingField])) continue;
        var cached = await getCached(row.id, pendingField);
        if (!cached || !(cached.blob instanceof Blob)) {
          var descriptor = Object.getOwnPropertyDescriptor(row, pendingField);
          if (descriptor && typeof descriptor.value === 'string') {
            var parsedInline = dataUrlToBlob(descriptor.value);
            await putCached(row.id, pendingField, parsedInline.blob, parsedInline.contentType);
            cached = await getCached(row.id, pendingField);
          }
        }
        if (!cached || !(cached.blob instanceof Blob))
          throw new Error('نسخه محلی پیوست «' + row.id + '» پیدا نشد؛ از ادامه همگام‌سازی جلوگیری شد تا فایل از بین نرود.');
        var uploaded = await uploadRemote(row.id, pendingField, cached);
        refsMap(row)[pendingField] = uploaded;
        delete row.payloadPending[pendingField];
        changed = true;
      }
      if (row.payloadPending && !Object.keys(row.payloadPending).length) delete row.payloadPending;
    }

    if (changed) {
      if (typeof root._save !== 'function' || root._save() === false)
        throw new Error('ثبت وضعیت فایل‌های بارگذاری‌شده انجام نشد؛ پیوست محلی حفظ شد و همگام‌سازی متوقف ماند.');
    }
    return { status: 'ready', deferred: false, uploaded: changed };
  }

  async function hydrateRecord(fileId, field) {
    if (!validFileId(fileId) || FIELDS.indexOf(field) < 0) throw new Error('شناسه فایل برای بازیابی معتبر نیست.');
    var state = root.ST;
    var record = state && state.data && Array.isArray(state.data.files)
      ? state.data.files.find(function (item) { return item && item.id === fileId; })
      : null;
    if (!record) throw new Error('رکورد فایل موردنظر پیدا نشد.');

    var descriptor = Object.getOwnPropertyDescriptor(record, field);
    if (descriptor && typeof descriptor.value === 'string' && descriptor.value.indexOf('data:') === 0)
      return descriptor.value;

    var cached = await getCached(fileId, field);
    if (!cached || !(cached.blob instanceof Blob)) {
      if (record.payloadPending && record.payloadPending[field])
        throw new Error('فایل در صف انتقال محلی است اما نسخه ذخیره‌شده آن پیدا نشد.');
      if (!record.payloadRefs || !record.payloadRefs[field])
        throw new Error('برای این پیوست هنوز نسخه ابری ثبت نشده است.');
      if (!root.navigator.onLine) throw new Error('برای دریافت این پیوست، اتصال اینترنت لازم است.');
      cached = await downloadRemote(fileId, field);
      await putCached(fileId, field, cached.blob, cached.contentType);
    }
    var dataUrl = await blobToDataUrl(cached.blob);
    hiddenPayload(record, field, dataUrl);
    return dataUrl;
  }

  async function createBackupData(data) {
    var clone = JSON.parse(JSON.stringify(data || {}));
    var rows = Array.isArray(clone.files) ? clone.files : [];
    var originals = root.ST && root.ST.data && Array.isArray(root.ST.data.files) ? root.ST.data.files : [];
    for (var i = 0; i < rows.length; i++) {
      var output = rows[i];
      var original = originals.find(function (item) { return item && item.id === output.id; }) || output;
      for (var f = 0; f < FIELDS.length; f++) {
        var field = FIELDS[f];
        var descriptor = Object.getOwnPropertyDescriptor(original, field);
        if (descriptor && typeof descriptor.value === 'string' && descriptor.value.indexOf('data:') === 0) {
          output[field] = descriptor.value;
          continue;
        }
        var pending = original.payloadPending && original.payloadPending[field];
        var ref = original.payloadRefs && original.payloadRefs[field];
        if (!pending && !ref) continue;
        output[field] = await hydrateRecord(original.id, field);
      }
    }
    return clone;
  }

  async function discardRecordPayload(record) {
    if (!record || !validFileId(record.id)) return;
    await Promise.all(FIELDS.map(function (field) { return removeCached(record.id, field).catch(function () {}); }));
  }

  async function hydrateImageNode(node) {
    var fileId = node.getAttribute('data-bb-file-id');
    var field = node.getAttribute('data-bb-file-field') || 'img';
    if (!fileId || node.getAttribute('data-bb-hydrated') === '1') return;
    if (node.getAttribute('data-bb-loading') === '1') return;
    node.setAttribute('data-bb-loading', '1');
    try {
      var dataUrl = await hydrateRecord(fileId, field);
      if (node.isConnected) {
        node.src = dataUrl;
        node.setAttribute('data-bb-hydrated', '1');
      }
    } catch (_) {
      // Keep the thumbnail placeholder; opening the item will show an actionable error.
    } finally {
      if (node.isConnected) node.removeAttribute('data-bb-loading');
    }
  }

  function scheduleImageScan() {
    if (imageScanQueued || !root.document) return;
    imageScanQueued = true;
    var schedule = root.requestAnimationFrame || function (fn) { return root.setTimeout(fn, 16); };
    schedule(function () {
      imageScanQueued = false;
      root.document.querySelectorAll('img[data-bb-file-id][data-bb-file-field]').forEach(hydrateImageNode);
    });
  }

  function startImageObserver() {
    if (!root.document || !root.MutationObserver || imageObserver) return;
    imageObserver = new MutationObserver(scheduleImageScan);
    imageObserver.observe(root.document.documentElement || root.document, { childList: true, subtree: true });
    scheduleImageScan();
  }

  root.BBFilePayloadStore = {
    adoptNewRecord: adoptNewRecord,
    prepareForSync: prepareForSync,
    hydrateRecord: hydrateRecord,
    createBackupData: createBackupData,
    discardRecordPayload: discardRecordPayload,
    scheduleImageScan: scheduleImageScan
  };

  if (root.document) {
    if (root.document.readyState === 'loading')
      root.document.addEventListener('DOMContentLoaded', startImageObserver, { once: true });
    else startImageObserver();
  }
})(typeof window !== 'undefined' ? window : null);
