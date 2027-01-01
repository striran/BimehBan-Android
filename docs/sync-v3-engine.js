(function(root,factory){
  var api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.BBSyncV3Engine=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  var COLLECTIONS=['customers','policies','types','rem','views','campaigns','claims','files'];
  var MAPS=['logos','tint'];
  // Device presentation settings never belong in the shared business-data stream.
  var DEVICE_PRESENTATION_SETTINGS=['theme','accent','font','fsize','tint','currency','viewMode','dash','settingsCollapsed','reminderGrouped','reminderOpen','installmentsOpenByDefault','appMark','last','navOrder','dashOrder'];
  function isDevicePresentationSetting(key){return DEVICE_PRESENTATION_SETTINGS.indexOf(String(key))>=0;}
  function sharedSettings(settings){
    var out={};
    Object.keys(settings||{}).forEach(function(key){if(!isDevicePresentationSetting(key))put(out,key,clone(settings[key]));});
    return out;
  }
  function mergeDeviceSettings(remoteSettings,localSettings){
    var out=clone(remoteSettings||{});
    DEVICE_PRESENTATION_SETTINGS.forEach(function(key){
      if(Object.prototype.hasOwnProperty.call(localSettings||{},key))put(out,key,clone(localSettings[key]));
    });
    return out;
  }
  function filterDeviceSettingsEvent(event){
    var copy=clone(event),path=String(copy&&copy.data&&copy.data.path||'/');
    if(path==='/'||path===''){
      var data=copy&&copy.data?copy.data.data:null;
      if(data&&typeof data==='object'&&!Array.isArray(data)){
        var filtered={};
        Object.keys(data).forEach(function(key){if(!isDevicePresentationSetting(key))put(filtered,key,data[key]);});
        if(!Object.keys(filtered).length)return {ignore:true};
        copy.data.data=filtered;
      }
      return {ignore:false,event:copy};
    }
    var parts=path.split('/').filter(Boolean);
    if(parts.length===1){
      var key;
      try{key=decodeURIComponent(parts[0]);}catch(_){return {ignore:false,event:copy};}
      if(isDevicePresentationSetting(key))return {ignore:true};
    }
    return {ignore:false,event:copy};
  }
  function clone(v){return v==null?v:JSON.parse(JSON.stringify(v));}
  function put(o,k,v){Object.defineProperty(o,k,{value:v,enumerable:true,writable:true,configurable:true});}
  function hash(value){
    if(value&&typeof value==='object'&&!Array.isArray(value)){
      value=clone(value);
      ['fields','interactions','notesLog','installments'].forEach(function(key){
        if(value[key]==null||(Array.isArray(value[key])&&value[key].length===0))delete value[key];
      });
    }
    var s=JSON.stringify(value===undefined?null:value,function(k,v){return k==='_u'?undefined:v;});
    var h=5381;for(var i=0;i<s.length;i++)h=((h<<5)+h+s.charCodeAt(i))|0;
    return h+':'+s.length;
  }
  function ensureMeta(meta){
    meta=clone(meta||{});
    ['records','settings','maps','order'].forEach(function(k){meta[k]=meta[k]||{};});
    meta.conflicts=Array.isArray(meta.conflicts)?meta.conflicts:[];
    // Retire stale synchronized copies/conflicts for device-only preferences.
    DEVICE_PRESENTATION_SETTINGS.forEach(function(key){delete meta.settings[key];});
    meta.conflicts=meta.conflicts.filter(function(item){return !(item&&item.scope==='settings'&&isDevicePresentationSetting(item.id));});
    MAPS.forEach(function(k){meta.maps[k]=meta.maps[k]||{};});
    return meta;
  }
  function addOp(ops,path,envelope){ops.push({path:path,version:clone(envelope.version)});}
  function baseOf(envelope){return envelope&&(envelope.baseVersion||envelope.version);}
  function materializedIds(records,order){
    var out=[],seen=Object.create(null);
    function add(id){var envelope=records&&records[id];if(envelope&&!envelope.deleted&&envelope.value&&!seen[id]){seen[id]=1;out.push(id);}}
    (Array.isArray(order)?order:[]).forEach(add);
    Object.keys(records||{}).sort().forEach(add);
    return out;
  }
  function sameIds(a,b){return a.length===b.length&&a.every(function(id,index){return id===b[index];});}
  function markRemoteCommitted(records,event,core){
    if(!event||!event.data||typeof event.data.path!=='string')return;
    var incoming={},path=event.data.path,data=event.data.data;
    if(path==='/'||path===''){
      if(data&&typeof data==='object'&&!Array.isArray(data))Object.keys(data).forEach(function(key){incoming[key]=data[key];});
    }else{
      var parts=path.split('/').filter(Boolean);
      if(parts.length===1){var key;try{key=decodeURIComponent(parts[0]);}catch(_){return;}incoming[key]=data;}
    }
    Object.keys(incoming).forEach(function(key){
      var current=records&&records[key],remote=incoming[key];
      if(current&&remote&&current.version&&remote.version&&
         Number(current.version.clock)===Number(remote.version.clock)&&
         String(current.version.device)===String(remote.version.device)&&
         core.compare(current,remote)===0)current.baseVersion=clone(current.version);
    });
  }
  function insertRestoredRow(rows,row,knownOrder){
    var position=Array.isArray(knownOrder)?knownOrder.indexOf(row.id):-1,insertAt=-1;
    if(position>=0){
      for(var i=0;i<rows.length;i++){
        var other=rows[i]&&Array.isArray(knownOrder)?knownOrder.indexOf(rows[i].id):-1;
        if(other>=0&&other>position){insertAt=i;break;}
      }
    }
    if(insertAt>=0)rows.splice(insertAt,0,row);else rows.push(row);
  }
  function trackCollection(data,meta,name,clock,ops,authorizedDeletes,restored){
    var old=meta.records[name]||{}, next=Object.create(null), rows=data[name]||[];
    var orderEntry=meta.order&&meta.order[name],knownOrder=orderEntry&&!orderEntry.deleted&&Array.isArray(orderEntry.value)?orderEntry.value:[];
    if(!Array.isArray(rows))throw new Error('Invalid collection '+name+'.');
    rows.forEach(function(row){
      if(!row||typeof row.id!=='string'||!row.id)throw new Error('Record id is missing in '+name+'.');
      if(next[row.id])throw new Error('Duplicate record id '+row.id+' in '+name+'.');
      var previous=old[row.id], h=hash(row), envelope=previous;
      if(!previous||previous.deleted||previous.localHash!==h){
        envelope=clock.next(row,baseOf(previous));
        envelope.localHash=h;
        addOp(ops,'records/'+name+'/'+row.id,envelope);
      }
      next[row.id]=envelope;
    });
    Object.keys(old).forEach(function(id){
      if(next[id])return;
      var previous=old[id];
      if(previous&&!previous.deleted){
        if(authorizedDeletes&&authorizedDeletes[name+'/'+id]===true){
          var gone=clock.remove(baseOf(previous));
          next[id]=gone; addOp(ops,'records/'+name+'/'+id,gone);
        }else{
          if(!previous.value||typeof previous.value!=='object'||Array.isArray(previous.value)||previous.value.id!==id)
            throw new Error('Cannot safely restore the missing '+name+' record '+id+'; its last synchronized copy is invalid.');
          insertRestoredRow(rows,clone(previous.value),knownOrder);
          if(name==='customers'&&Array.isArray(data.order)&&data.order.indexOf(id)<0)data.order.push(id);
          next[id]=previous;
          restored.push({collection:name,id:id});
        }
      }else if(previous)next[id]=previous;
    });
    meta.records[name]=next;
  }
  function trackKeyed(current,previous,path,clock,ops,hashValues){
    current=current||{};previous=previous||{};
    var next=Object.create(null), keys=Object.create(null);
    Object.keys(current).forEach(k=>keys[k]=1);
    Object.keys(previous).forEach(k=>keys[k]=1);
    Object.keys(keys).sort().forEach(function(key){
      var old=previous[key], exists=Object.prototype.hasOwnProperty.call(current,key), value=current[key], envelope=old;
      if(exists){
        var h=hashValues?hash(value):null;
        if(!old||old.deleted||(hashValues&&old.localHash!==h)){
          envelope=clock.next(value,baseOf(old));
          if(hashValues)envelope.localHash=h;
          addOp(ops,path+'/'+key,envelope);
        }
        next[key]=envelope;
      }else if(old&&!old.deleted){
        envelope=clock.remove(baseOf(old));next[key]=envelope;addOp(ops,path+'/'+key,envelope);
      }else if(old)next[key]=old;
    });
    return next;
  }
  function cascadeDeletedCustomerDependents(data,meta,authorizedDeletes,cascaded){
    var customers=meta.records&&meta.records.customers||{},deleted=Object.create(null),seen=Object.create(null),unresolved=Object.create(null);
    (meta.conflicts||[]).forEach(function(conflict){
      if(conflict&&conflict.scope==='records/customers'&&typeof conflict.id==='string')unresolved[conflict.id]=true;
    });
    Object.keys(customers).forEach(function(id){
      var envelope=customers[id];if(envelope&&envelope.deleted===true&&!unresolved[id])deleted[id]=true;
    });
    if(!Object.keys(deleted).length)return;
    function recordCascade(collection,id,customerId){
      var key=collection+'/'+id;if(seen[key])return;seen[key]=true;
      cascaded.push({collection:collection,id:id,customerId:customerId});
    }
    ['policies','rem'].forEach(function(collection){
      var rows=Array.isArray(data[collection])?data[collection]:[];
      data[collection]=rows.filter(function(row){
        if(!row||!deleted[row.customerId])return true;
        if(typeof row.id==='string'&&row.id){
          authorizedDeletes[collection+'/'+row.id]=true;
          recordCascade(collection,row.id,row.customerId);
        }
        return false;
      });
      var records=meta.records&&meta.records[collection]||{};
      Object.keys(records).forEach(function(id){
        var envelope=records[id],value=envelope&&!envelope.deleted?envelope.value:null;
        if(value&&deleted[value.customerId]){
          authorizedDeletes[collection+'/'+id]=true;
          recordCascade(collection,id,value.customerId);
        }
      });
    });
  }
  function trackData(data,metadata,clock,settings,options){
    if(!data||typeof data!=='object'||!clock||typeof clock.next!=='function'||typeof clock.remove!=='function')throw new Error('Data and persistent logical clock are required.');
    options=options||{};
    var authorizedDeletes=Object.create(null),restored=[],cascaded=[],meta=ensureMeta(metadata),ops=[];
    Object.keys(options.authorizedDeletes||{}).forEach(function(key){if(options.authorizedDeletes[key]===true)authorizedDeletes[key]=true;});
    // Track the parent collection first. A committed customer tombstone is the
    // authoritative signal that its dependent policies and customer reminders
    // must not survive as ownerless records on any peer device.
    trackCollection(data,meta,'customers',clock,ops,authorizedDeletes,restored);
    cascadeDeletedCustomerDependents(data,meta,authorizedDeletes,cascaded);
    COLLECTIONS.forEach(function(name){
      if(name!=='customers')trackCollection(data,meta,name,clock,ops,authorizedDeletes,restored);
    });
    meta.settings=trackKeyed(sharedSettings(settings||{}),meta.settings,'settings',clock,ops,true);
    MAPS.forEach(function(name){meta.maps[name]=trackKeyed(data[name]||{},meta.maps[name],'maps/'+name,clock,ops,true);});
    var orders={};
    COLLECTIONS.forEach(function(name){
      var actual=(data[name]||[]).map(function(r){return r.id;}),previous=meta.order[name];
      var explicit=previous&&!previous.deleted&&Array.isArray(previous.value)?previous.value:[];
      // Records missing from the explicit order are deliberately appended by
      // materializeData. Do not mistake that derived append for a user's reorder
      // when a peer's customer record arrives before its separate order event.
      var defaultOrder=materializedIds(meta.records[name],explicit);
      orders[name]=sameIds(actual,defaultOrder)?explicit:actual;
    });
    orders.customerOrder=Array.isArray(data.order)?data.order:[];
    meta.order=trackKeyed(orders,meta.order,'order',clock,ops,true);
    return {meta:meta,operations:ops,restored:restored,cascaded:cascaded};
  }
  function seedMeta(v3){
    if(!v3||!v3.meta||v3.meta.schema!==3)throw new Error('Valid v3 snapshot required.');
    var meta=ensureMeta({records:v3.records,settings:v3.settings,maps:v3.maps,order:v3.order});
    meta.migration=v3.meta.migration||null;
    if(v3.meta.rolloutStateHash)meta.rolloutStateHash=v3.meta.rolloutStateHash;
    if(Array.isArray(v3.meta.rolloutDevices))meta.rolloutDevices=v3.meta.rolloutDevices.slice();
    function annotate(map){
      Object.keys(map||{}).forEach(function(key){var e=map[key];if(e&&!e.deleted)e.localHash=hash(e.value);});
    }
    COLLECTIONS.forEach(function(name){annotate(meta.records[name]);});
    annotate(meta.settings);
    MAPS.forEach(function(name){annotate(meta.maps[name]);});
    annotate(meta.order);
    return meta;
  }
  // Retire only a saved conflict that has been superseded by a strictly newer
  // revision whose business content matches one of the two explicitly reviewed
  // sides. Keep conflicts when the newer record contains different content.
  function pruneSupersededRecordConflicts(meta,collection,records,core){
    var scope='records/'+collection,removed=[];
    meta.conflicts=meta.conflicts.filter(function(conflict){
      if(!conflict||conflict.scope!==scope||!conflict.local||!conflict.remote)return true;
      var current=records&&records[conflict.id];
      if(!core.validEnvelope(current)||!core.validEnvelope(conflict.local)||!core.validEnvelope(conflict.remote))return true;
      var priorClock=Math.max(Number(conflict.local.version.clock)||0,Number(conflict.remote.version.clock)||0);
      if((Number(current.version.clock)||0)<=priorClock)return true;
      if(!core.sameContent(current,conflict.local)&&!core.sameContent(current,conflict.remote))return true;
      removed.push({scope:scope,id:String(conflict.id)});
      return false;
    });
    return removed;
  }
  function applyRemoteCollectionEvent(metadata,collection,event,core,eventApplier,outbox){
    if(COLLECTIONS.indexOf(collection)<0)throw new Error('Unknown record collection.');
    if(!eventApplier||typeof eventApplier.applyCollectionEvent!=='function')throw new Error('Stream event applier is required.');
    var meta=ensureMeta(metadata), current=meta.records[collection]||{};
    var result=eventApplier.applyCollectionEvent(current,event,core);
    var records=result.records;
    markRemoteCommitted(records,event,core);
    Object.keys(records).forEach(function(id){var e=records[id];if(e&&!e.deleted)e.localHash=hash(e.value);});
    meta.records[collection]=records;
    var operations=[];
    Object.keys(result.toRemote||{}).forEach(function(id){
      var e=result.toRemote[id], op={path:'records/'+collection+'/'+id,version:clone(e.version)};
      operations.push(op);if(outbox)outbox.enqueue(op.path,op.version);
    });
    (result.conflicts||[]).forEach(function(conflict){
      var scope='records/'+collection, item={scope:scope,collection:collection,id:conflict.id,local:conflict.local,remote:conflict.remote,baseVersion:conflict.baseVersion};
      var key=scope+':'+conflict.id+':'+conflict.local.version.clock+':'+conflict.local.version.device+':'+conflict.remote.version.clock+':'+conflict.remote.version.device;
      if(!meta.conflicts.some(function(x){return x.key===key;})){item.key=key;meta.conflicts.push(item);}
    });
    pruneSupersededRecordConflicts(meta,collection,records,core);
    return {meta:meta,operations:operations,conflicts:result.conflicts||[],remoteApplied:Object.keys(result.toLocal||{}).length>0};
  }
  function applyRemoteKeyedEvent(metadata,scope,event,core,keyedEvents,outbox){
    if(!['settings','order','maps/logos','maps/tint'].includes(scope))throw new Error('Unknown keyed sync scope.');
    if(!keyedEvents||typeof keyedEvents.apply!=='function')throw new Error('Keyed event applier is required.');
    var meta=ensureMeta(metadata), bucket;
    if(scope==='settings'){
      var filtered=filterDeviceSettingsEvent(event);
      if(filtered.ignore)return {meta:meta,operations:[],conflicts:[],remoteApplied:false};
      event=filtered.event;
      bucket=meta.settings;
    }
    else if(scope==='order')bucket=meta.order;
    else {var mapName=scope.split('/')[1];meta.maps[mapName]=meta.maps[mapName]||Object.create(null);bucket=meta.maps[mapName];}
    var result=keyedEvents.apply(bucket,event,core), records=result.records;
    markRemoteCommitted(records,event,core);
    Object.keys(records).forEach(function(key){var e=records[key];if(e&&!e.deleted)e.localHash=hash(e.value);});
    if(scope==='settings')meta.settings=records;
    else if(scope==='order')meta.order=records;
    else meta.maps[scope.split('/')[1]]=records;
    var operations=[];
    Object.keys(result.toRemote||{}).forEach(function(key){
      var e=result.toRemote[key],op={path:scope+'/'+key,version:clone(e.version)};
      operations.push(op);if(outbox)outbox.enqueue(op.path,op.version);
    });
    (result.conflicts||[]).forEach(function(conflict){
      var item={scope:scope,id:conflict.id,local:conflict.local,remote:conflict.remote,baseVersion:conflict.baseVersion};
      var key=scope+':'+conflict.id+':'+conflict.local.version.clock+':'+conflict.local.version.device+':'+conflict.remote.version.clock+':'+conflict.remote.version.device;
      if(!meta.conflicts.some(function(x){return x.key===key;})){item.key=key;meta.conflicts.push(item);}
    });
    return {meta:meta,operations:operations,conflicts:result.conflicts||[],remoteApplied:Object.keys(result.toLocal||{}).length>0};
  }
  function resolveConflict(metadata,conflictKey,choice,device,core,outbox){
    var meta=ensureMeta(metadata), index=meta.conflicts.findIndex(function(x){return x.key===conflictKey;});
    if(index<0)throw new Error('Conflict not found.');
    var conflict=meta.conflicts[index], envelope=core.resolveConflict(conflict,choice,device);
    if(choice==='remote')envelope.baseVersion=clone(envelope.version);
    envelope.localHash=envelope.deleted?null:hash(envelope.value);
    var bucket, operation=null, path=conflict.scope+'/'+conflict.id;
    if(conflict.scope.indexOf('records/')===0){
      var collection=conflict.scope.slice(8);meta.records[collection]=meta.records[collection]||Object.create(null);bucket=meta.records[collection];
    }else if(conflict.scope==='settings')bucket=meta.settings;
    else if(conflict.scope==='order')bucket=meta.order;
    else if(conflict.scope==='maps/logos'||conflict.scope==='maps/tint'){var mapName=conflict.scope.split('/')[1];meta.maps[mapName]=meta.maps[mapName]||Object.create(null);bucket=meta.maps[mapName];}
    else throw new Error('Unknown conflict scope.');
    put(bucket,conflict.id,envelope);
    if(choice==='local'){operation={path:path,version:clone(envelope.version)};if(outbox)outbox.enqueue(path,envelope.version);}
    else if(outbox)outbox.remove(path,conflict.local.version);
    meta.conflicts.splice(index,1);
    return {meta:meta,envelope:envelope,operation:operation};
  }
  function reconcileEquivalentConflicts(metadata,device,core,outbox){
    if(!core||typeof core.sameContent!=='function'||typeof core.compare!=='function')
      throw new Error('Sync core content comparison is required.');
    var meta=ensureMeta(metadata),superseded=[],pending,resolved=[],operations=[],remoteApplied=false;
    COLLECTIONS.forEach(function(name){superseded=superseded.concat(pruneSupersededRecordConflicts(meta,name,meta.records[name],core));});
    pending=meta.conflicts.slice();
    pending.forEach(function(conflict){
      if(!conflict||!conflict.local||!conflict.remote||!core.sameContent(conflict.local,conflict.remote))return;
      var choice=core.compare(conflict.local,conflict.remote)>=0?'local':'remote';
      var key=conflict.key;
      if(!key)return;
      var result=resolveConflict(meta,key,choice,device,core,outbox||null);
      meta=result.meta;
      if(result.operation)operations.push(result.operation);
      if(choice==='remote')remoteApplied=true;
      resolved.push({scope:conflict.scope,id:conflict.id,choice:choice});
    });
    return {meta:meta,resolved:resolved,operations:operations,remoteApplied:remoteApplied,superseded:superseded};
  }
  function resolveOperation(metadata,operation){
    var meta=metadata||{},parts=String(operation&&operation.path||'').split('/');
    if(parts[0]==='records'&&parts.length===3)return clone(meta.records&&meta.records[parts[1]]&&meta.records[parts[1]][parts[2]]||null);
    if(parts[0]==='settings'&&parts.length===2)return clone(meta.settings&&meta.settings[parts[1]]||null);
    if(parts[0]==='maps'&&parts.length===3)return clone(meta.maps&&meta.maps[parts[1]]&&meta.maps[parts[1]][parts[2]]||null);
    if(parts[0]==='order'&&parts.length===2)return clone(meta.order&&meta.order[parts[1]]||null);
    throw new Error('Unknown outbox operation path.');
  }
  function acknowledge(metadata,operation,envelope){
    var meta=ensureMeta(metadata), current=resolveOperation(meta,operation);
    if(!current||!current.version||!envelope||!envelope.version||
       Number(current.version.clock)!==Number(envelope.version.clock)||String(current.version.device)!==String(envelope.version.device))return meta;
    current.baseVersion=clone(current.version);
    var parts=operation.path.split('/');
    if(parts[0]==='records')put(meta.records[parts[1]],parts[2],current);
    else if(parts[0]==='settings')put(meta.settings,parts[1],current);
    else if(parts[0]==='maps')put(meta.maps[parts[1]],parts[2],current);
    else if(parts[0]==='order')put(meta.order,parts[1],current);
    return meta;
  }
  function applyRemoteV3Event(metadata,event,core,eventApplier,keyedEvents,outbox){
    if(!event||!event.data||typeof event.data.path!=='string')throw new Error('Invalid v3 stream event.');
    var meta=ensureMeta(metadata),path=event.data.path,parts=path.split('/').filter(Boolean),data=event.data.data;
    var operations=[],conflicts=[],remoteApplied=false;
    function collect(result){meta=result.meta;operations=operations.concat(result.operations||[]);conflicts=conflicts.concat(result.conflicts||[]);remoteApplied=remoteApplied||!!result.remoteApplied;}
    function collection(name,inner){
      if(COLLECTIONS.indexOf(name)<0)throw new Error('Unknown collection in v3 event.');
      collect(applyRemoteCollectionEvent(meta,name,inner,core,eventApplier,outbox));
    }
    function keyed(scope,inner){collect(applyRemoteKeyedEvent(meta,scope,inner,core,keyedEvents,outbox));}
    function allCollections(obj,mode){
      obj=obj&&typeof obj==='object'?obj:{};
      COLLECTIONS.forEach(function(name){
        if(mode==='put'||Object.prototype.hasOwnProperty.call(obj,name))
          collection(name,{event:event.event,data:{path:'/',data:Object.prototype.hasOwnProperty.call(obj,name)?obj[name]:null}});
      });
    }
    function allMaps(obj,mode){
      obj=obj&&typeof obj==='object'?obj:{};
      ['logos','tint'].forEach(function(name){
        if(mode==='put'||Object.prototype.hasOwnProperty.call(obj,name))
          keyed('maps/'+name,{event:event.event,data:{path:'/',data:Object.prototype.hasOwnProperty.call(obj,name)?obj[name]:null}});
      });
    }
    if(!parts.length){
      if(data===null){
        if(event.event==='put'){
          allCollections({},'put');keyed('settings',{event:'put',data:{path:'/',data:null}});
          allMaps({},'put');keyed('order',{event:'put',data:{path:'/',data:null}});
        }
      }else{
        if(!data||typeof data!=='object'||Array.isArray(data))throw new Error('V3 root event must contain an object or null.');
        allCollections(data.records,event.event==='put'?'put':'patch');
        if(event.event==='put'||Object.prototype.hasOwnProperty.call(data,'settings'))keyed('settings',{event:event.event,data:{path:'/',data:data.settings||null}});
        allMaps(data.maps,event.event==='put'?'put':'patch');
        if(event.event==='put'||Object.prototype.hasOwnProperty.call(data,'order'))keyed('order',{event:event.event,data:{path:'/',data:data.order||null}});
      }
    }else if(parts[0]==='records'){
      if(parts.length===1)allCollections(data,event.event==='put'?'put':'patch');
      else if(parts.length===2)collection(parts[1],{event:event.event,data:{path:'/',data:data}});
      else if(parts.length===3)collection(parts[1],{event:event.event,data:{path:'/'+parts[2],data:data}});
      else throw new Error('Nested record field patches are not supported.');
    }else if(parts[0]==='settings'){
      if(parts.length===1)keyed('settings',{event:event.event,data:{path:'/',data:data}});
      else if(parts.length===2)keyed('settings',{event:event.event,data:{path:'/'+parts[1],data:data}});
      else throw new Error('Nested settings patches are not supported.');
    }else if(parts[0]==='maps'){
      if(parts.length===1)allMaps(data,event.event==='put'?'put':'patch');
      else if(parts.length===2)keyed('maps/'+parts[1],{event:event.event,data:{path:'/',data:data}});
      else if(parts.length===3)keyed('maps/'+parts[1],{event:event.event,data:{path:'/'+parts[2],data:data}});
      else throw new Error('Nested map patches are not supported.');
    }else if(parts[0]==='order'){
      if(parts.length===1)keyed('order',{event:event.event,data:{path:'/',data:data}});
      else if(parts.length===2)keyed('order',{event:event.event,data:{path:'/'+parts[1],data:data}});
      else throw new Error('Nested order patches are not supported.');
    }else if(parts[0]==='meta'){
      return {meta:meta,operations:[],conflicts:[],remoteApplied:false};
    }else throw new Error('Unknown v3 stream path.');
    return {meta:meta,operations:operations,conflicts:conflicts,remoteApplied:remoteApplied};
  }
  function pendingOperations(metadata,deviceId){
    if(typeof deviceId!=='string'||!deviceId)throw new Error('A stable device id is required to recover pending operations.');
    var meta=ensureMeta(metadata),out=[];
    function add(path,envelope){
      if(!envelope||!envelope.version||String(envelope.version.device)!==deviceId)return;
      var base=envelope.baseVersion;
      var acknowledged=!!base&&Number(base.clock)===Number(envelope.version.clock)&&String(base.device)===String(envelope.version.device);
      if(!acknowledged)out.push({path:path,version:clone(envelope.version)});
    }
    COLLECTIONS.forEach(function(name){
      Object.keys(meta.records[name]||{}).forEach(function(id){add('records/'+name+'/'+id,meta.records[name][id]);});
    });
    Object.keys(meta.settings||{}).forEach(function(key){add('settings/'+key,meta.settings[key]);});
    MAPS.forEach(function(name){
      Object.keys(meta.maps[name]||{}).forEach(function(key){add('maps/'+name+'/'+key,meta.maps[name][key]);});
    });
    Object.keys(meta.order||{}).forEach(function(key){add('order/'+key,meta.order[key]);});
    out.sort(function(a,b){
      var delta=Number(a.version.clock)-Number(b.version.clock);
      return delta||(a.path<b.path?-1:a.path>b.path?1:0);
    });
    return out;
  }
  function maxClocks(metadata){
    var meta=metadata||{},out=Object.create(null);
    function scan(map){Object.keys(map||{}).forEach(function(k){var e=map[k],v=e&&e.version;if(v&&typeof v.device==='string')out[v.device]=Math.max(Number(out[v.device])||0,Number(v.clock)||0);});}
    COLLECTIONS.forEach(function(name){scan(meta.records&&meta.records[name]);});
    scan(meta.settings);scan(meta.order);
    Object.keys(meta.maps||{}).forEach(function(name){scan(meta.maps[name]);});
    return out;
  }
  function materializeData(meta,core){
    if(!core||typeof core.materialize!=='function')throw new Error('Sync core is required.');
    meta=ensureMeta(meta);
    var data={},settings={};
    COLLECTIONS.forEach(function(name){data[name]=core.materialize(meta.records&&meta.records[name]||{},meta.order&&meta.order[name]&&meta.order[name].value||[]);});
    MAPS.forEach(function(name){
      data[name]={};Object.keys(meta.maps&&meta.maps[name]||{}).forEach(function(key){var e=meta.maps[name][key];if(e&&!e.deleted)put(data[name],key,clone(e.value));});
    });
    Object.keys(meta.settings||{}).forEach(function(key){var e=meta.settings[key];if(e&&!e.deleted)put(settings,key,clone(e.value));});
    var custom=meta.order&&meta.order.customerOrder;
    data.order=custom&&!custom.deleted?clone(custom.value):[];
    data.tomb={};
    COLLECTIONS.forEach(function(name){Object.keys(meta.records&&meta.records[name]||{}).forEach(function(id){
      var e=meta.records[name][id];if(e&&e.deleted)put(data.tomb,name+':'+id,Number(e.version.clock)||0);
    });});
    return {data:data,settings:settings};
  }
  return {COLLECTIONS:COLLECTIONS.slice(),MAPS:MAPS.slice(),DEVICE_PRESENTATION_SETTINGS:DEVICE_PRESENTATION_SETTINGS.slice(),isDevicePresentationSetting:isDevicePresentationSetting,sharedSettings:sharedSettings,mergeDeviceSettings:mergeDeviceSettings,hash:hash,trackData:trackData,pendingOperations:pendingOperations,seedMeta:seedMeta,materializeData:materializeData,applyRemoteCollectionEvent:applyRemoteCollectionEvent,resolveConflict:resolveConflict,reconcileEquivalentConflicts:reconcileEquivalentConflicts,resolveOperation:resolveOperation,acknowledge:acknowledge,applyRemoteKeyedEvent:applyRemoteKeyedEvent,applyRemoteV3Event:applyRemoteV3Event,maxClocks:maxClocks};
});
