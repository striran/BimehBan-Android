(function(root,factory){
  var api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.BBSyncV3Rollout=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  function createRollout(transport,expectedDevices,rootPath){
    if(!transport||typeof transport.request!=='function')throw new Error('Firebase transport is required.');
    var expected=Math.max(1,Math.floor(Number(expectedDevices)||3)),root=String(rootPath||'v3Ready/devices').replace(/^\/+|\/+$/g,'');
    function devicePath(id){if(typeof id!=='string'||!/^[a-f0-9]{32}$/.test(id))throw new Error('Invalid device id.');return root+'/'+id;}
    async function update(id,mutate){
      var path=devicePath(id);
      for(var attempt=0;attempt<3;attempt++){
        var current=await transport.request(path,'GET');
        if(!current||!current.etag)throw new Error('Readiness ETag is unavailable.');
        var value=mutate(current.data&&typeof current.data==='object'?current.data:{});
        var result=await transport.request(path,'PUT',value,current.etag);
        if(result&&!result.conflict)return value;
      }
      throw new Error('Readiness update conflicted repeatedly; no rollout state was changed.');
    }
    function registerReady(id,appVersion,stateHash){
      return update(id,function(old){return Object.assign({},old,{ready:true,paused:old.paused===true,appVersion:String(appVersion||'v3'),stateHash:String(stateHash||''),updatedAt:Date.now()});});
    }
    function setPaused(id,paused,stateHash){
      return update(id,function(old){
        if(old.ready!==true)throw new Error('This device has not registered as v3-ready.');
        return Object.assign({},old,{paused:!!paused,stateHash:stateHash==null?String(old.stateHash||''):String(stateHash),updatedAt:Date.now()});
      });
    }
    async function status(){
      var result=await transport.request(root,'GET'),devices=result&&result.data&&typeof result.data==='object'?result.data:{};
      var ids=Object.keys(devices).filter(function(id){return devices[id]&&devices[id].ready===true;});
      var paused=ids.filter(function(id){return devices[id].paused===true;}),hashes=Object.keys(ids.reduce(function(a,id){a[String(devices[id].stateHash||'')]=1;return a;},{})),versions=Object.keys(ids.reduce(function(a,id){a[String(devices[id].appVersion||'')]=1;return a;},{}));
      return {expected:expected,readyCount:ids.length,pausedCount:paused.length,readyIds:ids,pausedIds:paused,stateHashCount:hashes.length,appVersionCount:versions.length,commonStateHash:hashes.length===1&&hashes[0]!==''?hashes[0]:null,
        devices:ids.reduce(function(out,id){out[id]={appVersion:String(devices[id].appVersion||''),stateHash:String(devices[id].stateHash||''),paused:devices[id].paused===true};return out;},{}),
        canMigrate:ids.length===expected&&paused.length===expected&&hashes.length===1&&hashes[0]!==''&&versions.length===1};
    }
    return {registerReady:registerReady,setPaused:setPaused,status:status,devicePath:devicePath};
  }
  return {createRollout:createRollout};
});
