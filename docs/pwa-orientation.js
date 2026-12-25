(function(root){
  'use strict';
  if(!root||!root.document)return;
  var doc=root.document,locked=false,pending=false;
  function isInstalledContext(){
    try{
      return !!(root.navigator&&root.navigator.standalone===true)||
        !!(root.matchMedia&&(
          root.matchMedia('(display-mode: standalone)').matches||
          root.matchMedia('(display-mode: fullscreen)').matches
        ));
    }catch(_){return false;}
  }
  function requestPortraitLock(){
    if(locked||pending||doc.visibilityState==='hidden'||!isInstalledContext())return;
    var orientation=root.screen&&root.screen.orientation;
    if(!orientation||typeof orientation.lock!=='function')return;
    pending=true;
    try{
      var result=orientation.lock('portrait-primary');
      if(result&&typeof result.then==='function'){
        result.then(function(){locked=true;},function(){locked=false;}).then(function(){pending=false;},function(){pending=false;});
      }else{
        locked=!!result;
        pending=false;
      }
    }catch(_){pending=false;}
  }
  // Manifest remains the primary preference; the runtime request is a second
  // layer for installed Android PWAs and is retried in a real user gesture.
  requestPortraitLock();
  doc.addEventListener('pointerdown',requestPortraitLock,{capture:true,passive:true});
  doc.addEventListener('touchend',requestPortraitLock,{capture:true,passive:true});
  doc.addEventListener('visibilitychange',function(){if(!doc.hidden)requestPortraitLock();});
})(typeof window!=='undefined'?window:null);
