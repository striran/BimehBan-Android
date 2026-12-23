'use strict';
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {chromium}=require('playwright');
(async()=>{
  const server=spawn('python3',['-m','http.server','4173','--directory','docs'],{stdio:'ignore'});
  let browser;
  try{
    let ready=false;
    for(let i=0;i<40;i++){
      try{const response=await fetch('http://127.0.0.1:4173/');if(response.ok){ready=true;break;}}catch(_){}
      await new Promise(resolve=>setTimeout(resolve,250));
    }
    assert.ok(ready,'local app server did not start');
    browser=await chromium.launch({headless:true});
    const page=await browser.newPage({viewport:{width:390,height:844}});
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto('http://127.0.0.1:4173/#/settings',{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>!!window.BBSyncV3Core&&!!window.BBSyncV3Master&&!!window.BBSyncV3AppAdapter&&!!window.BBSyncV3Storage&&typeof window.bbV3Register==='function',{timeout:15000});
    // Verify the redesigned insurance types page on mobile and desktop before testing Settings.
    await page.goto('http://127.0.0.1:4173/#/types',{waitUntil:'domcontentloaded'});
    await page.locator('.bb-insurance-view').waitFor({state:'visible',timeout:10000});
    assert.ok(await page.locator('.bb-insurance-card').count()>0,'insurance type cards must render');
    assert.equal(await page.locator('[data-a="tadd"]').count(),1,'one clear Add Insurance Type action must be present');
    for(const action of ['dsel2','tfilter','tedit','tdel']){
      assert.ok(await page.locator('.bb-insurance-card [data-a="'+action+'"]').count()>0,'existing insurance action '+action+' must remain available');
    }
    await page.setViewportSize({width:1366,height:900});
    const desktopTypeColumns=await page.locator('.bb-insurance-grid').evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length);
    assert.equal(desktopTypeColumns,2,'insurance cards must use a two-column desktop layout');
    await page.setViewportSize({width:390,height:844});
    const mobileTypeLayout=await page.locator('.bb-insurance-grid').evaluate(el=>({columns:getComputedStyle(el).gridTemplateColumns.split(' ').length,overflow:el.scrollWidth>el.clientWidth}));
    assert.equal(mobileTypeLayout.columns,1,'insurance cards must stack on mobile');
    assert.equal(mobileTypeLayout.overflow,false,'insurance cards must not overflow the mobile viewport');
    // Exercise the new type modal without changing any persistent user data: the browser context is isolated.
    const typesBeforeModal=await page.locator('.bb-insurance-card').count();
    await page.locator('.bb-insurance-view [data-a="tadd"]').click();
    const typeModal=page.locator('.ml.bb-type-modal');
    await typeModal.locator('#ft').waitFor({state:'visible',timeout:10000});
    assert.equal(await typeModal.locator('.bb-type-preview').count(),1,'live type preview must be present');
    await typeModal.locator('#t-n').fill('بیمه بدنه خودرو');
    assert.equal((await typeModal.locator('#tpv .bb-type-preview-copy>b').textContent()).trim(),'بیمه بدنه خودرو','preview must reflect the entered type name');
    assert.equal(await typeModal.locator('#ig .ip.on').getAttribute('data-i'),'car','the type name must still trigger the automatic car icon suggestion');
    assert.ok(await typeModal.locator('#ig .ip').count()>30,'the searchable icon grid must remain available');
    await typeModal.locator('#bb-type-custom-color').evaluate(el=>{el.value='#123456';el.dispatchEvent(new Event('input',{bubbles:true}));});
    const customPreviewStyle=await typeModal.locator('#tpv .bb-type-preview-icon .tile').getAttribute('style');
    assert.ok(customPreviewStyle.includes('#123456'),'custom color must update the live preview');
    assert.equal(await typeModal.locator('#bb-type-color-code').textContent(),'#123456','custom color code must be visible');
    await typeModal.locator('#ft button[type="submit"]').click();
    await page.locator('.ml.bb-type-modal').waitFor({state:'detached',timeout:10000});
    assert.equal(await page.locator('.bb-insurance-card').count(),typesBeforeModal+1,'saving the modal must add exactly one new insurance type');
    const newTypeCard=page.locator('.bb-insurance-card').last();
    assert.ok((await newTypeCard.textContent()).includes('بیمه بدنه خودرو'),'saved type must appear in the insurance types list');
    await newTypeCard.locator('[data-a="tedit"]').click();
    await page.locator('.ml.bb-type-modal #ft').waitFor({state:'visible',timeout:10000});
    assert.equal(await page.locator('.ml.bb-type-modal #t-n').inputValue(),'بیمه بدنه خودرو','edit modal must load the selected type data');
    await page.setViewportSize({width:1366,height:900});
    const desktopModalBox=await page.locator('.ml.bb-type-modal .mwrap').evaluate(el=>{const r=el.getBoundingClientRect();return {width:r.width,left:r.left,right:r.right,viewport:innerWidth};});
    assert.ok(desktopModalBox.width<=820&&desktopModalBox.left>0&&desktopModalBox.right<desktopModalBox.viewport,'type modal must fit the desktop viewport');
    await page.setViewportSize({width:390,height:844});
    const mobileModalBox=await page.locator('.ml.bb-type-modal .mwrap').evaluate(el=>{const r=el.getBoundingClientRect();return {width:r.width,left:r.left,right:r.right,bottom:r.bottom,viewport:innerWidth,height:innerHeight,scroll:document.querySelector('.ml.bb-type-modal .mp').scrollWidth,client:document.querySelector('.ml.bb-type-modal .mp').clientWidth};});
    assert.ok(mobileModalBox.left>=0&&mobileModalBox.right<=mobileModalBox.viewport,'type modal must not overflow on mobile');
    assert.ok(mobileModalBox.bottom<=mobileModalBox.height+1,'mobile modal must fit the screen height');
    assert.ok(mobileModalBox.scroll<=mobileModalBox.client+1,'type modal must not create horizontal overflow on mobile');
    await page.locator('.ml.bb-type-modal .bb-type-modal-footer [data-a="mclose"]').click();
    await page.locator('.ml.bb-type-modal').waitFor({state:'detached',timeout:10000});
    // Verify the redesigned Documents manager, non-destructive preset merge, filters and mobile preview tabs.
    await page.goto('http://127.0.0.1:4173/#/docs',{waitUntil:'domcontentloaded'});
    await page.locator('.bb-doc-page').waitFor({state:'visible',timeout:10000});
    assert.equal(await page.locator('.bb-doc-stats .bb-doc-stat').count(),3,'document manager must show total, required and optional counters');
    assert.ok(await page.locator('.bb-doc-type').count()>0,'document manager must retain the insurance-type selector');
    assert.equal(await page.locator('#docPrev .paper').count(),1,'live printable document preview must remain available');
    await page.locator('[data-a="dadd"]').click();
    const customDoc=page.locator('.bb-doc-item').last();
    const customDocLabel='مدرک آزمایشی امن برای آزمون';
    await customDoc.locator('[data-doc="label"]').fill(customDocLabel);
    await page.locator('#docSearch').fill(customDocLabel);
    assert.equal(await page.locator('.bb-doc-item:visible').count(),1,'document search must filter cards by their current labels');
    await page.locator('[data-a="docfilter"][data-v="required"]').click();
    assert.equal(await page.locator('.bb-doc-item:visible').count(),1,'required filter must show required document cards');
    await page.locator('[data-a="dmerge"]').click();
    assert.equal(await page.locator('.bb-doc-item:visible [data-doc="label"]').inputValue(),customDocLabel,'adding suggested documents must preserve a custom existing document');
    await page.locator('[data-a="docfilter"][data-v="all"]').click();
    await page.locator('#docSearch').fill('');
    await page.setViewportSize({width:390,height:844});
    assert.equal(await page.locator('.bb-doc-preview-pane').isVisible(),false,'mobile documents page must open on the document list tab');
    await page.locator('[data-a="doctab"][data-v="preview"]').click();
    assert.equal(await page.locator('.bb-doc-preview-pane').isVisible(),true,'mobile preview tab must reveal the printable sheet');
    assert.equal(await page.locator('.bb-doc-manager').isVisible(),false,'mobile preview tab must focus on the preview');
    await page.locator('[data-a="doctab"][data-v="list"]').click();
    assert.equal(await page.locator('.bb-doc-manager').isVisible(),true,'mobile list tab must return to document management');
    await page.setViewportSize({width:1366,height:900});
    const docsDesktop=await page.locator('.bb-doc-layout').evaluate(el=>({manager:el.querySelector('.bb-doc-manager').getBoundingClientRect().width,preview:el.querySelector('.bb-doc-preview-pane').getBoundingClientRect().width,overflow:el.scrollWidth>el.clientWidth}));
    assert.ok(docsDesktop.manager>0&&docsDesktop.preview>0,'desktop must show manager and preview side by side');
    assert.equal(docsDesktop.overflow,false,'documents manager must not create desktop horizontal overflow');
    await page.setViewportSize({width:390,height:844});
    await page.goto('http://127.0.0.1:4173/#/settings',{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>!!window.BBSyncV3Core&&!!window.BBSyncV3Master&&!!window.BBSyncV3AppAdapter&&!!window.BBSyncV3Storage&&typeof window.bbV3Register==='function',{timeout:15000});
    // The redesigned Settings home is a category landing page; enter Backup & Security before testing sync controls.
    await page.locator('[data-a="bbsettingscat"][data-cat="backup"]').click();
    await page.waitForFunction(()=>{
      const nav=document.querySelector('#app .bb-settings-nav'),active=nav&&nav.querySelector('button.active');
      if(!nav||!active||nav.scrollWidth<=nav.clientWidth)return false;
      const n=nav.getBoundingClientRect(),a=active.getBoundingClientRect();
      return a.left>=n.left-1&&a.right<=n.right+1;
    },{timeout:10000});
    // Verify the new Settings subcategory cards and the return path before opening the sync panel.
    await page.locator('[data-a="bbsettingscat"][data-cat="appearance"]').click();
    await page.locator('[data-a="bbsettingssection"][data-section="appearance-ui"]').waitFor({state:'visible',timeout:10000});
    await page.locator('[data-a="bbsettingssection"][data-section="appearance-font"]').click();
    await page.locator('#s2').waitFor({state:'visible',timeout:10000});
    await page.locator('[data-a="bbsettingssectionback"]').click();
    await page.locator('[data-a="bbsettingssection"][data-section="appearance-mark"]').click();
    await page.locator('#s11').waitFor({state:'visible',timeout:10000});
    await page.locator('[data-a="bbsettingssectionback"]').click();
    await page.locator('[data-a="bbsettingssection"][data-section="appearance-ui"]').click();
    await page.locator('#s1 [data-a="theme"]').first().waitFor({state:'visible',timeout:10000});
    assert.equal(await page.locator('#s1>.bb-settings-panel-head').isVisible(),false,'the old Appearance title card must not require a second click');
    assert.equal(await page.locator('#s1').evaluate(el=>el.classList.contains('is-collapsed')),false,'the selected Appearance panel must open directly even when its old collapse preference was set');
    assert.equal(await page.locator('#s1>.bb-control-tile').count(),5,'Theme, accent, view mode, currency and text size must each be a direct control card');
    assert.equal(await page.locator('#s1>.bb-preview-tile').count(),1,'live preview must be the sixth direct card');
    assert.equal(await page.locator('#s1>.bb-control-tile[data-appearance-control]').count(),5,'all five Appearance controls must be individually tagged');
    assert.equal(await page.locator('#s1>.bb-preview-tile[data-appearance-control="preview"]').isVisible(),true,'live preview must be visible without expanding a legacy header');
    assert.equal(await page.locator('.bb-settings-view.bb-settings-deep-open .bb-settings-live-intro').isVisible(),false,'the redundant category intro must be removed after a subcategory is selected');
    await page.locator('#s1 [data-a="theme"][data-t="light"]').click();
    assert.equal(await page.locator('#s1>.bb-settings-panel-head').isVisible(),false,'direct layout must remain after a setting is changed and the screen re-renders');
    await page.locator('[data-a="bbsettingssectionback"]').click();
    await page.locator('[data-a="bbsettingscat"][data-cat="messages"]').click();
    await page.waitForFunction(()=>{
      const nav=document.querySelector('#app .bb-settings-nav'),active=nav&&nav.querySelector('button.active');
      if(!nav||!active||active.getAttribute('data-cat')!=='messages')return false;
      const n=nav.getBoundingClientRect(),a=active.getBoundingClientRect();
      return a.left>=n.left-1&&a.right<=n.right+1;
    },{timeout:10000});
    await page.locator('[data-a="bbsettingscat"][data-cat="backup"]').click();
    await page.locator('[data-a="bbsettingssection"][data-section="backup-sync"]').click();
    await page.locator('[data-x="syncguard"]').waitFor({state:'visible',timeout:10000});
    // Verify selectable professional signature/stamp styles and that saved custom artwork is retained.
    await page.locator('#xset .bb-xstyle-signatures').waitFor({state:'visible',timeout:10000});
    assert.equal(await page.locator('#xset .bb-xstyle-signatures [data-x="sigpreset"]').count(),5,'five built-in signature styles must be available');
    assert.equal(await page.locator('#xset .bb-xstyle-stamps [data-x="stamppreset"]').count(),5,'five built-in stamp styles must be available');
    await page.evaluate(()=>{
      const canvas=document.getElementById('xpad'),ctx=canvas.getContext('2d');
      ctx.beginPath();ctx.moveTo(20,82);ctx.bezierCurveTo(55,18,95,100,145,42);ctx.stroke();canvas.__d=1;
    });
    await page.locator('[data-x="sigsave"]').click();
    const savedSignature=await page.evaluate(()=>ST.settings.xsig);
    assert.ok(savedSignature&&savedSignature.startsWith('data:image/png'),'handwritten signature must continue to be saved');
    assert.equal(await page.evaluate(()=>ST.settings.xsigStyle),'custom','saved handwritten signature must become the active custom choice');
    await page.locator('#xset [data-x="sigpreset"][data-v="flow"]').click();
    assert.equal(await page.evaluate(()=>ST.settings.xsigStyle),'flow','built-in signature selection must update the active setting');
    assert.equal(await page.evaluate(()=>ST.settings.xsig),savedSignature,'choosing a built-in signature must preserve the saved handwritten signature');
    await page.locator('#xset [data-x="sigpreset"][data-v="custom"]').click();
    assert.equal(await page.evaluate(()=>ST.settings.xsigStyle),'custom','saved handwritten signature must be selectable again');
    await page.evaluate(()=>{
      ST.settings.xstamp='data:image/svg+xml;charset=utf-8,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><circle cx="10" cy="10" r="8" fill="none" stroke="#123456"/></svg>');
      ST.settings.xstampStyle='custom';save();render();
    });
    const savedStamp=await page.evaluate(()=>ST.settings.xstamp);
    await page.locator('#xset [data-x="stamppreset"][data-v="rect"]').click();
    assert.equal(await page.evaluate(()=>ST.settings.xstampStyle),'rect','rectangular stamp style must be selectable');
    assert.equal(await page.evaluate(()=>ST.settings.xstamp),savedStamp,'choosing a built-in stamp must preserve the uploaded custom stamp');
    await page.locator('#xset [data-x="stamppreset"][data-v="custom"]').click();
    assert.equal(await page.evaluate(()=>ST.settings.xstampStyle),'custom','saved custom stamp must remain selectable');
    const activeSettingsTab=page.locator('#app .bb-settings-nav button.active');
    await activeSettingsTab.scrollIntoViewIfNeeded();
    await page.waitForFunction(()=>{
      const nav=document.querySelector('#app .bb-settings-nav'),active=nav&&nav.querySelector('button.active');
      if(!nav||!active||active.getAttribute('data-cat')!=='backup')return false;
      const n=nav.getBoundingClientRect(),a=active.getBoundingClientRect();
      return a.left>=n.left-1&&a.right<=n.right+1;
    },{timeout:10000});
    const indexedDbResult=await page.evaluate(async()=>{
      const store=window.BBSyncV3Storage.createMetaStore({indexedDB:window.indexedDB,databaseName:'BimehBanProSyncBrowserSmoke'});
      const value={records:{customers:{c1:{value:{name:'آزمایش',photo:'x'.repeat(150000)}}}},settings:{},maps:{},order:{}};
      await store.set(value,'meta');
      const read=await store.get('meta');
      await store.remove('meta');
      store.close();
      return !!read&&read.records.customers.c1.value.photo.length===150000;
    });
    assert.equal(indexedDbResult,true,'large sync metadata must round-trip through browser IndexedDB');
    assert.equal(await page.locator('#app').count(),1,'main app root is missing');
    assert.equal(await page.locator('[data-x="v3ready"]').count(),1,'incremental sync readiness control is missing');
    assert.equal(await page.locator('[data-x="v3pause"]').count(),1,'legacy pause control is missing');
    assert.equal(await page.locator('[data-x="v3activate"]').count(),1,'activation control is missing');
    assert.equal(await page.locator('[data-x="fbmasterlocal"]').count(),1,'safe master-device control is missing');
    assert.equal(await page.locator('#bbv3conflicts').count(),1,'conflict review area is missing');
    assert.equal(await page.locator('[data-x="syncguard"]').count(),1,'backup/sync guard control is missing');
    assert.equal(await page.locator('[data-x="syncnow"]').isVisible(),false,'manual sync must be hidden while controls are locked');
    assert.equal(await page.locator('[data-x="fbmasterlocal"]').isVisible(),false,'cloud master action must be hidden while controls are locked');
    await page.locator('[data-x="syncguard"]').click();
    await page.locator('[data-cf="1"]').click();
    assert.equal(await page.locator('[data-x="syncnow"]').isVisible(),true,'manual sync must appear after confirmed unlock');
    assert.equal(await page.locator('[data-x="fbmasterlocal"]').isVisible(),true,'cloud master action must appear after confirmed unlock');
    await page.locator('[data-x="syncguard"]').click();
    assert.equal(await page.locator('[data-x="syncnow"]').isVisible(),false,'manual sync must hide again when re-locked');
    assert.equal(await page.locator('[data-bbevent-panel]').count(),1,'persistent event log panel is missing');
    assert.equal(await page.locator('[data-bbevent-action="copy"]').count(),1,'copy full log control is missing');
    assert.equal(await page.locator('[data-bbevent-action="download"]').count(),1,'download log control is missing');
    assert.equal(await page.evaluate(()=>typeof window.bbV3TrackLegacyChanges),'function','legacy change tracker bridge must be exported to the v3 module');
    await page.evaluate(()=>{
      window.toast('آزمایش ثبت خطای ماندگار',{type:'bad'});
      window.xstat('آزمایش خطای داخلی همگام‌سازی',true,'نمونه مسیر فنی برای آزمون','آزمون توابع داخلی');
      window.xstat('آزمایش وضعیت ماندگار همگام‌سازی');
    });
    await page.waitForFunction(()=>{
      const text=document.querySelector('[data-bbevent-list]')?.textContent||'';
      return text.includes('آزمایش ثبت خطای ماندگار')&&text.includes('آزمایش خطای داخلی همگام‌سازی');
    });
    const mobileLogLayout=await page.locator('[data-bbevent-panel]').evaluate(panel=>{
      const row=panel.querySelector('.bb-el-first-row');
      const card=row&&row.querySelector('.bb-el-entry');
      const toggle=row&&row.querySelector('[data-bbevent-action="toggle-more"]');
      const more=panel.querySelector('[data-bbevent-more]');
      const a=card&&card.getBoundingClientRect(),b=toggle&&toggle.getBoundingClientRect();
      return {display:row&&getComputedStyle(row).display,cardCount:row?row.querySelectorAll('.bb-el-entry').length:0,
        hasToggle:!!toggle,moreHidden:more?more.hidden:null,sideBySide:!!a&&!!b&&Math.abs(a.top-b.top)<2&&(a.right<=b.left||b.right<=a.left)};
    });
    assert.equal(mobileLogLayout.display,'grid','mobile event log first row must use a stable two-column layout');
    assert.equal(mobileLogLayout.cardCount,1,'only the newest event card must be in the first row');
    assert.equal(mobileLogLayout.hasToggle,true,'the older event cards must have an adjacent expand button');
    assert.equal(mobileLogLayout.moreHidden,true,'older event cards must start collapsed');
    assert.equal(mobileLogLayout.sideBySide,true,'the newest event card and expand button must appear side by side without overlap');
    await page.locator('[data-bbevent-action="toggle-more"]').click();
    assert.equal(await page.locator('[data-bbevent-more]').isVisible(),true,'expand button must reveal older event cards');
    await page.locator('[data-bbevent-action="toggle-more"]').click();
    assert.equal(await page.locator('[data-bbevent-more]').isVisible(),false,'expand button must collapse older event cards again');
    const directLog=await page.evaluate(()=>window.BBEventLog.exportText());
    assert.ok(directLog.includes('نمونه مسیر فنی برای آزمون'),'direct status errors must retain technical details');
    assert.ok(directLog.includes('آزمون توابع داخلی'),'direct status errors must retain their source');
    await page.reload({waitUntil:'domcontentloaded'});
    await page.locator('[data-a="bbsettingscat"][data-cat="backup"]').click();
    await page.locator('[data-a="bbsettingssection"][data-section="backup-sync"]').click();
    await page.waitForSelector('[data-bbevent-panel]',{timeout:10000});
    const persistedLog=await page.evaluate(()=>window.BBEventLog.exportText());
    assert.ok(persistedLog.includes('آزمایش ثبت خطای ماندگار'),'event log must persist after a page reload');
    assert.ok(persistedLog.includes('آزمایش وضعیت ماندگار همگام‌سازی'),'sync status messages must be logged');
    assert.ok(persistedLog.includes('نمونه مسیر فنی برای آزمون'),'technical error details must persist after reload');
    assert.ok(persistedLog.includes('آزمون توابع داخلی'),'internal error source must persist after reload');
    await page.evaluate(()=>localStorage.setItem('bb_sync_v3_active','true'));
    await page.reload({waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>typeof window.save==='function'&&typeof window.bbV3TrackLegacyChanges==='function',{timeout:10000});
    assert.equal(await page.locator('[data-x="syncnow"]').count(),1,'manual Sync Now control must exist');
    await page.waitForFunction(()=>typeof window.bbV3SyncRequest==='function'&&typeof window.bbV3FlushNow==='function',{timeout:10000});
    const gateProbe=await page.evaluate(async()=>{
      const activeBefore=localStorage.getItem('bb_sync_v3_active');
      const request=window.bbV3SyncRequest;
      window.__bbV3FlushCalls=0;
      window.bbV3FlushNow=()=>{window.__bbV3FlushCalls++;return Promise.resolve({status:'drained'});};
      let result=null,error=null;
      try{result=await request(true);}catch(e){error=String(e&&e.message||e);}
      return {activeBefore,activeAfter:localStorage.getItem('bb_sync_v3_active'),requestType:typeof request,
        flushType:typeof window.bbV3FlushNow,calls:window.__bbV3FlushCalls,
        requestSource:String(request).slice(0,260),error,resultStatus:result&&result.status,
        fbActive:window.FB?window.FB.v3Active:null};
    });
    assert.equal(gateProbe.calls,1,'guarded Sync Now probe: '+JSON.stringify(gateProbe));
    const beforeOnline=await page.evaluate(()=>window.__bbV3FlushCalls);
    await page.evaluate(()=>window.dispatchEvent(new Event('online')));
    assert.equal(await page.evaluate(()=>window.__bbV3FlushCalls),beforeOnline+1,'legacy online reconnect callback must also route through v3 incremental flush');
    const v3Save=await page.evaluate(()=>({ok:window.save(),snapshot:JSON.parse(localStorage.getItem('bimehban6')||'null')}));
    assert.equal(v3Save.ok,true,'v3 save wrapper must not fail with a cross-IIFE xtrack reference error');
    assert.ok(v3Save.snapshot&&v3Save.snapshot.data&&Array.isArray(v3Save.snapshot.data.customers),'v3 save must persist the SPA data snapshot locally');
    assert.deepEqual(errors,[],'browser raised JavaScript errors: '+errors.join('; '));
    console.log('Browser smoke passed: v3 saves persist locally and manual/online sync route only through the incremental flush bridge.');
  }finally{
    if(browser)await browser.close();
    server.kill();
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
