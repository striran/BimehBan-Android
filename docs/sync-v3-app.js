(function(root){
  'use strict';
  var FB=root.FB,XS=root.XS,ST=root.ST;
  var fbConfig=root.fbConfig,fbGetToken=root.fbGetToken,fbAuthSaved=root.fbAuthSaved;
  var xl=root.xl,xs=root.xs,xstat=root.xstat,toast=root.toast,bbTrafficAdd=root.bbTrafficAdd;
  var emptyD=root.emptyD,defS=root.defS,migrate=root.migrate,xrebuild=root.xrebuild,_save=root._save,apply=root.apply,xrender=root.xrender,render=root.render;
  var fbSync=root.fbSync,fbInitialConnectSync=root.fbInitialConnectSync,fbConnect=root.fbConnect,fbDisconnect=root.fbDisconnect;
  var fbApplyPayloadToDevice=root.fbApplyPayloadToDevice,fbReplaceCloudFromFile=root.fbReplaceCloudFromFile,save=root.save,xsync=root.xsync;
  if(!FB||!ST||typeof fbSync!=='function'||typeof save!=='function')throw new Error('The main SPA sync bridge is unavailable.');
  var V3={bootstrap:null,session:null,clock:null,meta:null,metaStore:null,metaStorePromise:null,runtimePromise:null,outbox:null,sender:null,shared:null,transport:null,rollout:null,applying:false,appAdapter:null,uiBeforeRemoteSnapshot:null,uiRefreshTimer:null};
  root.BB_SYNC_V3=V3;
  function status(message){if(typeof xstat==='function')xstat(message);var el=document.getElementById('bbv3status');if(el)el.textContent=message;renderConflicts();}
  function syncPerfNow(){return root.performance&&typeof root.performance.now==='function'?root.performance.now():Date.now();}
  function syncPerfStart(){var diag=root.BBPerfDiag;return diag&&diag.active&&typeof diag.recordSyncPhase==='function'?syncPerfNow():null;}
  function syncPerfEnd(name,started){if(started===null||started===undefined)return;var diag=root.BBPerfDiag;if(!diag||typeof diag.recordSyncPhase!=='function')return;try{diag.recordSyncPhase(name,Math.max(0,syncPerfNow()-started));}catch(_){}}
  function uiRefreshFingerprint(value){
    var serialized;
    try{
      serialized=JSON.stringify(value==null?null:value,function(key,item){
        if(key&&(
          key==='_u'||
          /^_(?:sync|revision|rev|clock|meta|device)/i.test(key)||
          /^(?:syncUpdatedAt|syncRevision|syncVersion|syncDevice|syncEtag|syncHash)$/i.test(key)
        ))return undefined;
        // Hash large inline media instead of copying the entire base64 payload into
        // a comparison string; changes to a file/image must still change the fingerprint.
        if(typeof item==='string'&&item.length>4096){
          var longHash=2166136261;
          for(var i=0;i<item.length;i++){longHash^=item.charCodeAt(i);longHash=Math.imul(longHash,16777619);}
          return '__bb_large_text__:'+item.length+':'+(longHash>>>0);
        }
        return item;
      })||'';
    }catch(error){return 'unavailable:'+String(error&&error.message||error);}
    var hash=2166136261;
    for(var j=0;j<serialized.length;j++){hash^=serialized.charCodeAt(j);hash=Math.imul(hash,16777619);}
    return serialized.length+':'+(hash>>>0).toString(16);
  }
  function uiRemotePathTarget(data,settings,path){
    var parts=String(path||'').split('/').filter(Boolean);
    if(!parts.length)return {supported:false};
    try{parts=parts.map(function(part){return decodeURIComponent(part);});}catch(_){return {supported:false};}
    if(parts[0]==='records'){
      var collection=parts[1];
      if(!collection||!Array.isArray(data&&data[collection]))return {supported:false};
      if(parts.length===2)return {supported:true,kind:'data',value:data[collection]};
      if(parts.length===3){
        var id=parts[2],rows=data[collection],row=null;
        for(var i=0;i<rows.length;i++)if(rows[i]&&rows[i].id===id){row=rows[i];break;}
        return {supported:true,kind:'data',value:row};
      }
    }
    if(parts[0]==='settings'){
      if(parts.length===1)return {supported:true,kind:'settings',value:settings||{}};
      if(parts.length===2){
        var settingKey=parts[1];
        return {supported:true,kind:'settings',value:Object.prototype.hasOwnProperty.call(settings||{},settingKey)?settings[settingKey]:undefined};
      }
    }
    if(parts[0]==='order'&&parts.length===2){
      var orderKey=parts[1];
      if(orderKey==='customerOrder')return {supported:true,kind:'data',value:data&&data.order||[]};
      if(Array.isArray(data&&data[orderKey]))
        return {supported:true,kind:'data',value:data[orderKey].map(function(row){return row&&row.id;})};
    }
    if(parts[0]==='maps'&&parts.length>=2){
      var mapName=parts[1],map=data&&data[mapName];
      if(!map||typeof map!=='object'||Array.isArray(map))return {supported:false};
      if(parts.length===2)return {supported:true,kind:'data',value:map};
      if(parts.length===3){
        var mapKey=parts[2];
        return {supported:true,kind:'data',value:Object.prototype.hasOwnProperty.call(map,mapKey)?map[mapKey]:undefined};
      }
    }
    return {supported:false};
  }
  function remoteUiStateChanged(beforeData,beforeSettings,nextData,nextSettings,path){
    if(path){
      var beforeTarget=uiRemotePathTarget(beforeData,beforeSettings,path);
      var nextTarget=uiRemotePathTarget(nextData,nextSettings,path);
      if(beforeTarget.supported&&nextTarget.supported&&beforeTarget.kind===nextTarget.kind)
        return uiRefreshFingerprint(beforeTarget.value)!==uiRefreshFingerprint(nextTarget.value);
    }
    return uiRefreshFingerprint(beforeData)!==uiRefreshFingerprint(nextData)||
      uiRefreshFingerprint(beforeSettings)!==uiRefreshFingerprint(nextSettings);
  }
  function scheduleRemoteUiRefresh(){
    if(V3.uiRefreshTimer!==null)root.clearTimeout(V3.uiRefreshTimer);
    V3.uiRefreshTimer=root.setTimeout(function(){
      V3.uiRefreshTimer=null;
      // Do not replace a settings form while the user is working in it.
      if(document.getElementById('xset'))return;
      if(typeof root.bbSyncRefreshCustomerUi==='function')root.bbSyncRefreshCustomerUi();
      else if(typeof xrender==='function')xrender();
      else if(typeof render==='function')render();
    },250);
  }
  if(root.__BB_TEST_MODE__===true){
    root.__BB_TEST_UI_REFRESH_FINGERPRINT__=uiRefreshFingerprint;
    root.__BB_TEST_REMOTE_UI_STATE_CHANGED__=remoteUiStateChanged;
    root.__BB_TEST_UI_REMOTE_PATH_TARGET__=uiRemotePathTarget;
    root.__BB_TEST_QUEUE_REMOTE_UI_REFRESH__=scheduleRemoteUiRefresh;
  }
  function renderConflicts(){
    var host=document.getElementById('bbv3conflicts');if(!host)return;
    var meta=V3.meta||{},items=Array.isArray(meta.conflicts)?meta.conflicts:[];
    // Status updates are frequent while the incremental session is running.
    // Rebuilding an unchanged conflict panel on every status update destroys
    // the user's text selection and makes the review area visibly flicker.
    // Keep the existing DOM (and its scroll/focus state) until the conflict
    // data itself changes. A newly-created host has no signature and renders
    // normally, even when it contains the same conflicts as a previous host.
    var signature;
    try{signature=JSON.stringify(items);}catch(_){signature='unserializable:'+items.length;}
    if(host.getAttribute('data-bbv3-conflict-signature')===signature)return;
    host.setAttribute('data-bbv3-conflict-signature',signature);
    host.textContent='';host.hidden=!items.length;if(!items.length)return;
    var heading=document.createElement('div');heading.textContent='تعارض‌هایی که نیاز به انتخاب شما دارند ('+items.length+')';
    heading.style.cssText='font-size:.8rem;font-weight:800;margin:10px 0 7px;color:var(--wnT)';host.appendChild(heading);
    function reportValue(value){
      if(value===undefined)return 'وجود ندارد';
      if(value===null)return 'null';
      if(typeof value==='object'){try{return JSON.stringify(value).slice(0,320);}catch(_){return '[مقدار غیرقابل نمایش]';}}
      return String(value).slice(0,320);
    }
    function sensitiveField(key){
      return /(phone|mobile|tel|address|postal|zip|national|meli|email|bank|account|card|iban|sheba|passport|birth|dob|plate|pelak|vin|note|notes|memo|comment|description|free.?text|fields|interactions|installments|number|تلفن|موبایل|نشانی|آدرس|یادداشت|توضیحات|کد.?ملی|شماره.?کارت|حساب.?بانک)/i.test(String(key));
    }
    function conflictFullText(item,index){
      var local=item.local||{},remote=item.remote||{},lv=local.value&&typeof local.value==='object'?local.value:{},rv=remote.value&&typeof remote.value==='object'?remote.value:{};
      var keys=Object.keys(lv).concat(Object.keys(rv)).filter(function(key,i,list){return list.indexOf(key)===i&&!/(^img$|image|photo|signature|base64|attachment)/i.test(key);}).sort();
      var lines=[
        'تعارض '+(index+1),
        'رکورد: '+String((lv.name||lv.fullName||lv.title||rv.name||rv.fullName||rv.title||item.id)||'—'),
        'مسیر: '+String(item.scope||'—'),
        'شناسه رکورد: '+String(item.id||'—'),
        'نسخه این دستگاه: '+String(local.version&&local.version.clock||'—')+' | دستگاه: '+String(local.version&&local.version.device||'—'),
        'نسخه دستگاه دیگر: '+String(remote.version&&remote.version.clock||'—')+' | دستگاه: '+String(remote.version&&remote.version.device||'—'),
        'مبنای نسخه: '+reportValue(item.baseVersion||local.baseVersion||remote.baseVersion||null),
        'اختلاف فیلدها:'
      ];
      if(local.deleted||remote.deleted){
        lines.push('وضعیت حذف: این دستگاه='+(local.deleted?'حذف':'موجود')+'؛ دستگاه دیگر='+(remote.deleted?'حذف':'موجود'));
      }
      keys.forEach(function(key){
        var hasLocal=Object.prototype.hasOwnProperty.call(lv,key),hasRemote=Object.prototype.hasOwnProperty.call(rv,key);
        var same=hasLocal===hasRemote&&reportValue(lv[key])===reportValue(rv[key]);
        var label=key+': '+(same?'یکسان':'متفاوت');
        if(sensitiveField(key)){label+='؛ مقدارها برای حفظ حریم خصوصی پنهان شدند.';}
        else if(!same){label+='؛ این دستگاه=['+(hasLocal?reportValue(lv[key]):'وجود ندارد')+']؛ دستگاه دیگر=['+(hasRemote?reportValue(rv[key]):'وجود ندارد')+']';}
        else {label+='؛ مقدار=['+(hasLocal?reportValue(lv[key]):'وجود ندارد')+']';}
        lines.push(label);
      });
      if(!keys.length)lines.push('فیلد قابل نمایش ندارد.');
      return lines.join('\n');
    }
    var allReport=['گزارش کامل تعارض‌های همگام‌سازی','تعداد تعارض‌ها: '+items.length,'زمان گزارش: '+new Date().toISOString(),'مقادیر تماس، نشانی، یادداشت‌ها، فیلدهای سفارشی، اقساط، شناسه‌های ملی و مالی پنهان شده‌اند؛ تصویرها و داده‌های حجیم پیوست نمی‌شوند.',''].concat(items.map(conflictFullText.bind(null))).join('\n\n');
    var bulkPanel=document.createElement('div');bulkPanel.style.cssText='border:1px solid var(--wnT);border-radius:11px;padding:10px;margin:9px 0 12px;background:var(--sf2);';
    var bulkButton=document.createElement('button');bulkButton.type='button';bulkButton.className='btn btn-g';bulkButton.textContent='کپی گزارش همه تعارض‌ها ('+items.length+')';
    bulkButton.style.cssText='width:100%;min-height:44px;font-weight:800;';
    var bulkFeedback=document.createElement('div');bulkFeedback.setAttribute('aria-live','polite');bulkFeedback.style.cssText='font-size:.72rem;color:var(--tx2);margin:7px 0;';
    var bulkArea=document.createElement('textarea');bulkArea.value=allReport;bulkArea.readOnly=true;bulkArea.rows=7;bulkArea.spellcheck=false;
    bulkArea.setAttribute('aria-label','گزارش یکجای تمام تعارض‌ها برای کپی دستی');
    bulkArea.style.cssText='display:block;width:100%;box-sizing:border-box;resize:vertical;direction:rtl;text-align:right;white-space:pre;overflow:auto;padding:9px;border-radius:9px;border:1px solid var(--line);background:var(--bg2,var(--sf));color:var(--tx);font:12px/1.8 ui-monospace,monospace;';
    bulkButton.addEventListener('click',async function(){
      var copied=false;
      try{if(navigator.clipboard&&navigator.clipboard.writeText){await navigator.clipboard.writeText(allReport);copied=true;}}catch(_){}
      if(!copied){try{bulkArea.focus();bulkArea.select();bulkArea.setSelectionRange(0,bulkArea.value.length);copied=!!document.execCommand('copy');}catch(_){}}
      bulkFeedback.textContent=copied?'گزارش همه تعارض‌ها کپی شد؛ اینجا جای‌گذاری کنید.':'متن گزارش انتخاب شد؛ لمس طولانی کنید و «کپی» را بزنید.';
    });
    bulkPanel.appendChild(bulkButton);bulkPanel.appendChild(bulkFeedback);bulkPanel.appendChild(bulkArea);host.appendChild(bulkPanel);
    items.forEach(function(item){
      var card=document.createElement('div');card.style.cssText='border:1px solid var(--line);border-radius:10px;padding:9px;margin:7px 0;background:var(--sf2)';
      var value=item.local&&item.local.value||item.remote&&item.remote.value||{},name=value&&typeof value==='object'&&(value.name||value.fullName||value.title);
      var title=document.createElement('div');title.textContent=String(name||item.id||item.scope||'تغییر')+' · '+String(item.scope||'');title.style.cssText='font-size:.78rem;font-weight:800;margin-bottom:5px';card.appendChild(title);
      var detail=document.createElement('div');detail.textContent='نسخه این دستگاه: '+String(item.local&&item.local.version&&item.local.version.clock||'—')+' | نسخه دیگر: '+String(item.remote&&item.remote.version&&item.remote.version.clock||'—');detail.style.cssText='font-size:.7rem;color:var(--tx3);margin-bottom:8px';card.appendChild(detail);
      function preview(envelope){
        if(!envelope)return 'داده‌ای موجود نیست';if(envelope.deleted)return 'این نسخه رکورد را حذف کرده است';
        var value=envelope.value;if(!value||typeof value!=='object')return String(value).slice(0,160);
        return Object.keys(value).filter(function(key){return !/(^img$|image|photo|signature|base64)/i.test(key);}).slice(0,4).map(function(key){
          var part=value[key];if(part&&typeof part==='object')part=JSON.stringify(part);return key+': '+String(part).slice(0,42);
        }).join(' · ').slice(0,180)||'محتوای رکورد';
      }
      var localVersion=item.local&&item.local.version||{},remoteVersion=item.remote&&item.remote.version||{};
      var detailsText=[
        'گزارش تعارض همگام‌سازی',
        'رکورد: '+String(name||item.id||'تغییر'),
        'مسیر: '+String(item.scope||'—'),
        'شناسه رکورد: '+String(item.id||'—'),
        'نسخه این دستگاه: '+String(localVersion.clock||'—')+' | شناسه دستگاه: '+String(localVersion.device||'—'),
        'نسخه دستگاه دیگر: '+String(remoteVersion.clock||'—')+' | شناسه دستگاه: '+String(remoteVersion.device||'—'),
        'جزئیات نسخه این دستگاه: '+preview(item.local),
        'جزئیات نسخه دستگاه دیگر: '+preview(item.remote)
      ].join('\n');
      [['نسخه این دستگاه',item.local],['نسخه دستگاه دیگر',item.remote]].forEach(function(entry){
        var line=document.createElement('div');line.textContent=entry[0]+': '+preview(entry[1]);line.style.cssText='font-size:.7rem;line-height:1.7;color:var(--tx2);margin:3px 0';card.appendChild(line);
      });
      var detailsArea=document.createElement('textarea');
      detailsArea.value=detailsText;detailsArea.readOnly=true;detailsArea.rows=6;detailsArea.spellcheck=false;
      detailsArea.setAttribute('aria-label','متن قابل کپی جزئیات تعارض');
      detailsArea.style.cssText='display:block;width:100%;min-height:112px;box-sizing:border-box;resize:vertical;direction:rtl;text-align:right;white-space:pre-wrap;overflow:auto;padding:9px;margin:9px 0 7px;border-radius:9px;border:1px solid var(--line);background:var(--bg2,var(--sf));color:var(--tx);font:12px/1.8 ui-monospace,monospace;';
      var copyRow=document.createElement('div');copyRow.style.cssText='display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:5px 0 8px;';
      var copyButton=document.createElement('button');copyButton.type='button';copyButton.className='btn btn-g btn-sm';copyButton.textContent='کپی جزئیات تعارض';
      var copyFeedback=document.createElement('span');copyFeedback.setAttribute('aria-live','polite');copyFeedback.style.cssText='font-size:.7rem;color:var(--tx2);';
      copyButton.addEventListener('click',async function(){
        var copied=false;
        try{
          if(navigator.clipboard&&navigator.clipboard.writeText){await navigator.clipboard.writeText(detailsText);copied=true;}
        }catch(_){}
        if(!copied){
          try{
            detailsArea.focus();detailsArea.select();detailsArea.setSelectionRange(0,detailsArea.value.length);
            copied=!!document.execCommand('copy');
          }catch(_){}
        }
        copyFeedback.textContent=copied?'جزئیات تعارض کپی شد.':'متن انتخاب شده است؛ از گزینه «کپی» گوشی استفاده کنید.';
      });
      copyRow.appendChild(copyButton);copyRow.appendChild(copyFeedback);
      card.appendChild(detailsArea);card.appendChild(copyRow);
      var actions=document.createElement('div');actions.style.cssText='display:flex;gap:7px;flex-wrap:wrap';
      [['local','نگه‌داشتن نسخه این دستگاه'],['remote','پذیرفتن نسخه دیگر دستگاه']].forEach(function(choice){
        var button=document.createElement('button');button.type='button';button.className='btn btn-g btn-sm';button.textContent=choice[1];
        button.setAttribute('data-bbv3-resolve',String(item.key||''));button.setAttribute('data-bbv3-choice',choice[0]);actions.appendChild(button);
      });
      card.appendChild(actions);host.appendChild(card);
    });
  }
  async function resolveConflict(key,choice){
    if(!FB.v3Active||!V3.session||!V3.clock||!V3.bootstrap)return fail(new Error('برای حل تعارض، ابتدا همگام‌سازی افزایشی باید فعال باشد.'));
    try{
      var meta=V3.meta;if(!meta)throw new Error('فراداده همگام‌سازی پیدا نشد؛ هیچ نسخه‌ای تغییر نکرد.');
      var resolved=BBSyncV3Engine.resolveConflict(meta,key,choice,V3.bootstrap.getDeviceId(),BBSyncV3Core,V3.outbox);
      V3.clock.observe(resolved.envelope);await persistMeta(resolved.meta);
      var state=BBSyncV3Engine.materializeData(resolved.meta,BBSyncV3Core);
      V3.applying=true;FB.applying=true;
      try{V3.appAdapter.applyRemoteState(state);}finally{FB.applying=false;V3.applying=false;}
      // Apply any parent/child integrity cascade immediately after the user
      // resolves a customer deletion conflict, before the next peer snapshot.
      await trackLocal(true);
      renderConflicts();await V3.session.flush();
      status('تعارض انتخاب‌شده حل شد؛ تغییرات در صف همگام‌سازی قرار گرفت.');
      if(typeof toast==='function')toast('انتخاب شما ثبت شد و نسخه دیگر حذف نشد؛ همگام‌سازی ادامه می‌یابد.',{type:'success'});
      return {status:'resolved'};
    }catch(error){return fail(error);}
  }
  function errorMessage(error){return error&&error.message?error.message:String(error||'خطای نامشخص');}
  function invalidateExpiredToken(error){
    if(/HTTP 401|auth_revoked|نشست Firebase منقضی/i.test(errorMessage(error))){FB.token=null;FB.tokenUntil=0;}
  }
  function fail(error){invalidateExpiredToken(error);var message=errorMessage(error);status('خطا: '+message);if(typeof toast==='function')toast(message,{type:'bad'});return {status:'error',error:error};}
  function setPaused(value){
    FB.v3Paused=!!value;
    if(value)localStorage.setItem('bb_sync_v3_paused','true');else localStorage.removeItem('bb_sync_v3_paused');
  }
  async function ensureMetaStore(){
    if(!V3.metaStorePromise){
      V3.metaStorePromise=(async function(){
        if(!root.indexedDB||!root.BBSyncV3Storage)throw new Error('ذخیره‌سازی داخلی مرورگر (IndexedDB) در دسترس نیست؛ هیچ اطلاعاتی پاک یا جایگزین نشد.');
        V3.metaStore=BBSyncV3Storage.createMetaStore({indexedDB:root.indexedDB});
        var saved=await V3.metaStore.get('meta');
        var legacyRaw=localStorage.getItem('bb_sync_v3_meta');
        if(saved){
          if(!saved.records||!saved.settings||!saved.maps||!saved.order)throw new Error('فرادادهٔ ذخیره‌شدهٔ همگام‌سازی ناقص است؛ اطلاعات قبلی حفظ شد.');
          V3.meta=saved;
        }else if(legacyRaw){
          var legacyMeta;
          try{legacyMeta=JSON.parse(legacyRaw);}catch(error){throw new Error('فرادادهٔ قدیمی قابل‌خواندن نیست؛ نسخهٔ قبلی دست‌نخورده باقی ماند.');}
          if(!legacyMeta||!legacyMeta.records||!legacyMeta.settings||!legacyMeta.maps||!legacyMeta.order)
            throw new Error('فرادادهٔ قدیمی ناقص است؛ هیچ اطلاعاتی حذف نشد.');
          await V3.metaStore.set(legacyMeta,'meta');
          var verify=await V3.metaStore.get('meta');
          if(!verify||!verify.records||!verify.settings||!verify.maps||!verify.order)
            throw new Error('انتقال فراداده به حافظهٔ داخلی تأیید نشد؛ نسخهٔ قبلی نگه داشته شد.');
          V3.meta=verify;
        }
        // Remove the old duplicate only after IndexedDB has a verified copy.
        if(legacyRaw&&V3.meta){try{localStorage.removeItem('bb_sync_v3_meta');}catch(_){}}
        return V3.metaStore;
      })().catch(function(error){V3.metaStorePromise=null;throw error;});
    }
    return V3.metaStorePromise;
  }
  async function ensureRuntime(){
    if(V3.bootstrap)return V3.bootstrap;
    if(V3.runtimePromise)return V3.runtimePromise;
    V3.runtimePromise=(async function(){
      await ensureMetaStore();
      var cfg=fbConfig();
      if(!cfg||!cfg.databaseURL)throw new Error('ابتدا تنظیمات Firebase را کامل کنید.');
      var base=String(cfg.databaseURL).replace(/\/+$/,'')+'/bimehban/shared';
      function token(){return fbGetToken(false);}
      function traffic(direction,bytes){if(typeof bbTrafficAdd==='function')bbTrafficAdd(direction,bytes);}
      V3.shared=BBSyncV3Transport.createTransport({databaseURL:base,getToken:token,onTraffic:traffic});
      V3.transport=BBSyncV3Transport.createTransport({databaseURL:base+'/v3',getToken:token,onTraffic:traffic});
      V3.appAdapter=BBSyncV3AppAdapter.createAppAdapter({
        getState:function(){return ST;},
        setState:function(state,changeContext){
          // Normal journal events identify one touched record/key. Compare only that
          // small UI target; use a complete snapshot only for first-time bootstrap
          // or uncommon unscoped restore operations.
          var path=changeContext&&changeContext.path;
          var target=path?uiRemotePathTarget(ST.data||{},ST.settings||{},path):{supported:false};
          if(target.supported){
            V3.uiBeforeRemoteSnapshot={mode:'target',path:path,kind:target.kind,signature:uiRefreshFingerprint(target.value)};
          }else{
            V3.uiBeforeRemoteSnapshot={mode:'full',data:uiRefreshFingerprint(ST.data||{}),settings:uiRefreshFingerprint(ST.settings||{})};
          }
          var deviceSettings=BBSyncV3Engine.mergeDeviceSettings(state.settings,ST.settings||{});
          ST.data=Object.assign(emptyD(),state.data);
          ST.settings=Object.assign(defS(),deviceSettings);
        },
        migrate:function(){migrate();},
        rebuildTracking:function(){xrebuild();},
        rawSave:function(){if(_save()===false)throw new Error('ذخیره محلی وضعیت همگام‌سازی ممکن نشد؛ تغییرات اعمال‌شده بازگردانی شد.');},
        applyUi:function(){
          var previous=V3.uiBeforeRemoteSnapshot;
          V3.uiBeforeRemoteSnapshot=null;
          var dataChanged=false,settingsChanged=false;
          if(previous&&previous.mode==='target'){
            var current=uiRemotePathTarget(ST.data||{},ST.settings||{},previous.path);
            if(current.supported&&current.kind===previous.kind){
              var changed=previous.signature!==uiRefreshFingerprint(current.value);
              if(previous.kind==='settings')settingsChanged=changed;else dataChanged=changed;
            }else{
              // Unknown or structurally changed target: refresh safely rather than
              // silently leaving stale content on the screen.
              dataChanged=true;settingsChanged=true;
            }
          }else if(previous&&previous.mode==='full'){
            dataChanged=previous.data!==uiRefreshFingerprint(ST.data||{});
            settingsChanged=previous.settings!==uiRefreshFingerprint(ST.settings||{});
          }else{
            dataChanged=true;settingsChanged=true;
          }
          // Journal updates now compare only their changed record/key, not every
          // customer, policy, reminder, document and embedded image on every event.
          if(!dataChanged&&!settingsChanged)return;
          if(settingsChanged)apply();
          if(document.getElementById('xset'))return;
          scheduleRemoteUiRefresh();
        }
      });
      V3.outbox=BBSyncV3Outbox.createOutbox(localStorage);
      V3.sender=BBSyncV3Sender.createSender(V3.transport,BBSyncV3Core);
      V3.rollout=BBSyncV3Rollout.createRollout(V3.shared,3);
      V3.bootstrap=BBSyncV3Bootstrap.createBootstrap({
        core:BBSyncV3Core,migration:BBSyncV3Migration,engine:BBSyncV3Engine,rollout:V3.rollout,
        sharedTransport:V3.shared,storage:localStorage,cryptoObject:window.crypto,
        getLocalState:function(){return V3.appAdapter.getLocalState();},
        getMeta:function(){return V3.meta;},
        setMeta:function(meta){return persistMeta(meta);},
        prepareMeta:async function(meta,deviceId){
          var reconciled=BBSyncV3Engine.reconcileEquivalentConflicts(meta,deviceId,BBSyncV3Core,V3.outbox);
          if(reconciled.remoteApplied){
            var state=BBSyncV3Engine.materializeData(reconciled.meta,BBSyncV3Core);
            V3.applying=true;FB.applying=true;
            try{V3.appAdapter.applyRemoteState(state);}
            finally{FB.applying=false;V3.applying=false;}
          }
          if(reconciled.resolved.length&&typeof toast==='function')
            toast(reconciled.resolved.length+' تعارض با محتوای کاملاً یکسان به‌صورت امن یکسان‌سازی شد؛ مقادیر متفاوت نیازمند بررسی شما هستند.',{type:'success'});
          return reconciled.meta;
        },
        applyRemoteState:async function(state){
          V3.applying=true;FB.applying=true;
          try{V3.appAdapter.applyRemoteState(state);}
          finally{FB.applying=false;V3.applying=false;}
        },
        createSession:function(ctx){
          if(!Array.isArray(ctx.meta.rolloutDevices)||ctx.meta.rolloutDevices.length!==3)throw new Error('فهرست سه دستگاه مجاز در نسخه ابری کامل نیست.');
          V3.meta=ctx.meta;V3.clock=ctx.clock;
          V3.outbox.reconcile(BBSyncV3Engine.pendingOperations(ctx.meta,ctx.deviceId));
          V3.session=BBSyncV3Session.createSession({
            transport:V3.transport,core:BBSyncV3Core,engine:BBSyncV3Engine,
            events:BBSyncV3Events,keyedEvents:BBSyncV3KeyedEvents,
            outbox:V3.outbox,sender:V3.sender,deviceId:ctx.deviceId,
            sources:ctx.meta.rolloutDevices,cursorStore:localStorage,
            getMeta:function(){return V3.meta;},
            setMeta:function(meta){return persistMeta(meta);},
            observeRemote:function(envelope){if(V3.clock)V3.clock.observe(envelope);},
            beforeRemoteApply:async function(){
              await trackLocal(true);
              // Include any save queued while the IndexedDB write above was pending.
              while(true){var observed=trackLocalQueue;await observed;if(observed===trackLocalQueue)break;}
            },
            applyRemoteState:async function(state,meta,changeContext){
              var phaseStarted=syncPerfStart();
              V3.applying=true;FB.applying=true;
              try{V3.appAdapter.applyRemoteState(state,changeContext);}
              finally{FB.applying=false;V3.applying=false;syncPerfEnd('remote.applyState',phaseStarted);}
            },
            afterApply:async function(){if(FB.v3Active){try{await trackLocal();}catch(e){status('تغییرات تکمیلی در صف ارسال باقی ماند: '+errorMessage(e));}}},
            onStatus:function(s){status('همگام‌سازی کم‌مصرف: '+s);},
            onError:function(e){invalidateExpiredToken(e);status('خطای همگام‌سازی: '+errorMessage(e));},
            onConflict:function(list){var count=Array.isArray(list)?list.length:0;status('تعارض اطلاعات شناسایی شد؛ '+count+' مورد در بخش «تعارض‌های همگام‌سازی» همین پنل برای بررسی شما ثبت شده است.');}
          });
          return V3.session;
        },
        onPaused:function(){setPaused(true);},
        onStatus:function(s){status('وضعیت نسخه کم‌مصرف: '+s);}
      });
      return V3.bootstrap;
    })();
    try{return await V3.runtimePromise;}catch(error){V3.runtimePromise=null;throw error;}
  }
  async function persistMeta(meta){
    var totalStarted=syncPerfStart();
    try{
      var phaseStarted=syncPerfStart();
      try{await ensureMetaStore();}finally{syncPerfEnd('meta.ensureStore',phaseStarted);}
      phaseStarted=syncPerfStart();
      try{await V3.metaStore.set(meta,'meta');}finally{syncPerfEnd('meta.indexedDBWrite',phaseStarted);}
      V3.meta=meta;
      phaseStarted=syncPerfStart();
      try{renderConflicts();}finally{syncPerfEnd('meta.renderConflicts',phaseStarted);}
      return meta;
    }finally{syncPerfEnd('meta.total',totalStarted);}
  }
  var LOCAL_DIRTY_KEY='bb_sync_v3_local_dirty';
  function verifyTrackedLocalData(data,meta){
    var collections=BBSyncV3Engine.COLLECTIONS||[];
    collections.forEach(function(name){
      var rows=data&&data[name],records=meta&&meta.records&&meta.records[name]||{},seen=Object.create(null);
      if(!Array.isArray(rows))throw new Error('مجموعهٔ محلی '+name+' قابل بررسی نیست؛ تغییرات حفظ شدند.');
      rows.forEach(function(row){
        if(!row||typeof row.id!=='string'||!row.id)throw new Error('شناسهٔ یک رکورد در '+name+' معتبر نیست؛ تغییرات حفظ شدند.');
        seen[row.id]=1;
        var envelope=records[row.id];
        if(!envelope||envelope.deleted||BBSyncV3Engine.hash(row)!==BBSyncV3Engine.hash(envelope.value))
          throw new Error('یک تغییر محلی در '+name+' هنوز در نسخهٔ همگام‌سازی ثبت نشده است؛ دریافت نسخهٔ دستگاه دیگر متوقف شد تا اطلاعات از بین نرود.');
      });
      Object.keys(records).forEach(function(id){
        var envelope=records[id];
        if(envelope&&!envelope.deleted&&!seen[id])
          throw new Error('حذف محلی یک رکورد در '+name+' هنوز در نسخهٔ همگام‌سازی ثبت نشده است؛ دریافت نسخهٔ دستگاه دیگر متوقف شد تا اطلاعات از بین نرود.');
      });
    });
  }
  var DELETE_INTENTS_KEY='bb_sync_v3_delete_intents';
  function readDeleteIntents(){
    try{
      var value=JSON.parse(localStorage.getItem(DELETE_INTENTS_KEY)||'{}');
      return value&&typeof value==='object'&&!Array.isArray(value)?value:Object.create(null);
    }catch(_){return Object.create(null);}
  }
  function authorizeRecordDeletions(items){
    if(!FB.v3Active)return true;
    if(!Array.isArray(items)||!items.length)return false;
    try{
      var next=readDeleteIntents(),allowed=BBSyncV3Engine.COLLECTIONS||[];
      items.forEach(function(item){
        if(!item||allowed.indexOf(item.collection)<0||typeof item.id!=='string'||!item.id)
          throw new Error('فرمان حذف رکورد معتبر نیست.');
        next[item.collection+'/'+item.id]=true;
      });
      var serialized=JSON.stringify(next);
      localStorage.setItem(DELETE_INTENTS_KEY,serialized);
      if(localStorage.getItem(DELETE_INTENTS_KEY)!==serialized)throw new Error('ثبت مجوز حذف در حافظه محلی تأیید نشد.');
      return true;
    }catch(error){
      status('مجوز حذف امن ذخیره نشد؛ عملیات حذف انجام نمی‌شود: '+errorMessage(error),true);
      return false;
    }
  }
  root.bbV3AuthorizeRecordDeletions=authorizeRecordDeletions;
  function clearProcessedDeleteIntents(result){
    var current=readDeleteIntents(),next=Object.create(null),changed=false;
    Object.keys(current).forEach(function(key){
      var split=key.indexOf('/'),collection=split>0?key.slice(0,split):'',id=split>0?key.slice(split+1):'';
      var bucket=result&&result.meta&&result.meta.records&&result.meta.records[collection];
      var envelope=bucket&&bucket[id],rows=ST.data&&ST.data[collection];
      var stillPresent=Array.isArray(rows)&&rows.some(function(row){return row&&row.id===id;});
      if(!collection||!id||stillPresent||!envelope||envelope.deleted===true){changed=true;return;}
      next[key]=current[key];
    });
    if(changed){
      try{
        if(Object.keys(next).length)localStorage.setItem(DELETE_INTENTS_KEY,JSON.stringify(next));
        else localStorage.removeItem(DELETE_INTENTS_KEY);
      }catch(error){throw new Error('مجوز حذف پردازش شد اما پاک‌سازی امن آن تأیید نشد؛ ارسال بعدی متوقف ماند: '+errorMessage(error));}
    }
  }
  var trackLocalQueue=Promise.resolve();
  function trackLocal(skipFlush){
    var totalStarted=syncPerfStart();
    async function run(){
      var runStarted=syncPerfStart();
      if(totalStarted!==null&&runStarted!==null)syncPerfEnd('trackLocal.queueWait',totalStarted);
      if(FB.applying||!V3.clock||!V3.outbox)return 0;
      var filePayloadStarted=syncPerfStart();
      try{
        if(root.BBFilePayloadStore&&typeof root.BBFilePayloadStore.prepareForSync==='function'){
          var filePayloadResult=await root.BBFilePayloadStore.prepareForSync();
          if(filePayloadResult&&filePayloadResult.deferred){
            status('پیوست‌های جدید به‌صورت امن روی همین گوشی نگه داشته شدند؛ پس از اتصال اینترنت منتقل می‌شوند.');
            return 0;
          }
        }
      }finally{syncPerfEnd('filePayload.prepare',filePayloadStarted);}
      var meta=V3.meta;
      if(!meta)throw new Error('اطلاعات داخلی همگام‌سازی پیدا نشد؛ داده محلی دست‌نخورده باقی ماند.');
      var prepareStarted=syncPerfStart();
      var deleteIntents=readDeleteIntents();
      var beforeRows={
        customers:Array.isArray(ST.data.customers)?ST.data.customers.slice():[],
        policies:Array.isArray(ST.data.policies)?ST.data.policies.slice():[],
        rem:Array.isArray(ST.data.rem)?ST.data.rem.slice():[],
        order:Array.isArray(ST.data.order)?ST.data.order.slice():ST.data.order
      };
      syncPerfEnd('trackLocal.prepare',prepareStarted);
      var trackStarted=syncPerfStart(),result;
      try{result=BBSyncV3Engine.trackData(ST.data,meta,V3.clock,ST.settings,{authorizedDeletes:deleteIntents});}
      finally{syncPerfEnd('trackLocal.trackData',trackStarted);}
      // Equivalent concurrent edits, including object-key-order-only differences,
      // can be resolved safely; genuinely different referral rules remain conflicts.
      var equivalentStarted=syncPerfStart();
      try{
        var equivalent=BBSyncV3Engine.reconcileEquivalentConflicts(result.meta,V3.bootstrap.getDeviceId(),BBSyncV3Core,V3.outbox);
        result.meta=equivalent.meta;
      }finally{syncPerfEnd('trackLocal.reconcileEquivalentConflicts',equivalentStarted);}
      // If a row vanished without a matching, persisted user-delete action,
      // restore its last synchronized copy locally instead of emitting a tombstone.
      var hasRestored=!!(result.restored&&result.restored.length),hasCascaded=!!(result.cascaded&&result.cascaded.length);
      if(hasRestored||hasCascaded){
        if(typeof root.bbV3TrackLegacyChanges==='function')root.bbV3TrackLegacyChanges();
        if(typeof _save!=='function'||_save()===false){
          ST.data.customers=beforeRows.customers;ST.data.policies=beforeRows.policies;ST.data.rem=beforeRows.rem;ST.data.order=beforeRows.order;
          throw new Error('اصلاح یکپارچگی رکوردها در حافظه گوشی ذخیره نشد؛ اطلاعات قبلی بازگردانده شد و هیچ حذف ابری ارسال نشد.');
        }
      }
      // Verify every live collection row is represented by the durable V3
      // metadata before any peer snapshot is allowed to replace local state.
      var verifyStarted=syncPerfStart();
      try{verifyTrackedLocalData(ST.data,result.meta);}finally{syncPerfEnd('trackLocal.verify',verifyStarted);}
      await persistMeta(result.meta);
      var pendingStarted=syncPerfStart(),pending;
      try{pending=BBSyncV3Engine.pendingOperations(result.meta,V3.bootstrap.getDeviceId());}finally{syncPerfEnd('trackLocal.pendingOperations',pendingStarted);}
      // The durable metadata is authoritative. Drop obsolete queue entries and
      // rebuild the outbox from every change that is still unacknowledged.
      var reconcileStarted=syncPerfStart();
      try{V3.outbox.reconcile(pending);}finally{syncPerfEnd('trackLocal.outboxReconcile',reconcileStarted);}
      var cleanupStarted=syncPerfStart();
      try{clearProcessedDeleteIntents(result);}finally{syncPerfEnd('trackLocal.deleteCleanup',cleanupStarted);}
      // Clear the synchronous dirty marker only after metadata, outbox and
      // deletion-intent cleanup have all been safely persisted.
      try{localStorage.removeItem(LOCAL_DIRTY_KEY);}catch(_){}
      if(hasRestored){
        status('برای جلوگیری از حذف ناخواسته، '+result.restored.length+' رکورد از آخرین نسخه همگام‌شده بازگردانده شد؛ هیچ نشانگر حذفی برای آن‌ها ارسال نشد.',true);
        if(typeof toast==='function')toast('یک یا چند رکوردِ بدون فرمان حذف، به‌صورت امن بازگردانده شد.',{type:'warn'});
      }
      if(hasCascaded){
        status('برای حفظ یکپارچگی اطلاعات، '+result.cascaded.length+' بیمه‌نامه یا یادآوری وابسته به مشتریِ حذف‌شده نیز حذف و همگام‌سازی شد.',true);
        if(typeof toast==='function')toast('وابستگی‌های مشتری حذف‌شده نیز به‌صورت امن پاک‌سازی شدند.',{type:'success'});
      }
      if((hasRestored||hasCascaded)&&typeof root.render==='function')root.render();
      if(!skipFlush&&V3.session&&V3.outbox.list().length)V3.session.flush();
      return pending.length;
    }
    var task=trackLocalQueue.then(run,run);
    trackLocalQueue=task.then(function(){},function(){});
    if(totalStarted===null)return task;
    return task.then(function(value){syncPerfEnd('trackLocal.total',totalStarted);return value;},function(error){syncPerfEnd('trackLocal.total',totalStarted);throw error;});
  }
  function showDiagnosticReport(output){
    var previous=document.getElementById('bbv3-report-dialog');
    if(previous)previous.remove();
    var overlay=document.createElement('div');
    overlay.id='bbv3-report-dialog';
    overlay.setAttribute('role','dialog');
    overlay.setAttribute('aria-modal','true');
    overlay.setAttribute('aria-label','گزارش تشخیصی همگام‌سازی');
    overlay.style.cssText='position:fixed;inset:0;z-index:2147483000;background:rgba(2,8,18,.84);display:flex;align-items:center;justify-content:center;padding:12px;direction:rtl;';
    var panel=document.createElement('div');
    panel.style.cssText='width:min(720px,100%);height:90vh;max-height:90vh;max-height:calc(100dvh - 24px);display:flex;flex-direction:column;overflow:hidden;box-sizing:border-box;background:var(--sf,#142235);color:var(--tx,#eef5ff);border:1px solid var(--ln2,rgba(140,190,240,.3));border-radius:18px;padding:14px;box-shadow:0 20px 70px rgba(0,0,0,.5);';
    var headingRow=document.createElement('div');
    headingRow.style.cssText='display:flex;align-items:center;justify-content:space-between;gap:12px;flex:none;margin-bottom:8px;';
    var heading=document.createElement('div');
    heading.textContent='گزارش تشخیصی اختلاف دستگاه‌ها';
    heading.style.cssText='font-size:1.02rem;font-weight:850;line-height:1.7;min-width:0;';
    var close=document.createElement('button');
    close.type='button';
    close.className='bbv3-report-close';
    close.textContent='×';
    close.setAttribute('aria-label','بستن پنجره گزارش');
    close.title='بستن';
    var help=document.createElement('p');
    help.textContent='گزارش شامل نام یا شماره مشتریان نیست. برای ارسال آن، دکمهٔ «کپی گزارش» را بزنید.';
    help.style.cssText='font-size:.82rem;line-height:1.85;margin:0 0 10px;color:var(--tx2,#b8c8dc);flex:none;';
    var area=document.createElement('textarea');
    area.value=output;
    area.readOnly=true;
    area.setAttribute('aria-label','متن گزارش تشخیصی');
    area.style.cssText='display:block;width:100%;height:auto;min-height:150px;max-height:none;flex:1 1 auto;min-width:0;box-sizing:border-box;resize:none;direction:rtl;text-align:right;white-space:pre;overflow:auto;padding:12px;border-radius:12px;border:1px solid var(--ln2,rgba(140,190,240,.3));background:var(--bg2,#0b1522);color:var(--tx,#eef5ff);font:13px/1.9 ui-monospace,monospace;';
    var actions=document.createElement('div');
    actions.style.cssText='display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:10px;flex:none;';
    var copy=document.createElement('button');
    copy.type='button';
    copy.className='bbv3-report-copy';
    copy.textContent='کپی گزارش';
    copy.setAttribute('aria-label','کپی متن گزارش تشخیصی');
    var feedback=document.createElement('span');
    feedback.setAttribute('aria-live','polite');
    feedback.setAttribute('role','status');
    feedback.style.cssText='align-self:center;font-size:.8rem;line-height:1.7;color:var(--okT,#34d399);min-width:0;flex:1 1 180px;';
    copy.addEventListener('click',async function(){
      var copied=false,clipboardWrite=null;
      try{
        if(navigator.clipboard&&navigator.clipboard.writeText)clipboardWrite=navigator.clipboard.writeText(output);
      }catch(_){}
      try{
        area.focus();
        area.select();
        area.setSelectionRange(0,area.value.length);
        if(typeof document.execCommand==='function')copied=!!document.execCommand('copy');
      }catch(_){}
      if(!copied&&clipboardWrite){
        try{await clipboardWrite;copied=true;}catch(_){}
      }else if(copied&&clipboardWrite){
        clipboardWrite.catch(function(){});
      }
      if(copied){
        feedback.textContent='گزارش کپی شد؛ آن را در گفتگو جای‌گذاری کنید.';
      }else{
        area.focus();
        area.select();
        area.setSelectionRange(0,area.value.length);
        feedback.textContent='متن گزارش انتخاب شد؛ روی متن لمس طولانی کنید و «کپی» را بزنید.';
      }
    });
    close.addEventListener('click',function(){overlay.remove();});
    overlay.addEventListener('click',function(e){if(e.target===overlay)overlay.remove();});
    overlay.addEventListener('keydown',function(e){if(e.key==='Escape'){e.preventDefault();overlay.remove();}});
    headingRow.append(heading,close);
    actions.append(copy,feedback);
    panel.append(headingRow,help,area,actions);
    overlay.appendChild(panel);
    document.body.appendChild(overlay);
    try{copy.focus({preventScroll:true});}catch(_){copy.focus();}
  }
  async function diagnose(){
    try{
      var b=await ensureRuntime();
      // This explicit diagnostic action performs one read-only customer snapshot
      // check so already-advanced journal cursors cannot hide an equal-clock conflict.
      var customerCheck=V3.session&&typeof V3.session.reconcileCustomerConflicts==='function'
        ?await V3.session.reconcileCustomerConflicts():{status:'inactive',checked:0,found:0,added:0};
      var report=await b.diagnose(),sections=report.sections||{},records=report.records||{};
      var sessionReport=V3.session&&typeof V3.session.diagnose==='function'?await V3.session.diagnose():null;
      var shortNames={customers:'C',policies:'P',types:'T',rem:'R',views:'V',campaigns:'M',claims:'H',files:'F',order:'O',logos:'L',tint:'I',tomb:'D'};
      var lines=['BB-SYNC|'+report.appVersion+'|device='+report.device];
      lines.push('S|'+Object.keys(sections).map(function(name){var x=sections[name];return (shortNames[name]||name)+'='+x.count+':'+x.hash;}).join(';'));
      var recordGroups=Object.keys(records).filter(function(name){return (records[name]||[]).length>0;}).map(function(name){
        return (shortNames[name]||name)+':'+records[name].map(function(item){return item.idHash+'/'+item.contentHash+'@'+item.updatedAt;}).join(',');
      });
      lines.push('R|'+(recordGroups.join(';')||'empty'));
      lines.push('W|'+Object.keys(report.settings||{}).sort().map(function(key){return key+':'+report.settings[key];}).join(';'));
      var conflictItems=V3.meta&&Array.isArray(V3.meta.conflicts)?V3.meta.conflicts:[];
      var equivalentCount=conflictItems.filter(function(item){return item&&BBSyncV3Core.sameContent(item.local,item.remote);}).length;
      var scopeCounts={};
      conflictItems.forEach(function(item){var scope=String(item&&item.scope||'unknown');scopeCounts[scope]=(scopeCounts[scope]||0)+1;});
      lines.push('K|total='+conflictItems.length+';equivalent='+equivalentCount+';different='+(conflictItems.length-equivalentCount)+';scope='+Object.keys(scopeCounts).sort().map(function(key){return key+':'+scopeCounts[key];}).join(','));
      lines.push('G|customerCloud='+String(customerCheck.status||'unavailable')+';checked='+(Number(customerCheck.checked)||0)+';found='+(Number(customerCheck.found)||0)+';added='+(Number(customerCheck.added)||0));
      var tombstones=report.deletedRecords||[];
      lines.push('X|deleted='+tombstones.length);
      tombstones.forEach(function(item){
        lines.push('X|'+(shortNames[item.collection]||item.collection)+':'+item.idHash+'@'+item.clock+';device='+item.device);
      });
      (report.customerVersions||[]).forEach(function(item){
        lines.push('V|C:'+item.idHash+'@'+item.clock+';device='+item.device+';deleted='+(item.deleted?1:0)+';base='+item.baseClock+';baseDevice='+(item.baseDevice||'-'));
      });
      if(report.readiness){
        var ready=report.readiness;
        lines.push('T|expected='+ready.expected+';ready='+ready.readyCount+';distinct='+ready.stateHashCount);
        (ready.devices||[]).forEach(function(d){lines.push('D|'+d.device+';'+d.appVersion+';'+d.hash+';paused='+(d.paused?1:0));});
      }else lines.push('T|cloud=unavailable;'+String(report.readinessError||'unknown').slice(0,100));
      async function eventDetails(prefix,source,item){
        var parts=String(item&&item.path||'').split('/').filter(Boolean),scope='',recordId='';
        if(parts[0]==='records'){scope=parts[1]||'records';recordId=parts.slice(2).join('/');}
        else {scope=parts[0]||'unknown';recordId=parts.slice(1).join('/');}
        var bytes=new TextEncoder().encode(JSON.stringify(String(recordId||'')));
        var raw=await window.crypto.subtle.digest('SHA-256',bytes),arr=new Uint8Array(raw),hash='';
        for(var i=0;i<arr.length;i++)hash+=arr[i].toString(16).padStart(2,'0');
        var label=shortNames[scope]||scope.replace(/[^a-zA-Z0-9_-]/g,'').slice(0,16)||'unknown';
        var version=item&&item.version||{};
        return prefix+'|src='+String(source||'').slice(-6)+';key='+String(item&&item.key||'')+';scope='+label+';id='+hash.slice(0,12)+';clock='+(Number(version.clock)||0);
      }
      if(sessionReport){
        var queued=sessionReport.outbox||[],peerReports=sessionReport.sources||[];
        lines.push('Q|started='+(sessionReport.started?1:0)+';stopped='+(sessionReport.stopped?1:0)+';flushing='+(sessionReport.flushing?1:0)+';outbox='+queued.length);
        for(var pi=0;pi<peerReports.length;pi++){
          var peer=peerReports[pi],deferred=peer.deferred||[],unread=peer.unreadEvents||[];
          lines.push('P|src='+String(peer.source||'').slice(-6)+';legacy='+String(peer.legacyCursor||0)+';cursor='+(peer.journalCursor||'-')+
            ';stream='+(peer.journalStreamUp?1:0)+';streamStopped='+(peer.journalStreamStopped?1:0)+
            ';poll='+(peer.journalPollScheduled?1:0)+';pollTry='+(peer.journalPollAttempts||0)+
            ';pollErr='+(peer.journalPollError||'-')+';blocked='+(peer.journalBlocked?1:0)+
            ';procErr='+(peer.processingError||'-')+';deferred='+deferred.length+
            ';unread='+unread.length+';peekErr='+(peer.peekError||'-'));
          for(var ui=0;ui<Math.min(unread.length,25);ui++)lines.push(await eventDetails('E',peer.source,unread[ui]));
          for(var di=0;di<Math.min(deferred.length,25);di++){
            var entry=deferred[di],detail=await eventDetails('F',peer.source,{key:entry.key,path:entry.item&&entry.item.path,version:entry.item&&entry.item.version});
            lines.push(detail);
          }
          if(unread.length>25)lines.push('E|src='+String(peer.source||'').slice(-6)+';truncated='+(unread.length-25));
          if(deferred.length>25)lines.push('F|src='+String(peer.source||'').slice(-6)+';truncated='+(deferred.length-25));
        }
        lines.push('J|own='+((sessionReport.ownJournal||[]).length)+';peekErr='+(sessionReport.ownJournalError||'-'));
        var ownEvents=sessionReport.ownJournal||[];
        for(var oi=0;oi<Math.min(ownEvents.length,25);oi++)lines.push(await eventDetails('E',report.device,ownEvents[oi]));
        if(ownEvents.length>25)lines.push('E|src=self;truncated='+(ownEvents.length-25));
        for(var qi=0;qi<Math.min(queued.length,25);qi++)lines.push(await eventDetails('O',report.device,queued[qi]));
        if(queued.length>25)lines.push('O|truncated='+(queued.length-25));
      }else lines.push('Q|session=not-running');
      showDiagnosticReport(lines.join('\n'));
      status('گزارش فشرده آماده شد؛ فقط همین متن را از دکمه کپی بردارید.');
      return report;
    }catch(e){return fail(e);}
  }
  function inspectOrderRecovery(local,remote,event,deviceId,core){
    if(!core||typeof core.validEnvelope!=='function'||typeof core.sameContent!=='function')
      return {ok:false,reason:'مقایسه‌گر امن همگام‌سازی در دسترس نیست.'};
    if(!core.validEnvelope(local)||!core.validEnvelope(remote))
      return {ok:false,reason:'نسخه محلی یا ابری رکورد ترتیب مشتریان معتبر نیست.'};
    if(local.deleted===true||remote.deleted===true||!Array.isArray(local.value)||!Array.isArray(remote.value))
      return {ok:false,reason:'رکورد ترتیب مشتریان حذف شده یا ساختار آرایه معتبر نیست.'};
    if(!event||event.path!=='order/customers'||!event.version)
      return {ok:false,reason:'رویداد معلق به مسیر مورد انتظار تعلق ندارد.'};
    if(String(event.version.device||'')!==deviceId||String(local.version.device||'')!==deviceId)
      return {ok:false,reason:'این دستگاه مالک نسخه محلی رویداد نیست.'};
    if(Number(event.version.clock)!==Number(local.version.clock))
      return {ok:false,reason:'نسخه رویداد با فراداده محلی یکسان نیست.'};
    if(Number(local.version.clock)<=Number(remote.version.clock))
      return {ok:false,reason:'نسخه ابری دیگر عقب‌تر از نسخه محلی نیست.'};
    if(!core.sameContent(local,remote))
      return {ok:false,reason:'محتوای ترتیب مشتریان در ابر و دستگاه متفاوت است؛ بازیابی خودکار مجاز نیست.'};
    return {ok:true};
  }
  async function repairCustomerOrderJournal(){
    try{
      if(!window.confirm('این عملیات فقط نسخه و رویداد رکورد ترتیب مشتریان را در Firebase دوباره ثبت می‌کند و اطلاعات مشتریان، بیمه‌نامه‌ها و فایل‌ها را تغییر نمی‌دهد. پیش از ادامه، باید از هر سه دستگاه فایل JSON پشتیبان گرفته باشید. آیا هر سه پشتیبان را ذخیره کرده‌اید؟'))
        return {status:'cancelled'};
      if(!navigator.onLine)throw new Error('برای بازیابی امن، اتصال اینترنت لازم است.');
      await ensureRuntime();
      if(!FB.v3Active||!V3.session||!V3.bootstrap)throw new Error('نشست همگام‌سازی افزایشی فعال نیست؛ هیچ تغییری انجام نشد.');
      var deviceId=V3.bootstrap.getDeviceId();
      var sourceDevice='9d0692b033acf4b95deda03d98af41d0';
      var eventKey='-P9T_KaGRWrzi-yDKFAO';
      if(deviceId!==sourceDevice)throw new Error('این عملیات فقط باید از گوشی دارای شناسه af41d0 اجرا شود.');
      var readiness=await V3.bootstrap.status();
      if(!readiness||readiness.expected!==3||readiness.readyCount!==3||readiness.pausedCount!==3||
         readiness.stateHashCount!==1||!readiness.commonStateHash)
        throw new Error('هر سه دستگاه باید آماده، متوقف از همگام‌سازی قدیمی و دارای اثرانگشت یکسان باشند؛ وضعیت فعلی اجازه بازیابی نمی‌دهد.');
      var localState=V3.appAdapter.getLocalState();
      var materialized=BBSyncV3Engine.materializeData(V3.meta,BBSyncV3Core);
      var materializedCustomerIds=(materialized.data.customers||[]).map(function(row){return row&&row.id;});
      var localCustomerIds=(localState.data&&localState.data.customers||[]).map(function(row){return row&&row.id;});
      if(JSON.stringify(materializedCustomerIds)!==JSON.stringify(localCustomerIds))
        throw new Error('ترتیب و رکوردهای محلی با فراداده همگام‌سازی یکسان نیستند؛ برای جلوگیری از تغییر ترتیب مشتریان، بازیابی متوقف شد.');
      var stateView=BBSyncV3Bootstrap.view(localState,BBSyncV3Engine.COLLECTIONS,BBSyncV3Engine.sharedSettings);
      var canonical=BBSyncV3Bootstrap.canonical(stateView);
      var digest=await window.crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonical));
      var digestBytes=new Uint8Array(digest),localHash='';
      for(var hi=0;hi<digestBytes.length;hi++)localHash+=digestBytes[hi].toString(16).padStart(2,'0');
      if(localHash!==readiness.commonStateHash)
        throw new Error('اطلاعات فعلی این گوشی با اثرانگشت مشترک سه دستگاه مطابقت ندارد؛ هیچ بازیابی انجام نشد.');
      var queuedBefore=V3.outbox.list();
      var unexpected=queuedBefore.filter(function(item){
        return item.path!=='settings/navOrder'&&item.path!=='settings/dashOrder';
      });
      if(unexpected.length)
        throw new Error('صف ارسال شامل تغییر دیگری غیر از تنظیم محلی منو است؛ برای جلوگیری از ارسال ناخواسته، بازیابی متوقف شد.');
      var cleanedMeta=JSON.parse(JSON.stringify(V3.meta||{}));
      cleanedMeta.settings=cleanedMeta.settings||{};
      delete cleanedMeta.settings.navOrder;
      delete cleanedMeta.settings.dashOrder;
      cleanedMeta.conflicts=(Array.isArray(cleanedMeta.conflicts)?cleanedMeta.conflicts:[]).filter(function(item){
        return !(item&&item.scope==='settings'&&BBSyncV3Engine.isDevicePresentationSetting(item.id));
      });
      var pending=BBSyncV3Engine.pendingOperations(cleanedMeta,deviceId);
      if(pending.length)
        throw new Error('فراداده محلی دارای تغییرات تأییدنشده دیگری است؛ هیچ رکوردی به ابر ارسال نشد.');
      await persistMeta(cleanedMeta);
      V3.outbox.reconcile(pending);
      if(V3.outbox.list().length)
        throw new Error('پاک‌سازی صف تنظیمات محلی تأیید نشد؛ ارسال رکورد ترتیب آغاز نشد.');
      var eventResponse=await V3.transport.request('changesV2/'+deviceId+'/'+eventKey,'GET');
      var event=eventResponse&&eventResponse.data;
      var remoteResponse=await V3.transport.request('order/customers','GET');
      if(!remoteResponse||!remoteResponse.etag)
        throw new Error('Firebase نسخه امن رکورد ترتیب مشتریان را برنگرداند؛ هیچ نوشتنی انجام نشد.');
      var localEnvelope=V3.meta&&V3.meta.order&&V3.meta.order.customers;
      var remoteEnvelope=remoteResponse.data;
      var inspection=inspectOrderRecovery(localEnvelope,remoteEnvelope,event,deviceId,BBSyncV3Core);
      if(!inspection.ok)throw new Error(inspection.reason);
      var remoteBase=remoteEnvelope.baseVersion||{};
      if(Number(remoteEnvelope.version.clock)!==1797882963494||
         String(remoteEnvelope.version.device||'')!=='e41a845d179a8281facb232b20a993ab'||
         Number(remoteBase.clock)!==1797882963494||
         String(remoteBase.device||'')!=='dbe89ac29e7a2a7ecffe35c80b056e50')
        throw new Error('نسخه ابری از زمان گزارش تغییر کرده است؛ برای جلوگیری از بازنویسی، بازیابی خودکار متوقف شد.');
      var repairedEnvelope=V3.clock.next(remoteEnvelope.value,remoteEnvelope.version);
      repairedEnvelope.localHash=BBSyncV3Engine.hash(remoteEnvelope.value);
      var nextMeta=JSON.parse(JSON.stringify(V3.meta));
      nextMeta.order=nextMeta.order||{};
      nextMeta.order.customers=repairedEnvelope;
      await persistMeta(nextMeta);
      V3.outbox.enqueue('order/customers',repairedEnvelope.version);
      status('نسخه امن ترتیب مشتریان آماده ارسال شد؛ فقط همین مسیر در صف قرار گرفته است.');
      var result=await V3.session.flush();
      if(result&&result.status==='drained'){
        status('بازیابی ترتیب مشتریان با موفقیت در Firebase ثبت شد؛ گوشی‌های دیگر رویداد جدید را دریافت می‌کنند.');
        if(typeof toast==='function')toast('ترمیم امن ترتیب مشتریان ثبت شد.',{type:'success'});
        return {status:'repaired',version:repairedEnvelope.version};
      }
      if(result&&result.status==='busy'){
        status('رویداد ترمیم در صف امن قرار گرفت؛ نشست جاری پس از پایان عملیات آن را ارسال می‌کند.');
        return {status:'queued',version:repairedEnvelope.version};
      }
      if(result&&result.error)throw result.error;
      throw new Error('ارسال ترمیم کامل نشد؛ تغییر در صف محلی حفظ شده است. وضعیت: '+String(result&&result.status||'نامشخص'));
    }catch(error){return fail(error);}
  }
  async function register(){
    // Re-registering readiness while paused is metadata-only; rollout.registerReady preserves paused=true.
    if(FB.v3Active)return fail(new Error('همگام‌سازی افزایشی از قبل فعال است؛ ثبت آمادگی مجدد مجاز نیست.'));
    try{
      var b=await ensureRuntime(),s=await b.registerReady('sync-v3-2026.12.24-r61');
      status('آمادگی این دستگاه ثبت شد: '+s.readyCount+' از '+s.expected+' دستگاه؛ اثرانگشت داده‌ها '+(s.stateHashCount===1?'یکسان':'متفاوت')+'.');
      return s;
    }catch(e){return fail(e);}
  }
  async function pause(){
    if(FB.busy||XS.busy)return fail(new Error('یک همگام‌سازی قدیمی هنوز در حال اجراست؛ پس از پایان آن دوباره توقف را بزنید.'));
    if(FB.v3Active)return fail(new Error('همگام‌سازی افزایشی از قبل فعال است؛ توقف نسخه قدیمی دیگر کاربرد ندارد.'));
    try{
      var b=await ensureRuntime(),r=await b.pauseDevice();
      if(r.status==='waiting-for-pause'||r.status==='all-paused')setPaused(true);
      status(r.status==='all-paused'?'هر سه دستگاه آماده مهاجرت هستند. اکنون می‌توانید فعال‌سازی را اجرا کنید.':
        r.status==='waiting-for-pause'?'این دستگاه متوقف شد؛ منتظر توقف دو دستگاه دیگر هستیم.':'هنوز هر سه دستگاه آماده و دارای اطلاعات یکسان نیستند.');
      return r;
    }catch(e){return fail(e);}
  }
  var activationPromise=null,flushPromise=null;
  function activate(){
    if(activationPromise)return activationPromise;
    activationPromise=(async function(){
      try{
        var b=await ensureRuntime(),r=await b.activate();
        if(r.status==='active'){
          FB.v3Active=true;setPaused(false);
          try{await trackLocal();}catch(e){status('نسخه فعال شد؛ صف تغییرات برای تلاش مجدد نگه داشته شد: '+errorMessage(e));}
          status('همگام‌سازی افزایشی فعال است؛ فقط تغییرات ثبت‌شده منتقل می‌شوند.');
        }else if(r.status==='waiting-for-devices')status('برای فعال‌سازی، هر سه دستگاه باید آماده و همگام‌سازی قدیمی آن‌ها متوقف باشد.');
        else if(r.status==='data-mismatch')status('اطلاعات دستگاه‌ها یکسان نیست؛ مهاجرت انجام نشد و اطلاعات قبلی حفظ شد.');
        return r;
      }catch(e){return fail(e);}
    })();
    return activationPromise.then(function(result){activationPromise=null;return result;},function(error){activationPromise=null;throw error;});
  }
  async function resume(){
    if(FB.v3Active)return fail(new Error('نسخه افزایشی فعال است؛ بازگشت خودکار به همگام‌سازی قدیمی مجاز نیست.'));
    try{
      var b=await ensureRuntime(),s=await b.resumeDevice();setPaused(false);
      status('توقف لغو شد؛ همگام‌سازی قبلی دوباره قابل استفاده است.');
      if(typeof fbSync==='function')fbSync(true);
      return s;
    }catch(e){return fail(e);}
  }
  root.bbV3Register=register;root.bbV3Diagnose=diagnose;root.bbV3Pause=pause;root.bbV3Activate=activate;root.bbV3Resume=resume;
  root.bbV3ResolveConflict=resolveConflict;
  document.addEventListener('click',function(event){
    var button=event.target&&event.target.closest?event.target.closest('[data-bbv3-resolve]'):null;
    if(!button)return;
    event.preventDefault();resolveConflict(button.getAttribute('data-bbv3-resolve'),button.getAttribute('data-bbv3-choice'));
  });
  root.addEventListener('hashchange',renderConflicts);
  var oldSync=fbSync;
  fbSync=function(force){
    if(FB.v3Active){
      if(typeof root.bbV3FlushNow==='function')return root.bbV3FlushNow();
      status('نسخه افزایشی در حال راه‌اندازی است؛ همگام‌سازی قدیمی اجرا نشد.');
      return Promise.resolve();
    }
    if(FB.v3Paused)return Promise.resolve();
    return oldSync.apply(this,arguments);
  };root.fbSync=fbSync;
  var oldInitial=fbInitialConnectSync;
  fbInitialConnectSync=function(){
    if(FB.v3Active)return activate();
    if(FB.v3Paused)return Promise.resolve();
    return oldInitial.apply(this,arguments);
  };root.fbInitialConnectSync=fbInitialConnectSync;
  var oldConnect=fbConnect;
  fbConnect=function(){
    var args=arguments;
    return oldConnect.apply(this,args).then(function(result){
      if(FB.v3Active)return activate().then(function(){return result;});
      return result;
    });
  };root.fbConnect=fbConnect;
  var oldDisconnect=fbDisconnect;
  fbDisconnect=function(){
    if(V3.bootstrap)V3.bootstrap.stop();
    V3.session=null;
    return oldDisconnect.apply(this,arguments);
  };root.fbDisconnect=fbDisconnect;
  if(typeof fbApplyPayloadToDevice==='function'){
    var oldApply=fbApplyPayloadToDevice;
    fbApplyPayloadToDevice=function(payload){
      if(FB.v3Active||FB.v3Paused)throw new Error('پس از شروع مهاجرت، دریافت کامل نسخه قدیمی مجاز نیست.');
      return oldApply.apply(this,arguments);
    };root.fbApplyPayloadToDevice=fbApplyPayloadToDevice;
  }
  if(typeof fbReplaceCloudFromFile==='function'){
    var oldReplace=fbReplaceCloudFromFile;
    fbReplaceCloudFromFile=function(file){
      if(FB.v3Active||FB.v3Paused){fail(new Error('جایگزینی کامل فضای ابری در حالت همگام‌سازی افزایشی غیرفعال است.'));return;}
      return oldReplace.apply(this,arguments);
    };root.fbReplaceCloudFromFile=fbReplaceCloudFromFile;
  }
  var oldSave=save,oldXsync=xsync;
  xsync=function(){
    if(FB.v3Active){
      if(typeof root.bbV3FlushNow==='function')return root.bbV3FlushNow();
      return Promise.resolve();
    }
    if(FB.v3Paused)return Promise.resolve();
    return oldXsync.apply(this,arguments);
  };root.xsync=xsync;
  save=function(){
    if(FB.v3Active){
      try{if(typeof root.bbV3TrackLegacyChanges!=='function')throw new Error('تابع ردیابی تغییرات برنامه در دسترس نیست.');root.bbV3TrackLegacyChanges();}catch(e){status('ردیابی تغییرات ناموفق بود؛ همگام‌سازی اجرا نشد: '+errorMessage(e));return false;}
      if(_save()===false){status('ذخیره محلی تأیید نشد؛ برای جلوگیری از ناهماهنگی، ارسال انجام نشد.');return false;}
      if(!FB.applying){
        try{localStorage.setItem(LOCAL_DIRTY_KEY,'1');}
        catch(e){status('علامت تغییر محلی ذخیره نشد؛ داده روی گوشی حفظ شد و همگام‌سازی تا بررسی متوقف است. '+errorMessage(e));}
        trackLocal().catch(function(e){status('اطلاعات محلی ذخیره شد؛ ثبت صف همگام‌سازی انجام نشد و دریافت نسخهٔ دیگر تا تلاش مجدد محافظت می‌شود. '+errorMessage(e));});
      }
      return true;
    }
    return oldSave.apply(this,arguments);
  };root.save=save;
  FB.v3Active=localStorage.getItem('bb_sync_v3_active')==='true';
  FB.v3Paused=localStorage.getItem('bb_sync_v3_paused')==='true';
  function flushNow(){
    if(!FB.v3Active&&localStorage.getItem('bb_sync_v3_active')!=='true')return Promise.resolve({status:'inactive'});
    if(!navigator.onLine){
      status('اینترنت قطع است؛ تغییرات محلی حفظ شدند و پس از اتصال دوباره ارسال می‌شوند.');
      return Promise.resolve({status:'offline'});
    }
    if(flushPromise)return flushPromise;
    flushPromise=(async function(){
      try{
        if(!V3.session){
          var started=await activate();
          if(started&&started.status==='error')return started;
        }
        if(!V3.session)throw new Error('نشست همگام‌سازی افزایشی هنوز آماده نیست؛ اطلاعات محلی حفظ شد.');
        await trackLocal(true);
        return await V3.session.flush();
      }catch(error){return fail(error);}
    })();
    return flushPromise.then(function(result){flushPromise=null;return result;},function(error){flushPromise=null;throw error;});
  }
  root.bbV3FlushNow=flushNow;
  root.bbV3RepairOrderCustomers=repairCustomerOrderJournal;
  async function flushAfterReconnect(){
    if(!FB.v3Active||!V3.session)return;
    try{await flushNow();}
    catch(error){status('بازیابی صف تغییرات انجام نشد؛ داده محلی حفظ شد: '+errorMessage(error));}
  }
  root.addEventListener('online',flushAfterReconnect);
  document.addEventListener('visibilitychange',function(){if(!document.hidden)flushAfterReconnect();});
  if(FB.v3Active&&fbAuthSaved()){
    Promise.resolve().then(function(){return activate();}).catch(fail);
  }
  if(FB.v3Active)status('همگام‌سازی افزایشی فعال است.');
  else if(FB.v3Paused)status('همگام‌سازی قدیمی موقتاً متوقف است؛ برای ادامه مهاجرت یا بازگشت اقدام کنید.');
  else status('برای آماده‌سازی نسخه کم‌مصرف، ابتدا قوانین جدید Firebase باید اضافه شوند.');
})(typeof window!=='undefined'?window:this);
