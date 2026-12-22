(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.BBSyncV3Migration = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  var COLLECTIONS = ['customers','policies','types','rem','views','campaigns','claims','files'];
  var MAPS = ['logos','tint'];
  function clone(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }
  function own(o,k) { return Object.prototype.hasOwnProperty.call(o,k); }
  function put(o,k,v) { Object.defineProperty(o,k,{value:v,enumerable:true,writable:true,configurable:true}); }
  function envelope(value, clock) {
    return { version:{clock:clock,device:'legacy'}, deleted:false, value:clone(value) };
  }
  function deleted(clock) { return { version:{clock:clock,device:'legacy'}, deleted:true }; }
  function assertObject(v, label) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(label+' must be an object.');
  }
  function assertEnvelope(e, label) {
    if (!e || typeof e!=='object' || !e.version || !Number.isSafeInteger(Number(e.version.clock)) ||
        Number(e.version.clock)<1 || typeof e.version.device!=='string' || !e.version.device ||
        (e.deleted!==true && (e.deleted!==false || !own(e,'value')))) {
      throw new Error('Invalid v3 envelope: '+label+'.');
    }
  }
  function toV3(payload) {
    if (!payload || !payload.data || !payload.settings) throw new Error('Legacy payload is incomplete.');
    var data=clone(payload.data), out={meta:{schema:3,sourceSchema:payload.schema||2},records:Object.create(null),order:Object.create(null),settings:Object.create(null),maps:Object.create(null),tombstones:Object.create(null)};
    COLLECTIONS.forEach(function (name) {
      var rows=data[name] == null ? [] : data[name];
      if (!Array.isArray(rows)) throw new Error('Collection '+name+' must be an array.');
      out.records[name]=Object.create(null); out.order[name]=[];
      rows.forEach(function (row) {
        if (!row || typeof row.id!=='string' || !row.id) throw new Error('Record without a stable id in '+name+'.');
        if (own(out.records[name],row.id)) throw new Error('Duplicate record id '+row.id+' in '+name+'.');
        var defaults=name==='customers'?['fields','interactions','notesLog']:(name==='policies'?['fields','installments']:[]);
        defaults.forEach(function(field){
          if(row[field]==null)row[field]=[];
          if(!Array.isArray(row[field]))throw new Error('Record field '+field+' must be an array in '+name+'.');
        });
        var clock=Math.max(1,Math.floor(Number(row._u)||0));
        out.records[name][row.id]=envelope(row,clock);
        out.order[name].push(row.id);
      });
    });
    // Store ordering as versioned nodes, separately from record content.
    COLLECTIONS.forEach(function (name) { out.order[name]=envelope(out.order[name],1); });
    if (Array.isArray(data.order)) out.order.customerOrder=envelope(data.order,1);
    else if (data.order != null) throw new Error('Customer order must be an array.');
    MAPS.forEach(function (name) {
      var map=data[name] == null ? {} : data[name];
      assertObject(map,'Map '+name); out.maps[name]=Object.create(null);
      var mapMeta=(payload.mapMeta||{})[name]||{};
      Object.keys(map).forEach(function (key) { out.maps[name][key]=envelope(map[key],Math.max(1,Math.floor(Number(mapMeta[key])||0))); });
      // Keep deletion clocks for keys that existed in metadata but are absent from the map.
      Object.keys(mapMeta).forEach(function (key) {
        if (!own(map,key)) out.maps[name][key]=deleted(Math.max(1,Math.floor(Number(mapMeta[key])||0)));
      });
    });
    assertObject(payload.settings,'Settings');
    Object.keys(payload.settings).forEach(function (key) { out.settings[key]=envelope(payload.settings[key],Math.max(1,Math.floor(Number((payload.settingsMeta||{})[key])||0))); });
    var tomb=data.tomb||{}; assertObject(tomb,'Tombstones');
    Object.keys(tomb).forEach(function (key) {
      var split=key.indexOf(':');
      if (split<1 || !COLLECTIONS.includes(key.slice(0,split)) || !key.slice(split+1)) throw new Error('Unrecognized tombstone key: '+key);
      var clock=Math.max(1,Math.floor(Number(tomb[key])||0)), collection=key.slice(0,split), recordId=key.slice(split+1);
      out.tombstones[key]=deleted(clock);
      var existing=out.records[collection][recordId];
      if (!existing || existing.deleted || clock>=Number(existing.version.clock)) {
        out.records[collection][recordId]=deleted(clock);
        var collectionOrder=out.order[collection]&&out.order[collection].value; if(Array.isArray(collectionOrder)&&collectionOrder.indexOf(recordId)>=0)out.order[collection].value=collectionOrder.filter(function(id){return id!==recordId;});
        if(collection==='customers'&&out.order.customerOrder)out.order.customerOrder.value=out.order.customerOrder.value.filter(function(id){return id!==recordId;});
      }
    });
    return out;
  }
  function fromV3(v3, template) {
    if (!v3 || !v3.meta || v3.meta.schema!==3) throw new Error('Unsupported v3 migration envelope.');
    var base=template ? clone(template) : {schema:2,data:{},settings:{},settingsMeta:{},mapMeta:{},updatedAt:Date.now()};
    base.data=base.data||{}; base.settings={}; base.settingsMeta={}; base.mapMeta={};
    COLLECTIONS.forEach(function (name) {
      var map=v3.records && v3.records[name] || {}, orderEnvelope=v3.order && v3.order[name];
      assertObject(map,'Records '+name);
      assertEnvelope(orderEnvelope,'order/'+name);
      var order=orderEnvelope.deleted?[]:orderEnvelope.value;
      if(!Array.isArray(order))throw new Error('Invalid order array: '+name+'.');
      var rows=[], seen=Object.create(null);
      order.forEach(function (id) {
        if (!own(map,id) || seen[id]) return;
        var e=map[id]; if (!e || e.deleted!==false || !e.value) return;
        rows.push(clone(e.value)); seen[id]=1;
      });
      Object.keys(map).sort().forEach(function (id) {
        var e=map[id]; assertEnvelope(e,name+'/'+id); if (e.deleted===false && (!e.value || typeof e.value!=='object' || Array.isArray(e.value))) throw new Error('Record value must be an object: '+name+'/'+id+'.'); if (!seen[id] && e.deleted===false) rows.push(clone(e.value));
      });
      base.data[name]=rows;
    });
    var customerOrder=v3.order && v3.order.customerOrder;
    if(customerOrder){assertEnvelope(customerOrder,'order/customerOrder');base.data.order=customerOrder.deleted?[]:clone(customerOrder.value||[]);}else base.data.order=[];
    MAPS.forEach(function (name) {
      var map=v3.maps && v3.maps[name] || {}, out={};
      Object.keys(map).sort().forEach(function (key) { var e=map[key]; assertEnvelope(e,name+'/'+key); if (e.deleted===false) put(out,key,clone(e.value)); });
      base.data[name]=out;
    });
    Object.keys(v3.settings||{}).forEach(function (key) {
      var e=v3.settings[key]; assertEnvelope(e,'settings/'+key); if (e.deleted===false) { put(base.settings,key,clone(e.value)); put(base.settingsMeta,key,Number(e.version&&e.version.clock)||0); }
    });
    base.data.tomb={};
    Object.keys(v3.tombstones||{}).forEach(function (key) {
      var e=v3.tombstones[key]; assertEnvelope(e,'tombstones/'+key); if (e.deleted!==true) throw new Error('A tombstone entry must be deleted: '+key+'.'); base.data.tomb[key]=Number(e.version.clock)||0;
    });
    COLLECTIONS.forEach(function(name){
      Object.keys(v3.records&&v3.records[name]||{}).forEach(function(id){
        var e=v3.records[name][id];
        if(e&&e.deleted===true)base.data.tomb[name+':'+id]=Number(e.version.clock)||0;
      });
    });
    base.mapMeta={logos:{},tint:{}};
    MAPS.forEach(function (name) {
      Object.keys(v3.maps && v3.maps[name] || {}).forEach(function (key) { put(base.mapMeta[name],key,Number(v3.maps[name][key].version&&v3.maps[name][key].version.clock)||0); });
    });
    return base;
  }
  function byteLength(value) {
    var s=JSON.stringify(value);
    if(typeof TextEncoder==='function')return new TextEncoder().encode(s).length;
    return unescape(encodeURIComponent(s)).length;
  }
  function assertMigrationSize(value) {
    var bytes=byteLength(value);
    if(bytes>12000000)throw new Error('Migration snapshot exceeds the 12 MB safety limit; no Firebase write was attempted.');
    return bytes;
  }
  function isObjectNode(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }
  function isOptionalObjectNode(value) {
    // Realtime Database omits empty objects; an absent optional container means it was empty.
    return value == null || isObjectNode(value);
  }
  function isCompleteV3(data) {
    // maps and tombstones can be absent after a Firebase round-trip when they contain no children.
    // The engine normalizes those two containers to empty maps before materializing or tracking.
    return isObjectNode(data) && isObjectNode(data.meta) && data.meta.schema===3 && data.meta.migration==='legacy-v2' &&
      isObjectNode(data.records) && isObjectNode(data.order) && isObjectNode(data.settings) &&
      isOptionalObjectNode(data.maps) && isOptionalObjectNode(data.tombstones);
  }
  function normalizeV3Snapshot(source) {
    if (!isCompleteV3(source)) throw new Error('ساختار نسخه مهاجرت‌شدهٔ ابری کامل نیست؛ هیچ داده‌ای تغییر نکرد.');
    // Realtime Database drops empty object children and empty array-valued properties,
    // including the `value: []` inside a live order envelope. Rebuild only values
    // whose type is fixed by the v3 schema; never guess missing record contents.
    var snapshot=clone(source);
    snapshot.records=snapshot.records||{};
    COLLECTIONS.forEach(function(name){
      if(snapshot.records[name]==null)snapshot.records[name]={};
      assertObject(snapshot.records[name],'Records '+name);
      Object.keys(snapshot.records[name]).forEach(function(id){
        var entry=snapshot.records[name][id];assertEnvelope(entry,'records/'+name+'/'+id);
        if(entry.deleted===false){
          assertObject(entry.value,'Record value '+name+'/'+id);
          var defaults=name==='customers'?['fields','interactions','notesLog']:(name==='policies'?['fields','installments']:[]);
          defaults.forEach(function(field){
            if(entry.value[field]==null)put(entry.value,field,[]);
            if(!Array.isArray(entry.value[field]))throw new Error('فیلد «'+field+'» در رکورد «'+id+'» معتبر نیست؛ مهاجرت متوقف شد.');
          });
        }
      });
    });
    snapshot.order=snapshot.order||{};
    COLLECTIONS.forEach(function(name){
      var entry=snapshot.order[name];
      if(!entry)throw new Error('ترتیب مجموعهٔ «'+name+'» در نسخه ابری موجود نیست؛ مهاجرت متوقف شد.');
      if(entry.deleted===false&&!own(entry,'value'))put(entry,'value',[]);
      assertEnvelope(entry,'order/'+name);
      if(entry.deleted!==true){
        if(!Array.isArray(entry.value))throw new Error('ترتیب مجموعهٔ «'+name+'» در نسخه ابری معتبر نیست.');
      }
    });
    var customerOrder=snapshot.order.customerOrder;
    if(!customerOrder)throw new Error('ترتیب مشتریان در نسخه ابری موجود نیست؛ مهاجرت متوقف شد.');
    if(customerOrder.deleted===false&&!own(customerOrder,'value'))put(customerOrder,'value',[]);
    assertEnvelope(customerOrder,'order/customerOrder');
    if(customerOrder.deleted!==true){
      if(!Array.isArray(customerOrder.value))throw new Error('ترتیب مشتریان در نسخه ابری معتبر نیست.');
    }
    Object.keys(snapshot.settings||{}).forEach(function(key){
      var entry=snapshot.settings[key];
      if(entry&&entry.deleted===false&&!own(entry,'value'))put(entry,'value',null);
      assertEnvelope(entry,'settings/'+key);
    });
    snapshot.maps=snapshot.maps||{};
    MAPS.forEach(function(name){
      if(snapshot.maps[name]==null)snapshot.maps[name]={};
      assertObject(snapshot.maps[name],'Map '+name);
      Object.keys(snapshot.maps[name]).forEach(function(key){
        var entry=snapshot.maps[name][key];
        if(entry&&entry.deleted===false&&!own(entry,'value'))put(entry,'value',null);
        assertEnvelope(entry,'maps/'+name+'/'+key);
      });
    });
    snapshot.tombstones=snapshot.tombstones||{};
    assertObject(snapshot.tombstones,'Tombstones');
    Object.keys(snapshot.tombstones).forEach(function(key){
      var entry=snapshot.tombstones[key];assertEnvelope(entry,'tombstones/'+key);
      if(entry.deleted!==true)throw new Error('نشانگر حذف رکورد «'+key+'» در نسخه ابری معتبر نیست.');
    });
    return snapshot;
  }
  async function seedIfEmpty(legacyPayload, readV3, writeV3) {
    if (typeof readV3!=='function' || typeof writeV3!=='function') throw new Error('Migration read/write adapters are required.');
    var current=await readV3();
    if (current && current.data!==null && current.data!==undefined) {
      if (isCompleteV3(current.data)) return {status:'already-seeded'};
      throw new Error('The v3 path is not empty but has no valid migration marker; refusing to overwrite it.');
    }
    if (!current || !current.etag) throw new Error('A Firebase ETag is required for safe migration.');
    var candidate=toV3(legacyPayload);
    candidate.meta.migration='legacy-v2';
    assertMigrationSize(candidate);
    var written=await writeV3(candidate,current.etag);
    if (written && written.conflict) {
      var raced=await readV3();
      if (raced && isCompleteV3(raced.data)) return {status:'seeded-by-another-device'};
      throw new Error('Migration raced with another writer; v3 was not adopted.');
    }
    if (!written || written.ok===false) throw new Error('The v3 migration write was not confirmed.');
    return {status:'seeded'};
  }
  async function ensureSeeded(readLegacy,readV3,writeV3,rolloutStateHash,validateLegacy,rolloutDevices) {
    if(typeof readLegacy!=='function'||typeof readV3!=='function'||typeof writeV3!=='function')throw new Error('Migration adapters are required.');
    var current=await readV3();
    if(current&&current.data!==null&&current.data!==undefined){
      if(isCompleteV3(current.data))return {status:'already-seeded',snapshot:current.data};
      throw new Error('The v3 path is not empty but has no valid migration marker; refusing to overwrite it.');
    }
    if(!current||!current.etag)throw new Error('A Firebase ETag is required for safe migration.');
    var legacy=await readLegacy();
    if(validateLegacy&&!(await validateLegacy(legacy)))return {status:'legacy-mismatch'};
    var candidate=toV3(legacy);candidate.meta.migration='legacy-v2';if(rolloutStateHash)candidate.meta.rolloutStateHash=String(rolloutStateHash);if(Array.isArray(rolloutDevices))candidate.meta.rolloutDevices=rolloutDevices.slice().sort();assertMigrationSize(candidate);
    var written=await writeV3(candidate,current.etag);
    if(written&&written.conflict){
      var raced=await readV3();
      if(raced&&isCompleteV3(raced.data))return {status:'seeded-by-another-device',snapshot:raced.data};
      throw new Error('Migration raced with another writer; v3 was not adopted.');
    }
    if(!written||written.ok===false)throw new Error('The v3 migration write was not confirmed.');
    return {status:'seeded',snapshot:candidate};
  }
  return {COLLECTIONS:COLLECTIONS.slice(),toV3:toV3,fromV3:fromV3,seedIfEmpty:seedIfEmpty,ensureSeeded:ensureSeeded,isCompleteV3:isCompleteV3,normalizeV3Snapshot:normalizeV3Snapshot,assertMigrationSize:assertMigrationSize};
});
