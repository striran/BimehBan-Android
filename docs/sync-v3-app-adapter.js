(function(root,factory){
  var api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.BBSyncV3AppAdapter=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  function clone(value){return value==null?value:JSON.parse(JSON.stringify(value));}
  function createAppAdapter(options){
    options=options||{};
    var required=['getState','setState','migrate','rebuildTracking','rawSave','applyUi'];
    required.forEach(function(name){if(typeof options[name]!=='function')throw new Error('App adapter callback is required: '+name);});
    var applying=false;
    function getLocalState(){
      var state=options.getState();
      if(!state||!state.data||typeof state.data!=='object'||!state.settings||typeof state.settings!=='object')
        throw new Error('The local app state is incomplete; no sync snapshot was produced.');
      return clone({data:state.data,settings:state.settings});
    }
    function validateIncoming(state){
      if(!state||!state.data||typeof state.data!=='object'||Array.isArray(state.data)||!state.settings||typeof state.settings!=='object'||Array.isArray(state.settings))
        throw new Error('The remote app state is incomplete; local data was not changed.');
      var expected=['customers','policies','types','rem','views','campaigns','claims','files'];
      expected.forEach(function(name){if(!Array.isArray(state.data[name]))throw new Error('Remote collection is invalid: '+name+'.');});
      ['logos','tint','tomb'].forEach(function(name){if(!state.data[name]||typeof state.data[name]!=='object'||Array.isArray(state.data[name]))throw new Error('Remote map is invalid: '+name+'.');});
      if(!Array.isArray(state.data.order))throw new Error('Remote customer order is invalid.');
      expected.forEach(function(name){
        var ids=Object.create(null);
        state.data[name].forEach(function(row){if(!row||typeof row.id!=='string'||!row.id||ids[row.id])throw new Error('Remote record id is missing or duplicated in '+name+'.');ids[row.id]=1;});
      });
      return true;
    }
    function applyRemoteState(state,changeContext){
      validateIncoming(state);
      if(applying)throw new Error('A remote state application is already in progress.');
      var previous=getLocalState(),error=null;
      applying=true;
      try{
        options.setState(clone({data:state.data,settings:state.settings}),changeContext);
        options.migrate();
        options.rebuildTracking();
        options.rawSave();
        options.applyUi(changeContext);
      }catch(err){
        error=err;
        try{
          options.setState(previous,changeContext);
          options.migrate();
          options.rebuildTracking();
          options.rawSave();
          options.applyUi(changeContext);
        }catch(rollbackError){
          var fatal=new Error('Remote apply failed and local rollback also failed: '+rollbackError.message);
          fatal.cause=err;throw fatal;
        }
        throw error;
      }finally{applying=false;}
      return {ok:true};
    }
    return {getLocalState:getLocalState,applyRemoteState:applyRemoteState,isApplying:function(){return applying;},validateIncoming:validateIncoming};
  }
  return {createAppAdapter:createAppAdapter};
});
