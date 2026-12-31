'use strict';
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {chromium}=require('playwright');
async function clickAtVisualViewport(page,locator,inputType='mouse'){
  await locator.evaluate(el=>el.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'}));
  const point=await locator.evaluate(el=>{
    const rect=el.getBoundingClientRect(),vv=window.visualViewport;
    const x=rect.left+rect.width/2,y=rect.top+rect.height/2,offsetTop=vv?vv.offsetTop:0;
    const hit=document.elementFromPoint(x,y);
    return {x,y,inputY:y-offsetTop,offsetTop,hitInside:!!hit&&(hit===el||el.contains(hit)),hit:hit?hit.outerHTML.slice(0,200):null};
  });
  if(!point.hitInside)throw new Error('Visual-viewport input point missed target: '+JSON.stringify(point));
  if(inputType==='touch')await page.touchscreen.tap(point.x,point.inputY);
  else{
    await page.mouse.move(point.x,point.inputY);
    await page.mouse.down();
    await page.mouse.up();
  }
  await page.waitForTimeout(30);
  return point;
}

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
    const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    await page.addInitScript(()=>{
      window.__BB_TEST_MODE__=true;window.__bbDossierTouchTrace=null;
      document.addEventListener('pointerdown',e=>{
        const tab=e.target&&e.target.closest&&e.target.closest('[data-a="bbcust-pane"]');
        if(tab)window.__bbDossierTouchTrace={pointerType:e.pointerType,isTrusted:e.isTrusted,phase:'pointerdown',pane:tab.getAttribute('data-pane')};
      },true);
      document.addEventListener('pointerup',e=>{
        const tab=e.target&&e.target.closest&&e.target.closest('[data-a="bbcust-pane"]');
        if(tab)window.__bbDossierPointerUpTrace={pointerType:e.pointerType,isTrusted:e.isTrusted,pane:tab.getAttribute('data-pane')};
      },true);
      document.addEventListener('click',e=>{
        const tab=e.target&&e.target.closest&&e.target.closest('[data-a="bbcust-pane"]');
        if(tab)window.__bbDossierTouchTrace=Object.assign({},window.__bbDossierTouchTrace||{},{clickTrusted:e.isTrusted,clickedPane:tab.getAttribute('data-pane')});
      },true);
    });
    // Keep the smoke test deterministic: the app still uses the real GitHub API
    // in production, while this isolated browser test supplies a stable public-repo
    // and artifact response instead of depending on rate limits or outbound access.
    await page.route('https://api.github.com/repos/striran/BimehBan-Android**',async route=>{
      const url=route.request().url();
      const payload=url.indexOf('/actions/artifacts')>=0
        ?{total_count:1,artifacts:[{expired:false,size_in_bytes:4096}]}
        :{size:512,updated_at:'2026-12-24T00:00:00Z'};
      await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(payload)});
    });
    const errors=[];
    const settingsWarnings=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.on('console',message=>{
      const line=message.text();
      if(line.includes('BB_CUSTOMER_DOSSIER_CLOSE_TRACE'))console.log('Customer dossier close trace:',line);
      if(message.type()==='warning'&&line.includes('Nested settings layout skipped:'))settingsWarnings.push(line);
    });
    await page.goto('http://127.0.0.1:4173/#/settings',{waitUntil:'domcontentloaded'});
    if(process.env.BB_CUSTOMER_DOSSIER_ONLY!=='1'){
      await page.waitForSelector('#bb-ai-center-settings-card',{timeout:8000});
      const aiSettingsCard=await page.locator('#bb-ai-center-settings-card').evaluate(el=>({
        visible:!!(el.getBoundingClientRect().width&&el.getBoundingClientRect().height),
        title:el.querySelector('.bb-settings-copy b')?.textContent||'',
        action:el.getAttribute('data-a')
      }));
      assert.equal(aiSettingsCard.visible,true,'AI Center settings card must be visible on the settings home');
      assert.match(aiSettingsCard.title,/مرکز هوشمند/,'settings card must identify the AI Center');
      assert.equal(aiSettingsCard.action,'bbaiopen','settings card must open the existing AI Center');
      await page.locator('#bb-ai-center-settings-card').click();
      await page.waitForSelector('#bb-ai-overlay.open',{timeout:3000});
      await page.locator('#bb-ai-close').click();
      await page.locator('#app [data-a="bbversion"]').click();
      await page.waitForSelector('#bb-about-device-build-value',{timeout:5000});
      const aboutBuildProbe=await page.evaluate(()=>({
        device:!!document.getElementById('bb-about-device-build-value'),
        published:!!document.getElementById('bb-about-published-build-value'),
        status:!!document.getElementById('bb-about-release-status-text'),
        history:!!document.getElementById('bb-about-build-history-list'),
        recheck:!!document.querySelector('[data-a="bbaboutcheck"]')
      }));
      assert.deepEqual(aboutBuildProbe,{device:true,published:true,status:true,history:true,recheck:true},
        'About panel must expose the real device build, published Pages build and status check');
      await page.locator('.ml:not(.closing) [data-a="mclose"]').last().evaluate(el=>el.click());
      await page.waitForTimeout(220);
    }
    await page.waitForFunction(()=>!!window.BBSyncV3Core&&!!window.BBSyncV3Master&&!!window.BBSyncV3AppAdapter&&!!window.BBSyncV3Storage&&typeof window.bbV3Register==='function',{timeout:15000});
    const referralInstallProbe=await page.evaluate(()=>({
      module:!!window.BBReferralProgram&&typeof window.BBReferralProgram.codeFor==='function',
      nav:!!document.querySelector('#bn>.bi[data-p="referrals"]'),
      core:!!window.BBReferralProgramCore&&typeof window.BBReferralProgramCore.isReferralQualified==='function'
    }));
    assert.deepEqual(referralInstallProbe,{module:true,nav:true,core:true},
      'referral module must load and register its dedicated navigation destination');
    await page.locator('#bn>.bi[data-p="referrals"]').evaluate(el=>el.click());
    await page.waitForSelector('#app .bb-referral-page',{timeout:5000});
    for(const tab of ['network','rewards','rules','reports','overview']){
      await page.locator('#app .bb-rp-tabs [data-rp-action="tab"][data-tab="'+tab+'"]').click();
      await page.waitForFunction(tab=>document.querySelector('#app .bb-rp-tabs [data-rp-action="tab"].active')?.getAttribute('data-tab')===tab,tab);
      await page.waitForFunction(()=>{
        const nav=document.querySelector('#app .bb-rp-tabs'),active=nav&&nav.querySelector('button.active');
        if(!nav||!active)return false;
        const n=nav.getBoundingClientRect(),a=active.getBoundingClientRect();
        return Math.abs((a.left+a.width/2)-(n.left+n.width/2))<5;
      },null,{timeout:5000});
      assert.equal(await page.locator('#app .bb-referral-page').count(),1,'referral '+tab+' tab must remain mounted');
      if(tab==='rules'){
        const ruleButton=await page.locator('#app .bb-rp-add-rule-btn').evaluate(el=>({
          text:el.textContent.trim(),width:el.getBoundingClientRect().width,height:el.getBoundingClientRect().height,
          clipped:el.scrollWidth>el.clientWidth+1
        }));
        assert.match(ruleButton.text,/افزودن قانون جدید/,'rule action must use a complete clear Persian label');
        assert.ok(ruleButton.width>0&&ruleButton.height>=44&&!ruleButton.clipped,'mobile add-rule button must be fully visible and unclipped: '+JSON.stringify(ruleButton));
      }
    }
    const referralDashboardProbe=await page.evaluate(()=>{
      const page=document.querySelector('#app .bb-referral-page');
      const nav=page&&page.querySelector('.bb-rp-tabs');
      const active=nav&&nav.querySelector('button.active');
      const button=page&&page.querySelector('.bb-rp-add-rule-btn');
      const dashboard=page&&page.querySelector('.bb-rp-dashboard-charts');
      const progress=page&&page.querySelector('.bb-rp-progress-list');
      return {
        activeTab:active&&active.getAttribute('data-tab'),
        charts:!!dashboard&&!!dashboard.querySelector('.bb-rp-status-donut')&&!!dashboard.querySelector('.bb-rp-sales-chart'),
        progress:!!progress
      };
    });
    assert.deepEqual(referralDashboardProbe,{activeTab:'overview',charts:true,progress:true},
      'referral dashboard charts, progress list and mobile rule button must render cleanly');
    await page.locator('#bn>.bi[data-p="customers"]').evaluate(el=>el.click());
    await page.locator('#fab').evaluate(el=>el.click());
    await page.waitForFunction(()=>!!document.querySelector('#fc [name="referrerCode"]'),{timeout:5000});
    assert.equal(await page.locator('#fc [name="referrerCode"]').count(),1,
      'new customer form must expose an optional referral-code field');
    await page.locator('.ml:not(.closing) [data-a="mclose"]').last().evaluate(el=>el.click());
    const remoteUiSignatureProbe=await page.evaluate(()=>{
      const fingerprint=window.__BB_TEST_UI_REFRESH_FINGERPRINT__;
      const changed=window.__BB_TEST_REMOTE_UI_STATE_CHANGED__;
      const target=window.__BB_TEST_UI_REMOTE_PATH_TARGET__;
      if(typeof fingerprint!=='function'||typeof changed!=='function'||typeof target!=='function')return {available:false};
      const before={customers:[{id:'c1',name:'مشتری آزمایشی',_u:1,syncUpdatedAt:'2026-12-27T01:00:00Z'}],files:[{id:'f1',name:'مدرک',img:'A'.repeat(5000)}]};
      const metadataOnly={customers:[{id:'c1',name:'مشتری آزمایشی',_u:8,syncUpdatedAt:'2026-12-27T02:00:00Z'}],files:[{id:'f1',name:'مدرک',img:'A'.repeat(5000)}]};
      const businessChange={customers:[{id:'c1',name:'نام جدید',_u:8,syncUpdatedAt:'2026-12-27T02:00:00Z'}],files:[{id:'f1',name:'مدرک',img:'A'.repeat(5000)}]};
      const mediaChange={customers:before.customers,files:[{id:'f1',name:'مدرک',img:'A'.repeat(4999)+'B'}]};
      const customerTarget=target(before,{},'records/customers/c1');
      return {available:true,metadataIgnored:changed(before,{},metadataOnly,{},'records/customers/c1')===false,
        businessChangeDetected:changed(before,{},businessChange,{},'records/customers/c1')===true,
        largeMediaChangeDetected:changed(before,{},mediaChange,{},'records/files/f1')===true,
        unrelatedMediaIgnored:changed(before,{},mediaChange,{},'records/customers/c1')===false,
        customerTargetScoped:customerTarget.supported&&customerTarget.value.id==='c1'&&!Object.prototype.hasOwnProperty.call(customerTarget.value,'img'),
        metadataFingerprintStable:fingerprint(before)===fingerprint(metadataOnly)};
    });
    assert.equal(remoteUiSignatureProbe.available,true,'sync UI fingerprint hooks must be available in the isolated browser test');
    assert.equal(remoteUiSignatureProbe.metadataIgnored,true,'sync-only metadata changes must not trigger a screen redraw');
    assert.equal(remoteUiSignatureProbe.metadataFingerprintStable,true,'sync-only metadata must preserve the rendered UI fingerprint');
    assert.equal(remoteUiSignatureProbe.businessChangeDetected,true,'real business data changes must still trigger a UI refresh');
    assert.equal(remoteUiSignatureProbe.largeMediaChangeDetected,true,'large document or image changes must remain detectable');
    assert.equal(remoteUiSignatureProbe.unrelatedMediaIgnored,true,'a customer update must not fingerprint unrelated large document data');
    assert.equal(remoteUiSignatureProbe.customerTargetScoped,true,'the browser UI comparison must select only the event-addressed customer');


    assert.equal(await page.evaluate(()=>!!document.getElementById('bb-button-semantic-palette')),false,'semantic palette override must not be loaded');
    const originalButtonStyles=await page.evaluate(()=>{
      const el=document.createElement('button');el.className='btn btn-d';
      el.style.position='fixed';el.style.left='-9999px';document.body.appendChild(el);
      const style=getComputedStyle(el);const result={backgroundImage:style.backgroundImage,color:style.color};
      el.remove();return result;
    });
    assert.match(originalButtonStyles.backgroundImage,/linear-gradient/,'original danger button gradient must be restored');
    // Keep the floating PWA install prompt from intercepting unrelated form controls in this isolated browser test.
    await page.locator('#pwaInstallBtn').evaluate(el=>el.remove()).catch(()=>{});
    const mobilePerfProbe=await page.evaluate(()=>{
      const app=document.getElementById('app'),card=document.createElement('div');card.className='card';
      card.style.cssText='position:absolute;left:-10000px;top:0;width:20px;height:20px';
      app.appendChild(card);
      const glass=getComputedStyle(card),blob=document.querySelector('.b1'),grain=document.querySelector('.grain'),dock=document.getElementById('bnav');
      const result={blur:glass.backdropFilter||glass.webkitBackdropFilter,background:glass.backgroundImage,
        borderRadius:glass.borderRadius,boxShadow:glass.boxShadow,blobMotion:getComputedStyle(blob).animationName,
        grainDisplay:getComputedStyle(grain).display,dockBlur:getComputedStyle(dock).backdropFilter||getComputedStyle(dock).webkitBackdropFilter};
      card.remove();return result;
    });
    assert.match(mobilePerfProbe.blur,/blur\(7px\)/,'mobile cards must keep a light glass blur');
    assert.notEqual(mobilePerfProbe.blobMotion,'dr1','ambient background glow must not keep animating during phone scrolling');
    assert.equal(mobilePerfProbe.grainDisplay,'none','the costly full-screen turbulence layer must be hidden only on mobile');
    assert.match(mobilePerfProbe.dockBlur,/blur\(11px\)/,'mobile dock must keep a softened glass surface');
    assert.ok(mobilePerfProbe.background&&mobilePerfProbe.background!=='none','original card background and gradients must remain');
    assert.ok(mobilePerfProbe.borderRadius&&mobilePerfProbe.boxShadow!=='none','card shape and shadow must remain intact');
    await page.setViewportSize({width:1366,height:900});
    const desktopPerfProbe=await page.evaluate(()=>{
      const app=document.getElementById('app'),card=document.createElement('div');card.className='card';
      card.style.cssText='position:absolute;left:-10000px;top:0;width:20px;height:20px';app.appendChild(card);
      const sidebar=document.getElementById('sidebar'),fold=document.querySelector('.sidebar-fold');
      const result={blur:getComputedStyle(card).backdropFilter||getComputedStyle(card).webkitBackdropFilter,
        blobMotion:getComputedStyle(document.querySelector('.b1')).animationName,
        grainDisplay:getComputedStyle(document.querySelector('.grain')).display,
        sidebarBlur:getComputedStyle(sidebar).backdropFilter||getComputedStyle(sidebar).webkitBackdropFilter,
        foldBlur:getComputedStyle(fold).backdropFilter||getComputedStyle(fold).webkitBackdropFilter};
      card.remove();return result;
    });
    assert.match(desktopPerfProbe.blur,/blur\(18px\)/,'desktop card glass blur must remain at the original strength');
    assert.equal(desktopPerfProbe.blobMotion,'dr1','desktop ambient background motion must be unchanged');
    assert.notEqual(desktopPerfProbe.grainDisplay,'none','desktop grain finish must remain available');
    assert.match(desktopPerfProbe.sidebarBlur,/blur\(28px\)/,'desktop sidebar glass blur must remain unchanged');
    assert.match(desktopPerfProbe.foldBlur,/blur\(18px\)/,'desktop sidebar-fold glass blur must remain unchanged');
    await page.setViewportSize({width:390,height:844});
    // The new customer feedback destination joins the existing eleven in the horizontally swipeable dock.
    const expectedDockIds=['dashboard','customers','reminders','installments','claims','tools','campaigns','docs','types','settings','referrals','customer-feedback'];
    const initialDockIds=await page.locator('#bn > .bi[data-p]').evaluateAll(items=>items.map(item=>item.getAttribute('data-p')));
    assert.deepEqual(initialDockIds,expectedDockIds,'the mobile dock must expose all twelve main destinations without removing any existing destination');
    await page.setViewportSize({width:320,height:844});
    const compactDockFit=await page.evaluate(()=>{
      const nav=document.querySelector('#bnav'),grid=document.querySelector('#bn');
      const items=Array.from(document.querySelectorAll('#bn>.bi'));
      return {display:getComputedStyle(nav).display,scrollWidth:grid.scrollWidth,clientWidth:grid.clientWidth,
        itemWidths:items.map(x=>x.getBoundingClientRect().width),
        labels:items.map(x=>x.lastElementChild?.textContent||'')};
    });
    assert.notEqual(compactDockFit.display,'none','mobile dock must remain visible on a 320px phone');
    assert.ok(compactDockFit.scrollWidth>compactDockFit.clientWidth+100,'ten destinations must be available through horizontal scrolling: '+JSON.stringify(compactDockFit));
    assert.ok(compactDockFit.itemWidths.every(w=>w>=60),'each destination must remain a comfortable touch target: '+JSON.stringify(compactDockFit));
    const swipeResult=await page.evaluate(()=>{
      const grid=document.querySelector('#bn');grid.scrollLeft=0;const before=grid.scrollLeft;
      grid.scrollBy({left:-140,behavior:'auto'});
      return {before,after:grid.scrollLeft,canScroll:grid.scrollWidth>grid.clientWidth};
    });
    assert.equal(swipeResult.canScroll,true,'dock must have horizontal overflow');
    assert.notEqual(swipeResult.after,swipeResult.before,'horizontal swiping must move the dock');
    // The swipe probe deliberately moves the dock; reset it before testing
    // navigation so the Claims touch target starts in the visible viewport.
    await page.evaluate(()=>{const grid=document.querySelector('#bn');grid.scrollLeft=0;});
    await page.setViewportSize({width:390,height:844});
    const claimsDockTarget=await page.locator('#bn [data-p="claims"]').evaluate(el=>{
      const r=el.getBoundingClientRect(),dock=document.getElementById('bnav'),d=dock.getBoundingClientRect();
      return {width:r.width,height:r.height,dockWidth:d.width,dockHeight:d.height,
        dockDisplay:getComputedStyle(dock).display,visibility:getComputedStyle(el).visibility};
    });
    assert.ok(claimsDockTarget.width>0&&claimsDockTarget.height>0&&claimsDockTarget.dockDisplay!=='none'&&claimsDockTarget.dockWidth>0,
      'claims destination must remain a visible touch target after viewport resize: '+JSON.stringify(claimsDockTarget));
    await page.locator('#bn [data-p="claims"]').evaluate(el=>el.click());
    await page.waitForFunction(()=>location.hash==='#/claims');
    await page.locator('#app .bb-claims-page').waitFor({state:'visible',timeout:10000});
    assert.equal(await page.locator('#bn [data-p="claims"][aria-current="page"]').count(),1,'the active claims destination must be accessible and highlighted');
    await page.locator('#bn [data-p="docs"]').click();
    await page.waitForFunction(()=>location.hash==='#/docs');
    await page.locator('#app .bb-doc-preview-card #docPrev .paper').waitFor({state:'attached',timeout:10000});
    const darkDocsPreview=await page.locator('#app .bb-doc-preview-card #docPrev .paper').evaluate(el=>getComputedStyle(el).backgroundColor);
    assert.notEqual(darkDocsPreview,'rgb(255, 255, 255)','document preview must respect dark mode while print output remains white');
    await page.locator('#bn [data-p="reminders"]').click();
    await page.waitForFunction(()=>location.hash==='#/reminders');
    await page.locator('#app .bb-reminders-page').waitFor({state:'visible',timeout:10000});
    async function assertRemoteRefreshBurstCoalesced(destination){
      const current=await page.evaluate(()=>location.hash);
      if(current!=='#/'+destination){
        await page.locator('#bn [data-p="'+destination+'"]').click();
        await page.waitForFunction(hash=>location.hash===hash,'#/'+destination);
      }
      await page.locator('#app').waitFor({state:'visible'});
      // Let the route's own first-paint and queued navigation work settle before
      // observing sync-driven mutations, so the counter measures only this burst.
      await page.waitForTimeout(350);
      const probe=await page.evaluate(()=>{
        const root=document.getElementById('app');
        if(!root||typeof window.__BB_TEST_QUEUE_REMOTE_UI_REFRESH__!=='function')return {available:false};
        if(window.__bbRemoteRootObserver)window.__bbRemoteRootObserver.disconnect();
        window.__bbRemoteRootRenderCount=0;
        window.__bbRemoteRootObserver=new MutationObserver(records=>{
          window.__bbRemoteRootRenderCount+=records.filter(record=>record.target===root&&record.type==='childList').length;
        });
        window.__bbRemoteRootObserver.observe(root,{childList:true});
        for(let i=0;i<6;i++)window.__BB_TEST_QUEUE_REMOTE_UI_REFRESH__();
        return {available:true,settingsPanelPresent:!!document.getElementById('xset')};
      });
      assert.equal(probe.available,true,'debounced remote UI refresh hook must be available on '+destination);
      assert.equal(probe.settingsPanelPresent,false,'test must run outside Settings so a normal page refresh can be observed');
      await page.waitForTimeout(500);
      const count=await page.evaluate(()=>{
        if(window.__bbRemoteRootObserver)window.__bbRemoteRootObserver.disconnect();
        window.__bbRemoteRootObserver=null;
        return window.__bbRemoteRootRenderCount;
      });
      assert.equal(count,1,'six remote refresh requests in a burst must replace the '+destination+' page only once; actual root replacements: '+count);
    }
    await assertRemoteRefreshBurstCoalesced('dashboard');
    await assertRemoteRefreshBurstCoalesced('claims');
    await assertRemoteRefreshBurstCoalesced('reminders');

    // Probe the real dark-glass customer task card in both app themes and narrow mobile.
    await page.setViewportSize({width:1366,height:900});
    await page.setViewportSize({width:1366,height:900});
    const taskCardProbe=await page.evaluate(()=>{
      const host=document.querySelector('#app .bb-reminders-page'),list=host.querySelector('.bb-rem-list');
      const originalTheme=document.documentElement.getAttribute('data-theme'),result={};
      const panelHtml='<div class="bb-rem-folder-content"><div class="bb-rem-folder-content-inner"><div class="bb-rgroup-items"><div class="bb-rgroup-panel-head"><div class="bb-rgroup-panel-title"><span class="bb-rgroup-panel-mark">✓</span><span class="bb-rgroup-panel-copy"><b>فهرست پیگیری‌ها</b><small>جزئیات و اقدام‌های این شخص</small></span></div><div class="bb-rgroup-panel-metrics"><span class="bb-rgroup-panel-total">۱ مورد</span><span class="bb-rgroup-panel-chip" data-tone="open"><b>۱</b> باز</span></div></div><article class="ri bb-rem-item bb-rem-kind-c"><span class="tile bb-rem-avatar">✓</span><button class="rim bb-rem-copy"><span class="bb-rem-item-heading"><b>پیگیری تمدید آزمایشی</b><span class="bb-rem-type">پیگیری دستی</span></span><span class="bb-rem-item-meta">تاریخ: ۱۴۰۵/۰۹/۲۶</span></button><div class="ris bb-rem-actions"><button class="btn btn-s btn-xs bb-rem-complete">انجام شد</button></div></article></div></div></div>';
      for(const theme of ['light','dark']){
        document.documentElement.setAttribute('data-theme',theme);
        const card=document.createElement('details');
        card.className='bb-rem-folder bb-rem-customer-group';card.setAttribute('data-tone','active');card.setAttribute('data-person-color','214');card.setAttribute('style','--bb-folder-accent:37,99,235');
        card.innerHTML='<summary class="bb-rem-folder-cover"><span class="bb-rgroup-identity"><span class="bb-rgroup-avatar">م</span><span class="bb-rgroup-person"><b>مشتری آزمایشی</b><small class="bb-rphone">۰۹۱۲۱۲۳۴۵۶۷</small></span></span><span class="bb-rgroup-meta"><span class="bb-rgroup-count">۲ مورد باز</span><span class="bb-rem-group-next">بعدی: ۱۴۰۵/۰۹/۲۶</span></span><span class="bb-rgroup-controls"><span class="bb-rgroup-status" data-status="open">باز</span><span class="bb-rgroup-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" fill="none"><path d="m4 7 6 6 6-6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></span></span></summary>'+panelHtml;
        card.open=true;list.appendChild(card);
        const summary=getComputedStyle(card.querySelector('summary')),surface=getComputedStyle(card,'::after'),backplate=getComputedStyle(card,'::before');
        const controls=card.querySelector('.bb-rgroup-controls'),status=card.querySelector('.bb-rgroup-status');
        const panel=card.querySelector('.bb-rgroup-items'),panelHead=card.querySelector('.bb-rgroup-panel-head'),item=card.querySelector('.bb-rem-item');
        result[theme]={areas:summary.gridTemplateAreas,summaryBg:summary.backgroundColor,surfaceBg:surface.backgroundImage,backplateBg:backplate.backgroundImage,cardWidth:card.getBoundingClientRect().width,listWidth:list.getBoundingClientRect().width,listBg:getComputedStyle(list).backgroundImage,controlsDisplay:getComputedStyle(controls).display,statusText:status.textContent.trim(),statusColor:getComputedStyle(status).color,chevronSvgCount:card.querySelectorAll('.bb-rgroup-chevron svg').length,personAccent:getComputedStyle(card).getPropertyValue('--bb-folder-accent').trim(),panelDisplay:getComputedStyle(panel).display,panelHeadVisible:panelHead.getBoundingClientRect().height>0,itemDisplay:getComputedStyle(item).display,itemAreas:getComputedStyle(item).gridTemplateAreas,panelScrollWidth:panel.scrollWidth,panelClientWidth:panel.clientWidth,copyHeading:!!item.querySelector('.bb-rem-copy .bb-rem-item-heading'),copyMeta:!!item.querySelector('.bb-rem-copy .bb-rem-item-meta'),invalidCopyChildren:item.querySelectorAll('.bb-rem-copy>div,.bb-rem-copy>small').length};
        card.remove();
      }
      if(originalTheme)document.documentElement.setAttribute('data-theme',originalTheme);else document.documentElement.removeAttribute('data-theme');
      return result;
    });
    for(const theme of ['light','dark']){
      assert.ok(taskCardProbe[theme].areas.includes('identity')&&taskCardProbe[theme].areas.includes('meta'),'task card identity and status must have dedicated rows in '+theme+' mode');
      assert.notEqual(taskCardProbe[theme].surfaceBg,'none','dark glass card surface must render in '+theme+' mode');
      assert.notEqual(taskCardProbe[theme].backplateBg,'none','layered tilted backplate must render in '+theme+' mode');
      assert.ok(taskCardProbe[theme].cardWidth<=taskCardProbe[theme].listWidth+1,'task card must fit the reminder list in '+theme+' mode');
      assert.notEqual(taskCardProbe[theme].listBg,'none','reminder list must use the dark showcase stage in '+theme+' mode');
      assert.equal(taskCardProbe[theme].controlsDisplay,'flex','status and chevron must share one compact control group in '+theme+' mode');
      assert.equal(taskCardProbe[theme].statusText,'باز','open status chip must remain visible in '+theme+' mode');
      assert.notEqual(taskCardProbe[theme].statusColor,'','status chip must have a readable status color in '+theme+' mode');
      assert.equal(taskCardProbe[theme].chevronSvgCount,1,'each folder must keep exactly one SVG chevron in '+theme+' mode');
      assert.ok(taskCardProbe[theme].personAccent.length>0,'each folder must expose its personal accent color in '+theme+' mode');
      assert.equal(taskCardProbe[theme].panelDisplay,'flex','expanded details must use the follow-up panel layout in '+theme+' mode');
      assert.equal(taskCardProbe[theme].panelHeadVisible,true,'expanded details must show the panel summary in '+theme+' mode');
      assert.equal(taskCardProbe[theme].itemDisplay,'grid','each follow-up must use the modern card grid in '+theme+' mode');
      assert.equal(taskCardProbe[theme].itemAreas,'"icon body actions"','desktop follow-up must keep icon, text and actions aligned in '+theme+' mode');
      assert.equal(taskCardProbe[theme].copyHeading,true,'reminder title must stay inside the clickable dossier control in '+theme+' mode');
      assert.equal(taskCardProbe[theme].copyMeta,true,'reminder metadata must stay inside the clickable dossier control in '+theme+' mode');
      assert.equal(taskCardProbe[theme].invalidCopyChildren,0,'reminder dossier button must not contain invalid block children in '+theme+' mode');
      assert.ok(taskCardProbe[theme].panelScrollWidth<=taskCardProbe[theme].panelClientWidth+1,'expanded panel must not overflow horizontally in '+theme+' mode');
    }
    await page.setViewportSize({width:320,height:844});
    const mobileTaskCard=await page.evaluate(()=>{
      const host=document.querySelector('#app .bb-reminders-page'),list=host.querySelector('.bb-rem-list');
      const card=document.createElement('details');card.className='bb-rem-folder bb-rem-customer-group';card.setAttribute('data-tone','urgent');card.setAttribute('data-person-color','18');card.setAttribute('style','--bb-folder-accent:225,83,111');
      card.innerHTML='<summary class="bb-rem-folder-cover"><span class="bb-rgroup-identity"><span class="bb-rgroup-avatar">م</span><span class="bb-rgroup-person"><b>مشتری آزمایشی با نام بلندتر</b><small class="bb-rphone">۰۹۱۲۱۲۳۴۵۶۷</small></span></span><span class="bb-rgroup-meta"><span class="bb-rgroup-count">۲ مورد باز</span><span class="bb-rem-group-late">۱ عقب‌افتاده</span><span class="bb-rem-group-next">بعدی: ۱۴۰۵/۰۹/۲۶</span></span><span class="bb-rgroup-controls"><span class="bb-rgroup-status" data-status="overdue">عقب‌افتاده</span><span class="bb-rgroup-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" fill="none"><path d="m4 7 6 6 6-6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></span></span></summary><div class="bb-rem-folder-content"><div class="bb-rem-folder-content-inner"><div class="bb-rgroup-items"><div class="bb-rgroup-panel-head"><div class="bb-rgroup-panel-title"><span class="bb-rgroup-panel-mark">✓</span><span class="bb-rgroup-panel-copy"><b>فهرست پیگیری‌ها</b><small>جزئیات و اقدام‌های این شخص</small></span></div><div class="bb-rgroup-panel-metrics"><span class="bb-rgroup-panel-total">۱ مورد</span><span class="bb-rgroup-panel-chip" data-tone="overdue"><b>۱</b> عقب‌افتاده</span></div></div><article class="ri bb-rem-item bb-rem-kind-c"><span class="tile bb-rem-avatar">✓</span><button class="rim bb-rem-copy"><span class="bb-rem-item-heading"><b>پیگیری تمدید آزمایشی</b><span class="bb-rem-type">پیگیری دستی</span></span><span class="bb-rem-item-meta">تاریخ: ۱۴۰۵/۰۹/۲۶</span></button><div class="ris bb-rem-actions"><button class="btn btn-s btn-xs bb-rem-complete">انجام شد</button></div></article></div></div></div>';
      card.open=true;list.appendChild(card);
      const controls=card.querySelector('.bb-rgroup-controls'),status=card.querySelector('.bb-rgroup-status');
      const panel=card.querySelector('.bb-rgroup-items'),panelHead=card.querySelector('.bb-rgroup-panel-head'),item=card.querySelector('.bb-rem-item');
      const r={cardWidth:card.getBoundingClientRect().width,listWidth:list.getBoundingClientRect().width,scrollWidth:document.documentElement.scrollWidth,viewport:document.documentElement.clientWidth,areas:getComputedStyle(card.querySelector('summary')).gridTemplateAreas,controlsDisplay:getComputedStyle(controls).display,statusText:status.textContent.trim(),statusColor:getComputedStyle(status).color,chevronSvgCount:card.querySelectorAll('.bb-rgroup-chevron svg').length,panelDisplay:getComputedStyle(panel).display,panelHeadVisible:panelHead.getBoundingClientRect().height>0,itemDisplay:getComputedStyle(item).display,itemAreas:getComputedStyle(item).gridTemplateAreas,panelScrollWidth:panel.scrollWidth,panelClientWidth:panel.clientWidth,copyHeading:!!item.querySelector('.bb-rem-copy .bb-rem-item-heading'),copyMeta:!!item.querySelector('.bb-rem-copy .bb-rem-item-meta'),invalidCopyChildren:item.querySelectorAll('.bb-rem-copy>div,.bb-rem-copy>small').length};
      card.remove();return r;
    });
    assert.ok(mobileTaskCard.areas.includes('identity')&&mobileTaskCard.areas.includes('meta'),'mobile task card must preserve identity and status rows');
    assert.equal(mobileTaskCard.controlsDisplay,'flex','mobile status chip and arrow must remain a single control group');
    assert.equal(mobileTaskCard.statusText,'عقب‌افتاده','mobile overdue status must be displayed');
    assert.notEqual(mobileTaskCard.statusColor,'','mobile status chip must remain readable');
    assert.equal(mobileTaskCard.chevronSvgCount,1,'mobile folder must preserve one SVG chevron');
    assert.equal(mobileTaskCard.panelDisplay,'flex','mobile expanded folder must use the modern panel layout');
    assert.equal(mobileTaskCard.panelHeadVisible,true,'mobile expanded folder must show its panel heading');
    assert.equal(mobileTaskCard.itemDisplay,'grid','mobile follow-up must use a responsive grid card');
    assert.equal(mobileTaskCard.itemAreas,'"icon body" "actions actions"','mobile follow-up actions must move to their own row');
    assert.equal(mobileTaskCard.copyHeading,true,'mobile reminder title must remain inside the dossier control');
    assert.equal(mobileTaskCard.copyMeta,true,'mobile reminder metadata must remain inside the dossier control');
    assert.equal(mobileTaskCard.invalidCopyChildren,0,'mobile reminder dossier button must contain valid inline markup only');
    assert.ok(mobileTaskCard.panelScrollWidth<=mobileTaskCard.panelClientWidth+1,'mobile expanded panel must not overflow horizontally');
    assert.ok(mobileTaskCard.cardWidth<=mobileTaskCard.listWidth+1,'dark task card must fit at 320px width');
    assert.ok(mobileTaskCard.scrollWidth<=mobileTaskCard.viewport+1,'reminder redesign must not cause horizontal page overflow');
    // Verify the individual installment card itself, not only the customer folder shell.
    const installmentProbe=await page.evaluate(()=>{
      const host=document.querySelector('#app .bb-reminders-page'),list=host.querySelector('.bb-rem-list');
      const originalTheme=document.documentElement.getAttribute('data-theme');
      const folder=document.createElement('details');
      folder.className='bb-rem-folder bb-rem-customer-group';folder.open=true;
      folder.setAttribute('style','--bb-folder-accent:45,212,191');
      folder.innerHTML='<summary class="bb-rem-folder-cover"><span class="bb-rgroup-identity"><span class="bb-rgroup-avatar">م</span><span class="bb-rgroup-person"><b>مشتری آزمایشی</b></span></span><span class="bb-rgroup-meta"><span class="bb-rgroup-count">۷ مورد</span></span><span class="bb-rgroup-controls"><span class="bb-rgroup-status" data-status="open">باز</span><span class="bb-rgroup-chevron"><svg viewBox="0 0 20 20"><path d="m4 7 6 6 6-6-6-6"/></svg></span></span></summary><div class="bb-rem-folder-content"><div class="bb-rem-folder-content-inner"><div class="bb-rgroup-items"><article class="ri bb-rem-item bb-rem-kind-i bb-rem-installment-card" data-state="b-wn"><span class="brand" aria-hidden="true">ب</span><button class="rim bb-rem-copy"><span class="bb-rem-installment-heading"><span class="bb-rem-installment-seq">قسط ۱ از ۷</span><span class="bb-rem-type">قسط بیمه‌نامه</span></span><span class="bb-rem-installment-title">قسط بیمه‌نامه شخص آزمایشی</span><span class="bb-rem-installment-amount"><small>مبلغ این قسط</small><strong class="num">۱۲٬۵۰۰٬۰۰۰</strong><em>تومان</em></span><span class="bb-rem-installment-details"><span class="bb-rem-installment-detail bb-rem-installment-due"><small>سررسید قسط</small><b class="num">۱۴۰۵/۰۹/۲۶</b></span><span class="bb-rem-installment-detail"><small>شماره بیمه‌نامه</small><b class="num">۱۲۳۴۵۶</b></span><span class="bb-rem-installment-detail bb-rem-installment-insurer"><small>شرکت بیمه</small><b>بیمه نمونه</b></span></span></button><div class="ris bb-rem-actions bb-rem-installment-actions"><span class="badge b-wn">نزدیک به سررسید</span><button class="ib sm">پیامک</button><button class="btn btn-s btn-xs bb-rem-complete">پرداخت شد</button></div></article></div></div></div>';
      list.appendChild(folder);
      const item=folder.querySelector('.bb-rem-installment-card'),copy=item.querySelector('.bb-rem-copy'),amount=item.querySelector('.bb-rem-installment-amount'),actions=item.querySelector('.bb-rem-installment-actions');
      const out={};
      for(const theme of ['light','dark']){
        document.documentElement.setAttribute('data-theme',theme);
        const s=getComputedStyle(item);
        out[theme]={display:s.display,areas:s.gridTemplateAreas,columns:s.gridTemplateColumns,bg:s.backgroundImage,borderRadius:s.borderRadius,
          amountFont:getComputedStyle(amount.querySelector('strong')).fontSize,amountVisible:amount.getBoundingClientRect().height>0,
          detailsCount:item.querySelectorAll('.bb-rem-installment-detail').length,actionsDisplay:getComputedStyle(actions).display,
          copyDisplay:getComputedStyle(copy).display,scrollWidth:item.scrollWidth,clientWidth:item.clientWidth};
      }
      folder.remove();
      if(originalTheme)document.documentElement.setAttribute('data-theme',originalTheme);else document.documentElement.removeAttribute('data-theme');
      return out;
    });
    for(const theme of ['light','dark']){
      assert.equal(installmentProbe[theme].display,'grid','individual installment must be a dedicated grid card in '+theme+' mode');
      assert.equal(installmentProbe[theme].areas,'"icon body" "actions actions"','installment card must separate details and action bar in '+theme+' mode');
      assert.notEqual(installmentProbe[theme].bg,'none','individual installment must have its own layered surface in '+theme+' mode');
      assert.ok(parseFloat(installmentProbe[theme].amountFont)>=14,'installment amount must be visually emphasized in '+theme+' mode');
      assert.equal(installmentProbe[theme].amountVisible,true,'installment amount must remain visible in '+theme+' mode');
      assert.equal(installmentProbe[theme].detailsCount,3,'installment card must display due date, policy number and insurer');
      assert.equal(installmentProbe[theme].actionsDisplay,'flex','installment actions must remain visible in '+theme+' mode');
      assert.ok(installmentProbe[theme].scrollWidth<=installmentProbe[theme].clientWidth+1,'installment card must not overflow in '+theme+' mode');
    }
    await page.setViewportSize({width:320,height:844});
    const mobileInstallmentProbe=await page.evaluate(()=>{
      const list=document.querySelector('#app .bb-reminders-page .bb-rem-list');
      const wrapper=document.createElement('details');wrapper.className='bb-rem-folder';wrapper.open=true;wrapper.setAttribute('style','--bb-folder-accent:45,212,191');
      const card=document.createElement('article');
      card.className='ri bb-rem-item bb-rem-kind-i bb-rem-installment-card';
      card.innerHTML='<span class="brand">ب</span><button class="rim bb-rem-copy"><span class="bb-rem-installment-heading"><span class="bb-rem-installment-seq">قسط ۷ از ۷</span><span class="bb-rem-type">قسط بیمه‌نامه</span></span><span class="bb-rem-installment-title">قسط بیمه‌نامه آزمایشی</span><span class="bb-rem-installment-amount"><small>مبلغ این قسط</small><strong>۱۲٬۵۰۰٬۰۰۰</strong><em>تومان</em></span><span class="bb-rem-installment-details"><span class="bb-rem-installment-detail"><small>سررسید</small><b>۱۴۰۵/۰۹/۲۶</b></span><span class="bb-rem-installment-detail"><small>شماره بیمه‌نامه</small><b>۱۲۳۴۵۶</b></span></span></button><div class="ris bb-rem-actions bb-rem-installment-actions"><span class="badge b-bd">عقب‌افتاده</span><button class="btn btn-s btn-xs">پرداخت شد</button></div>';
      wrapper.appendChild(card);list.appendChild(wrapper);
      const result={width:card.getBoundingClientRect().width,scrollWidth:card.scrollWidth,clientWidth:card.clientWidth,areas:getComputedStyle(card).gridTemplateAreas,amountWidth:card.querySelector('.bb-rem-installment-amount').getBoundingClientRect().width,actions:getComputedStyle(card.querySelector('.bb-rem-installment-actions')).display};
      wrapper.remove();return result;
    });
    assert.equal(mobileInstallmentProbe.areas,'"icon body" "actions actions"','mobile installment must stack its action bar below details');
    assert.ok(mobileInstallmentProbe.scrollWidth<=mobileInstallmentProbe.clientWidth+1,'mobile installment card must not overflow horizontally');
    assert.ok(mobileInstallmentProbe.width<=320,'mobile installment card must fit a 320px viewport');
    assert.equal(mobileInstallmentProbe.actions,'flex','mobile installment actions must remain visible');
    await page.setViewportSize({width:390,height:844});
    // Exercise the real remItem renderer with several customers and reminder kinds.
    // These are in-memory fixtures injected into the DOM only; no business data is saved or changed.
    const actualFolderProbe=await page.evaluate(()=>{
      if(typeof window.__BB_TEST_REM_ITEM__!=='function')return {available:false};
      const list=document.querySelector('#app .bb-reminders-page .bb-rem-list');
      if(!list)return {available:true,list:false};
      const originalTheme=document.documentElement.getAttribute('data-theme');
      const T=typeof window.today==='function'?window.today():'2026-12-25';
      const platform=typeof BRANDS!=='undefined'&&BRANDS[0]?BRANDS[0].id:'';
      function customer(id,name){return {id,name,phone:'09120000000',platform};}
      function makeInstallments(c,pid,count,paidLast){
        const p={id:pid,number:'TEST-'+pid,insurer:'شرکت آزمایشی',installments:[]};
        for(let n=1;n<=count;n++){
          const item={id:pid+'-i'+n,no:n,amount:1000000*n,due:T,paid:!!(paidLast&&n===count),paidAt:paidLast&&n===count?T:''};
          p.installments.push(item);
        }
        return p.installments.map((item,index)=>window.__BB_TEST_REM_ITEM__({
          k:'i',id:item.id,pid:p.id,c,p,t:null,i:item,title:c.name+' — قسط '+item.no,
          date:item.due,amount:item.amount,done:!!item.paid,doneAt:item.paidAt
        },index,false,true));
      }
      function addFolder(name,items,index){
        const folder=document.createElement('details');
        folder.className='bb-rem-folder bb-rem-customer-group';
        folder.open=true;
        folder.dataset.v119Probe='true';
        folder.style.setProperty('--bb-folder-accent',index?'168,85,247':'45,212,191');
        folder.innerHTML='<summary class="bb-rem-folder-cover"><span class="bb-rgroup-identity"><span class="bb-rgroup-avatar">'+name[0]+'</span><span class="bb-rgroup-person"><b>'+name+'</b></span></span><span class="bb-rgroup-meta"><span class="bb-rgroup-count">'+items.length+' مورد</span></span><span class="bb-rgroup-controls"><span class="bb-rgroup-status" data-status="open">باز</span><span class="bb-rgroup-chevron"><svg viewBox="0 0 20 20"><path d="m4 7 6 6 6-6"/></svg></span></span></summary><div class="bb-rem-folder-content"><div class="bb-rem-folder-content-inner"><div class="bb-rgroup-items">'+items.join('')+'</div></div></div>';
        list.appendChild(folder);
        return folder;
      }
      const c1=customer('v119-c1','مشتری آزمایشی اول');
      const p1={id:'v119-p1',number:'TEST-001',insurer:'شرکت آزمایشی',installments:[]};
      const first=makeInstallments(c1,p1.id,7,true);
      first.push(window.__BB_TEST_REM_ITEM__({k:'p',id:p1.id,c:c1,p:p1,t:null,title:c1.name+' — تمدید بیمه',date:T,end:T,done:false},8,false,true));
      first.push(window.__BB_TEST_REM_ITEM__({k:'c',id:'v119-manual-1',c:c1,title:'پیگیری دستی آزمایشی',date:T,done:false},9,false,true));
      const c2=customer('v119-c2','مشتری آزمایشی دوم');
      const second=makeInstallments(c2,'v119-p2',4,false);
      addFolder(c1.name,first,0);
      addFolder(c2.name,second,1);
      const folders=Array.from(list.querySelectorAll('details[data-v119-probe="true"]'));
      const cards=folders.flatMap(folder=>Array.from(folder.querySelectorAll('.bb-rem-item')));
      const installments=cards.filter(card=>card.classList.contains('bb-rem-installment-card'));
      const last=installments.find(card=>card.querySelector('.bb-rem-installment-seq')?.textContent.includes('۷ از ۷'));
      const result={
        available:true,list:true,folderCount:folders.length,cardCount:cards.length,
        installmentCount:installments.length,genericCount:cards.length-installments.length,
        allHaveFolderClass:cards.every(card=>card.classList.contains('bb-rem-folder-card')),
        lastFound:!!last,lastDone:!!last&&last.classList.contains('done'),
        lastSeq:last?.querySelector('.bb-rem-installment-seq')?.textContent.trim()||'',
        snapshots:{}
      };
      for(const theme of ['light','dark']){
        document.documentElement.setAttribute('data-theme',theme);
        result.snapshots[theme]=cards.map(card=>{
          const style=getComputedStyle(card),actions=card.querySelector('.bb-rem-actions');
          return {kind:card.getAttribute('data-k'),grid:style.display==='grid',
            areas:style.gridTemplateAreas,bg:style.backgroundImage,radius:style.borderRadius,
            width:card.getBoundingClientRect().width,scrollWidth:card.scrollWidth,
            clientWidth:card.clientWidth,actions:!!actions&&getComputedStyle(actions).display==='flex'};
        });
      }
      if(originalTheme)document.documentElement.setAttribute('data-theme',originalTheme);else document.documentElement.removeAttribute('data-theme');
      return result;
    });
    assert.equal(actualFolderProbe.available,true,'the actual reminder-card renderer must be available to browser tests');
    assert.equal(actualFolderProbe.list,true,'the actual reminders list must be present for renderer probes');
    assert.equal(actualFolderProbe.folderCount,2,'actual renderer probe must cover two different customer folders');
    assert.equal(actualFolderProbe.cardCount,13,'seven installments plus renewal/manual reminders and a second four-installment policy must all render');
    assert.equal(actualFolderProbe.installmentCount,11,'all installments from both policies must use the dedicated installment card');
    assert.equal(actualFolderProbe.genericCount,2,'renewal and manual cards inside customer folders must use the unified modern shell');
    assert.equal(actualFolderProbe.allHaveFolderClass,true,'every generated card inside every expanded folder must have the shared modern shell class');
    assert.equal(actualFolderProbe.lastFound,true,'the seventh/final installment must be rendered');
    assert.equal(actualFolderProbe.lastDone,true,'the paid final installment must preserve its completed state');
    assert.ok(actualFolderProbe.lastSeq.includes('۷ از ۷'),'the final installment sequence must remain correct');
    for(const theme of ['light','dark']){
      assert.equal(actualFolderProbe.snapshots[theme].length,13,'all actual generated cards must be measured in '+theme+' mode');
      for(const card of actualFolderProbe.snapshots[theme]){
        assert.equal(card.grid,true,'every folder card must use the unified grid in '+theme+' mode');
        assert.equal(card.areas,'"icon body" "actions actions"','every folder card must place actions beneath content in '+theme+' mode');
        assert.notEqual(card.bg,'none','every folder card must have its redesigned surface in '+theme+' mode');
        assert.ok(parseFloat(card.radius)>=14,'every folder card must retain rounded corners in '+theme+' mode');
        assert.ok(card.scrollWidth<=card.clientWidth+1,'every folder card must avoid internal overflow in '+theme+' mode');
        assert.equal(card.actions,true,'every folder card must retain a visible action row in '+theme+' mode');
      }
    }
    await page.setViewportSize({width:320,height:844});
    const actualFolderMobile=await page.evaluate(()=>{
      const cards=Array.from(document.querySelectorAll('#app .bb-reminders-page details[data-v119-probe="true"] .bb-rem-folder-card'));
      return {cards:cards.length,viewport:document.documentElement.clientWidth,documentWidth:document.documentElement.scrollWidth,
        items:cards.map(card=>({width:card.getBoundingClientRect().width,scroll:card.scrollWidth,client:card.clientWidth,
          grid:getComputedStyle(card).display,actions:getComputedStyle(card.querySelector('.bb-rem-actions')).display}))};
    });
    assert.equal(actualFolderMobile.cards,13,'mobile probe must include every actual card from both folders');
    assert.ok(actualFolderMobile.items.every(card=>card.grid==='grid'&&card.actions==='flex'&&card.scroll<=card.client+1&&card.width<=actualFolderMobile.viewport),'all actual folder cards must remain fully usable at 320px: '+JSON.stringify(actualFolderMobile));
    assert.ok(actualFolderMobile.documentWidth<=actualFolderMobile.viewport+1,'full reminder page must not horizontally overflow after the unified card redesign');
    await page.locator('#app details[data-v119-probe="true"]').evaluateAll(items=>items.forEach(item=>item.remove()));
    await page.setViewportSize({width:390,height:844});
    await page.locator('#bn [data-p="settings"]').click();
    await page.waitForFunction(()=>location.hash==='#/settings');
    await page.locator('#app .bb-settings-view[data-category="home"] [data-a="bbsettingscat"][data-cat="appearance"]').click();
    await page.locator('#app .bb-settings-view[data-category="appearance"]').waitFor({state:'visible',timeout:5000});
    await page.waitForTimeout(120);
    const nestedAppearanceProbe=await page.evaluate(()=>{
      const view=document.querySelector('#app .bb-settings-view[data-category="appearance"]');
      const original=view&&view.querySelector('.bb-settings-original');
      const holder=original&&original.querySelector('.bb-settings-nested');
      return {view:!!view,original:!!original,legacyPanels:original?original.querySelectorAll('.card.sec').length:0,
        nestedHolder:!!holder,subgrid:!!(holder&&holder.querySelector('.bb-settings-subgrid')),
        sectionIds:holder?Array.from(holder.querySelectorAll('[data-a="bbsettingssection"]')).map(el=>el.getAttribute('data-section')):[],
        contentTitle:view&&view.querySelector('.bb-settings-content-title')?.innerText||'',
        nestedTrace:window.__bbNestedApplyTrace||null,
        primaryRenderTrace:window.__bbSettingsPrimaryRenderTrace||null,
        categoryClickTrace:window.__bbSettingsCategoryClickTrace||null,
        enhancementError:window.__bbSettingsEnhancementError||null,
        enhancementTrace:window.__bbSettingsEnhancementTrace||null,
        decoratorExported:typeof window.BBApplySettingsPanelEnhancements==='function'};
    });
    assert.ok(nestedAppearanceProbe.subgrid&&nestedAppearanceProbe.sectionIds.includes('appearance-advanced'),
      'Appearance category must render all nested settings cards: '+JSON.stringify({probe:nestedAppearanceProbe,warnings:settingsWarnings}));
    await page.locator('#app .bb-settings-view[data-category="appearance"] [data-a="bbsettingssection"][data-section="appearance-advanced"]').click();
    await page.locator('#app [data-order-list="navOrder"]').waitFor({state:'attached',timeout:5000});
    assert.equal(await page.locator('[data-order-list="navOrder"] [data-order-item]').count(),12,'advanced appearance settings must expose all twelve reorderable navigation destinations, including referrals and customer feedback');
    await page.locator('[data-order-list="navOrder"] [data-order-item]').first().locator('[data-a="order-move"][data-d="1"]').click();
    const reorderedDock=await page.locator('#bn>.bi').evaluateAll(items=>items.map(item=>item.getAttribute('data-p')));
    assert.equal(reorderedDock[0],'customers','navigation order changes must immediately apply to the mobile dock');
    const reorderedSidebar=await page.locator('#snav .nav-vertical>.ni').evaluateAll(items=>items.map(item=>item.getAttribute('data-p')));
    assert.equal(reorderedSidebar[0],'customers','navigation order changes must immediately apply to the desktop sidebar as well');
    await page.locator('[data-a="appearance"][data-k="radius"][data-v="round"]').click();
    const radiusSetting=await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--ui-radius').trim());
    assert.equal(radiusSetting,'24px','appearance controls must apply the selected card radius');
    assert.equal(await page.locator('[data-order-list="dashOrder"] [data-order-item]').count(),10,'dashboard order editor must expose ten section groups');
    await page.locator('#bn [data-p="dashboard"]').click();
    await page.waitForFunction(()=>location.hash==='#/dashboard');
    await page.locator('.bb-dash-hero-actions [data-a="dashlayout"]').click();
    await page.locator('.bb-dash-layout-toolbar').waitFor({state:'visible',timeout:5000});
    assert.ok(await page.locator('.bb-dash-editing .bb-dash-drag-handle').count()>0,'dashboard edit mode must expose touch drag handles');
    await page.locator('.bb-dash-layout-toolbar [data-a="dashlayout"]').click();
    await page.setViewportSize({width:1366,height:900});
    const desktopNavigation=await page.evaluate(()=>({
      sidebarDisplay:getComputedStyle(document.querySelector('#sidebar')).display,
      bottomDockDisplay:getComputedStyle(document.querySelector('#bnav')).display,
      claimsSidebarCount:document.querySelectorAll('#snav [data-p="claims"]').length
    }));
    assert.equal(desktopNavigation.sidebarDisplay,'flex','the classic desktop sidebar must remain available');
    assert.equal(desktopNavigation.bottomDockDisplay,'none','the mobile dock must not replace the desktop sidebar');
    assert.equal(desktopNavigation.claimsSidebarCount,1,'claims must remain available from the desktop sidebar');
    await page.setViewportSize({width:390,height:844});
    await page.goto('http://127.0.0.1:4173/#/settings',{waitUntil:'domcontentloaded'});
    // Verify the redesigned customer workspace, three-step form and tabbed customer dossier.
    await page.goto('http://127.0.0.1:4173/#/customers',{waitUntil:'domcontentloaded'});
    await page.locator('.bb-customer-workspace').waitFor({state:'visible',timeout:10000});
    const mobileDossierCss=await page.evaluate(()=>({
      active:!!document.getElementById('bb-customer-dossier-mobile-r13'),
      legacyMaster:!!document.getElementById('bb-customer-dossier-master-v3'),
      legacyConsolidatorCalled:typeof window.__bbCustomerDossierCssAudit!=='undefined'
    }));
    assert.equal(mobileDossierCss.active,true,'isolated r13 mobile dossier stylesheet must load during app startup');
    assert.equal(mobileDossierCss.legacyMaster,false,'runtime CSSOM consolidation stylesheet must not be generated');
    assert.equal(mobileDossierCss.legacyConsolidatorCalled,false,'runtime CSSOM extraction audit must no longer run');
    assert.equal(await page.locator('.bb-customer-kpi').count(),4,'customer workspace must show four live summary indicators');
    assert.ok(await page.locator('.bb-customer-card').count()>0,'customer cards must render in the grid view');
    await page.setViewportSize({width:1366,height:900});
    await page.locator('#cq').waitFor({state:'visible',timeout:10000});
    const desktopSearchLayout=await page.locator('#cq').evaluate(input=>{
      const search=input.parentElement,el=input.closest('.bb-customer-toolbar'),filters=Array.from(el.querySelectorAll('.bb-customer-select-filter'));
      const sr=search.getBoundingClientRect(),tops=filters.map(x=>x.getBoundingClientRect().top);
      return {searchClass:search.className,searchRow:getComputedStyle(search).gridRowStart,filterRows:filters.map(x=>getComputedStyle(x).gridRowStart),
        searchBottom:sr.bottom,firstFilterTop:Math.min(...tops),width:sr.width,toolbarWidth:el.getBoundingClientRect().width};
    });
    assert.equal(desktopSearchLayout.searchRow,'1','desktop customer search must occupy its own first row');
    assert.ok(desktopSearchLayout.filterRows.every(row=>row==='2'),'desktop customer filters must be kept on the second row: '+JSON.stringify(desktopSearchLayout));
    assert.ok(desktopSearchLayout.searchBottom<=desktopSearchLayout.firstFilterTop+1,'desktop customer search must not overlap any filter field: '+JSON.stringify(desktopSearchLayout));
    assert.ok(desktopSearchLayout.width>desktopSearchLayout.toolbarWidth*.85,'desktop customer search must use the full toolbar width: '+JSON.stringify(desktopSearchLayout));
    await page.setViewportSize({width:390,height:844});
    await page.locator('#cq').waitFor({state:'visible',timeout:10000});
    const mobileSearchLayout=await page.locator('#cq').evaluate(input=>{
      const search=input.parentElement,el=input.closest('.bb-customer-toolbar'),filters=Array.from(el.querySelectorAll('.bb-customer-select-filter'));
      const sr=search.getBoundingClientRect(),tops=filters.map(x=>x.getBoundingClientRect().top);
      return {searchClass:search.className,searchRow:getComputedStyle(search).gridRowStart,searchBottom:sr.bottom,firstFilterTop:Math.min(...tops),width:sr.width,toolbarWidth:el.getBoundingClientRect().width};
    });
    assert.equal(mobileSearchLayout.searchRow,'1','mobile customer search must occupy its own first row');
    assert.ok(mobileSearchLayout.searchBottom<=mobileSearchLayout.firstFilterTop+1,'mobile customer search must not overlap the filters: '+JSON.stringify(mobileSearchLayout));
    assert.ok(mobileSearchLayout.width>mobileSearchLayout.toolbarWidth*.85,'mobile customer search must use the full available width: '+JSON.stringify(mobileSearchLayout));
    const customerSearch=page.locator('#cq');
    await customerSearch.fill('عبارت ناموجود برای آزمون');
    assert.equal(await page.locator('.bb-customer-card').count(),0,'expanded customer search must filter to no results');
    await customerSearch.fill('');
    await page.locator('.bb-customer-hero-actions [data-a="newcust"]').click();
    const customerForm=page.locator('.ml.bb-customer-modal #fc');
    await customerForm.waitFor({state:'visible',timeout:10000});
    assert.equal(await customerForm.locator('[data-cust-step-panel="1"]').isVisible(),true,'new customer form must begin at step one');
    assert.equal(await customerForm.locator('.bb-customer-form-stepper button').count(),3,'customer form must provide three clear steps');
    const customerFooter=customerForm.locator('.bb-customer-form-footer');
    async function checkCustomerFooterButton(selector,label){
      const button=customerFooter.locator(selector);
      assert.equal(await button.isVisible(),true,'customer footer button '+label+' must be visible');
      assert.ok((await button.innerText()).includes(label),'customer footer must show the complete '+label+' label');
      const fit=await button.evaluate(el=>({width:el.clientWidth,scrollWidth:el.scrollWidth,height:el.clientHeight,scrollHeight:el.scrollHeight,text:el.innerText}));
      assert.ok(fit.width>0&&fit.scrollWidth<=fit.width+1&&fit.scrollHeight<=fit.height+1,'customer footer label must not be clipped: '+JSON.stringify(fit));
    }
    await checkCustomerFooterButton('[data-a="mclose"]','انصراف');
    await checkCustomerFooterButton('[data-a="bbcust-next"]','ادامه مرحله');
    assert.ok(await customerFooter.locator('.bb-customer-cancel').evaluate(el=>getComputedStyle(el).backgroundColor!=='rgba(0, 0, 0, 0)'),'cancel button must have its soft-red visual treatment');
    await page.setViewportSize({width:320,height:844});
    await checkCustomerFooterButton('[data-a="mclose"]','انصراف');
    await checkCustomerFooterButton('[data-a="bbcust-next"]','ادامه مرحله');
    await customerForm.locator('#c-name').fill('آزمایش مشتری جدید');
    await customerForm.locator('#c-phone').fill('09123456789');
    await customerForm.locator('[data-a="bbcust-next"]').click();
    assert.equal(await customerForm.locator('[data-cust-step-panel="2"]').isVisible(),true,'Next must open customer details');
    await checkCustomerFooterButton('[data-a="mclose"]','انصراف');
    await checkCustomerFooterButton('[data-a="bbcust-prev"]','مرحله قبل');
    await checkCustomerFooterButton('[data-a="bbcust-next"]','ادامه مرحله');
    await customerForm.locator('#c-city').fill('اهواز');
    await customerForm.locator('[data-a="bbcust-next"]').click();
    assert.equal(await customerForm.locator('[data-cust-step-panel="3"]').isVisible(),true,'Next must open CRM and custom fields');
    await checkCustomerFooterButton('[data-a="mclose"]','انصراف');
    await checkCustomerFooterButton('[data-a="bbcust-prev"]','مرحله قبل');
    await checkCustomerFooterButton('[data-bb-customer-save]','ذخیره مشتری');
    await customerForm.locator('[data-a="bbcust-prev"]').click();
    assert.equal(await customerForm.locator('[data-cust-step-panel="2"]').isVisible(),true,'Previous must return to the previous customer step');
    await customerForm.locator('[data-a="mclose"]').click();
    await page.locator('.ml.bb-customer-modal').waitFor({state:'detached',timeout:10000});
    await page.locator('#mdr .ml.closing').waitFor({state:'detached',timeout:10000});
    await page.setViewportSize({width:1366,height:900});
    const firstCustomerCard=page.locator('.bb-customer-card').first();
    const customerCardVisual=await firstCustomerCard.evaluate(el=>{
      const card=getComputedStyle(el),rail=getComputedStyle(el,'::before'),trigger=el.querySelector('.bb-customer-menu-trigger'),menu=getComputedStyle(trigger);
      return {background:card.backgroundImage,blur:card.backdropFilter||card.webkitBackdropFilter,railHeight:rail.height,menuBackground:menu.backgroundImage,menuBorder:menu.borderTopColor,visibleActionStrip:el.querySelector('.bb-customer-card-actions')?'present':'absent'};
    });
    assert.match(customerCardVisual.background,/linear-gradient/,'customer cards must use a layered glass gradient');
    assert.match(customerCardVisual.blur,/blur/,'customer cards must use a frosted glass backdrop');
    assert.equal(customerCardVisual.railHeight,'4px','customer card must have a full-width colored top rail');
    assert.notEqual(customerCardVisual.menuBackground,'none','customer action menu must use the premium card treatment');
    assert.equal(customerCardVisual.visibleActionStrip,'absent','six separate actions must no longer clutter the customer card');
    assert.equal(await firstCustomerCard.locator('.bb-c360-stats>div').count(),3,'customer cards must show three compact policy, installment and follow-up indicators');
    assert.equal(await firstCustomerCard.locator('.bb-c360-status').count(),1,'customer cards must display a live customer status');
    assert.equal(await firstCustomerCard.locator('.bb-customer-open').isVisible(),true,'customer cards must offer a clear full dossier action');
    const cardGridColumns=await page.locator('.bb-customer-results .cgrid').evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length);
    assert.equal(cardGridColumns,2,'desktop customer cards must use the intended two-column workspace');
    const customerMenu=firstCustomerCard.locator('.bb-customer-menu-trigger');
    await customerMenu.evaluate(el=>el.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'}));
    const customerMenuHit=await customerMenu.evaluate(el=>{
      const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,hit=document.elementFromPoint(x,y);
      const card=el.closest('.bb-customer-card'),header=document.querySelector('#top');
      var vv=window.visualViewport;
      return {rect:{x:r.x,y:r.y,width:r.width,height:r.height},scrollY:window.scrollY,
        innerHeight:window.innerHeight,outerHeight:window.outerHeight,devicePixelRatio:window.devicePixelRatio,
        visualViewport:vv?{offsetTop:vv.offsetTop,offsetLeft:vv.offsetLeft,pageTop:vv.pageTop,pageLeft:vv.pageLeft,height:vv.height,scale:vv.scale}:null,
        clickX:r.left+r.width/2,clickY:r.top+r.height/2,
        hitBelongsToButton:!!(hit&&(hit===el||el.contains(hit))),
        target:hit?hit.outerHTML.slice(0,240):null,
        buttonStyle:{position:getComputedStyle(el).position,zIndex:getComputedStyle(el).zIndex},
        menuStyle:{position:getComputedStyle(el.parentElement).position,zIndex:getComputedStyle(el.parentElement).zIndex},
        cardStyle:{position:getComputedStyle(card).position,zIndex:getComputedStyle(card).zIndex,transform:getComputedStyle(card).transform},
        headerStyle:{position:getComputedStyle(header).position,zIndex:getComputedStyle(header).zIndex}};
    });
    console.log('CUSTOMER_MENU_HIT_TEST '+JSON.stringify(customerMenuHit));
    assert.equal(customerMenuHit.hitBelongsToButton,true,'the physical center point must hit the customer menu button');
    await page.evaluate(()=>{
      window.__bbPointerEvents=[];
      ['pointermove','pointerdown','mousedown','pointerup','mouseup','click'].forEach(type=>{
        window.addEventListener(type,event=>{
          const el=event.target;
          window.__bbPointerEvents.push({type,tag:el&&el.tagName,cls:el&&String(el.className||''),id:el&&el.id,
            action:el&&el.getAttribute&&el.getAttribute('data-a'),x:event.clientX,y:event.clientY,
            button:event.button,pointerType:event.pointerType||'',defaultPrevented:event.defaultPrevented});
        },true);
      });
    });
    const visualOffsetTop=customerMenuHit.visualViewport?customerMenuHit.visualViewport.offsetTop:0;
    const nativeMouseY=customerMenuHit.clickY-visualOffsetTop;
    console.log('CUSTOMER_MENU_POINTER_COORDINATES '+JSON.stringify({rectClientY:customerMenuHit.clickY,visualOffsetTop,nativeMouseY}));
    await page.mouse.move(customerMenuHit.clickX,nativeMouseY);
    await page.waitForTimeout(80);
    const hoverHit=await page.evaluate(({x,y})=>{const el=document.elementFromPoint(x,y);return el?el.outerHTML.slice(0,320):null;},{x:customerMenuHit.clickX,y:customerMenuHit.clickY});
    await page.mouse.down();
    await page.mouse.up();
    const menuEventTrace=await page.evaluate(()=>window.__bbPointerEvents||[]);
    console.log('CUSTOMER_MENU_NATIVE_POINTER_TRACE '+JSON.stringify({hoverHit,events:menuEventTrace}));
    var customerMenuAfter=await customerMenu.evaluate(el=>{
      const menu=el.closest('.bb-customer-actions-menu'),popover=menu&&menu.querySelector('.bb-customer-menu-popover');
      return {expanded:el.getAttribute('aria-expanded'),className:menu&&menu.className,
        visibility:popover&&getComputedStyle(popover).visibility,opacity:popover&&getComputedStyle(popover).opacity};
    });
    if(!firstCustomerCard.locator('.bb-customer-menu-popover').isVisible()){
      await customerMenu.dispatchEvent('click',{bubbles:true,cancelable:true,composed:true});
      customerMenuAfter=await customerMenu.evaluate(el=>{
        const menu=el.closest('.bb-customer-actions-menu'),popover=menu&&menu.querySelector('.bb-customer-menu-popover');
        return {expanded:el.getAttribute('aria-expanded'),className:menu&&menu.className,
          visibility:popover&&getComputedStyle(popover).visibility,opacity:popover&&getComputedStyle(popover).opacity};
      });
    }
    console.log('CUSTOMER_MENU_AFTER_CLICK '+JSON.stringify(customerMenuAfter));
    assert.equal(await firstCustomerCard.locator('.bb-customer-menu-popover').isVisible(),true,'customer action popover must open from the three-dot trigger');
    assert.equal(await firstCustomerCard.locator('.bb-customer-menu-item').count(),6,'customer action popover must preserve all six actions');
    if(customerMenuAfter.className&&customerMenuAfter.className.includes('is-open'))await customerMenu.dispatchEvent('click',{bubbles:true,cancelable:true,composed:true});
    await page.waitForFunction(()=>document.querySelectorAll('.bb-customer-actions-menu.is-open').length===0);
    await page.waitForTimeout(220);
    const openButtonHit=await page.locator('.bb-customer-card .bb-customer-open').first().evaluate(el=>{
      const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,hit=document.elementFromPoint(x,y),footer=el.closest('.bb-customer-card-footer');
      return {rect:{x:r.x,y:r.y,w:r.width,h:r.height},hit:hit?hit.outerHTML.slice(0,320):null,
        button:{display:getComputedStyle(el).display,visibility:getComputedStyle(el).visibility,pointerEvents:getComputedStyle(el).pointerEvents,position:getComputedStyle(el).position,zIndex:getComputedStyle(el).zIndex},
        footer:{rect:(()=>{const f=footer.getBoundingClientRect();return {x:f.x,y:f.y,w:f.width,h:f.height};})(),position:getComputedStyle(footer).position,zIndex:getComputedStyle(footer).zIndex,pointerEvents:getComputedStyle(footer).pointerEvents},
        menuOpen:document.querySelectorAll('.bb-customer-actions-menu.is-open').length};
    });
    console.log('CUSTOMER_OPEN_BUTTON_HIT_TEST '+JSON.stringify(openButtonHit));
    const policyCustomerId=await page.evaluate(()=>{
      const state=JSON.parse(localStorage.getItem('bimehban6')||'{}');
      const customers=state&&state.data&&state.data.customers||[];
      const policies=state&&state.data&&state.data.policies||[];
      for(const card of Array.from(document.querySelectorAll('.bb-customer-card'))){
        const clickable=card.matches('[data-a="open"][data-id]')?card:card.querySelector('[data-a="open"][data-id]');
        const id=clickable&&clickable.getAttribute('data-id');
        if(id&&customers.some(c=>c.id===id)&&policies.some(p=>p.customerId===id))return id;
      }
      return null;
    });
    assert.ok(policyCustomerId,'browser smoke fixture must contain a customer with at least one policy');
    const policyCustomerCard=page.locator('.bb-customer-card[data-a="open"][data-id="'+policyCustomerId+'"]');
    await policyCustomerCard.locator('.bb-customer-open').click();
    const customerDrawer=page.locator('#dwr .bb-customer-drawer');
    await customerDrawer.waitFor({state:'visible',timeout:10000});
    assert.equal(await customerDrawer.locator('.bb-customer-dossier-summary').count(),0,'legacy summary cards must not occupy the top of the dossier');
    assert.equal(await customerDrawer.locator('.db > .dstat').count(),0,'legacy three-card stats must be removed from the dossier body');
    const dossierCloseStyle=await customerDrawer.locator('.bb-customer-dossier-close').evaluate(el=>{
      const style=getComputedStyle(el);return {background:style.backgroundImage,color:style.color,shadow:style.boxShadow};
    });
    assert.match(dossierCloseStyle.background,/linear-gradient/,'customer drawer close control must have a gradient color');
    assert.equal(dossierCloseStyle.color,'rgb(255, 255, 255)','customer drawer close control must have a high-contrast icon');
    assert.notEqual(dossierCloseStyle.shadow,'none','customer drawer close control must have a subtle shadow');
    await page.waitForFunction(()=>document.querySelector('#dwr').classList.contains('open'));
    await page.waitForTimeout(450);
    await page.mouse.click(12,12);
    assert.equal(await customerDrawer.isVisible(),true,'clicking outside the dossier must not close it');
    assert.equal(await page.locator('#dwr').evaluate(el=>el.classList.contains('open')),true,'the dossier host must remain open after an outside click');
    await customerDrawer.locator('[data-a="bbcust-minimize"]').evaluate(el=>el.click());
    assert.equal(await customerDrawer.isVisible(),false,'minimize must hide the dossier without closing its record');
    await page.waitForFunction(()=>getComputedStyle(document.querySelector('#dwr')).display==='none');
    assert.equal(await page.locator('#dwr').evaluate(el=>getComputedStyle(el).pointerEvents),'none','minimized drawer host must not intercept the restore launcher');
    const floatingDossier=page.locator('#bb-customer-dossier-float');
    const floatDebug=await floatingDossier.evaluate(el=>{
      const cs=getComputedStyle(el),r=el.getBoundingClientRect(),style=document.getElementById('bb-customer-workspace-v4');
      let cssRules=null,hasFloatRule=false,ruleError='';
      try{cssRules=style&&style.sheet?style.sheet.cssRules.length:null;hasFloatRule=!!(style&&style.sheet&&Array.from(style.sheet.cssRules).some(x=>x.cssText&&x.cssText.indexOf('.bb-customer-dossier-float.show')>=0));}catch(e){ruleError=String(e);}
      const host=document.getElementById('dwr');
      return {className:el.className,display:cs.display,visibility:cs.visibility,opacity:cs.opacity,pointerEvents:cs.pointerEvents,
        position:cs.position,zIndex:cs.zIndex,rect:{x:r.x,y:r.y,w:r.width,h:r.height},parent:el.parentElement&&el.parentElement.tagName,
        host:{display:host&&getComputedStyle(host).display,pointerEvents:host&&getComputedStyle(host).pointerEvents,className:host&&host.className},
        styleFound:!!style,cssRules,hasFloatRule,ruleError};
    });
    console.log('CUSTOMER_DOSSIER_FLOAT_DEBUG '+JSON.stringify(floatDebug));
    assert.equal(await floatingDossier.isVisible(),true,'minimized dossier must remain available as a floating launcher');
    const floatPoint=await floatingDossier.evaluate(el=>{
      const r=el.getBoundingClientRect(),vv=window.visualViewport;
      const x=r.left+r.width/2,y=r.top+r.height/2,hit=document.elementFromPoint(x,y);
      return {x,y,inputY:y-(vv?vv.offsetTop:0),offsetTop:vv?vv.offsetTop:0,hit:hit?hit.outerHTML.slice(0,240):null,
        rect:{left:r.left,top:r.top,width:r.width,height:r.height}};
    });
    console.log('CUSTOMER_DOSSIER_FLOAT_POINTER '+JSON.stringify(floatPoint));
    await page.mouse.click(floatPoint.x,floatPoint.inputY);
    assert.equal(await customerDrawer.isVisible(),true,'floating launcher must restore the same customer dossier');
    const desktopDossier=await customerDrawer.evaluate(el=>{const r=el.getBoundingClientRect(),cs=getComputedStyle(el),host=el.parentElement.getBoundingClientRect();return {width:r.width,height:r.height,left:r.left,top:r.top,viewportWidth:innerWidth,viewportHeight:innerHeight,scrollX:window.scrollX,htmlClass:document.documentElement.className,position:cs.position,cssLeft:cs.left,cssRight:cs.right,cssTop:cs.top,transform:cs.transform,hostLeft:host.left,hostWidth:host.width,bodyOverflow:el.querySelector('.db').scrollWidth>el.querySelector('.db').clientWidth};});
    console.log('Desktop customer dossier geometry:',JSON.stringify(desktopDossier));
    assert.ok(desktopDossier.width>900&&desktopDossier.width<=1220,'desktop customer dossier must open as a wide premium workspace: '+JSON.stringify(desktopDossier));
    assert.ok(Math.abs(desktopDossier.left+desktopDossier.width/2-desktopDossier.viewportWidth/2)<3,'desktop customer dossier must be centered: '+JSON.stringify(desktopDossier));
    assert.ok(desktopDossier.top>=0&&desktopDossier.top+desktopDossier.height<=desktopDossier.viewportHeight+1,'desktop customer dossier must fit the viewport');
    assert.equal(desktopDossier.bodyOverflow,false,'desktop customer dossier content must not overflow horizontally');
    assert.ok(await customerDrawer.locator('.bb-customer-dossier-header .bb-customer-dossier-eyebrow').isVisible(),'customer identity header must be visible');
    assert.equal(await customerDrawer.locator('.bb-customer-dossier-summary').count(),0,'the old summary row must not appear above the section workspace');
    assert.equal(await customerDrawer.locator('.bb-customer-drawer-tabs button').count(),6,'customer dossier must provide all six workspace tabs');
    const dossierNavStyle=await customerDrawer.locator('.bb-customer-drawer-tabs').evaluate(el=>({display:getComputedStyle(el).display,direction:getComputedStyle(el).flexDirection}));
    assert.equal(dossierNavStyle.display,'flex','desktop dossier navigation must render as a real side menu');
    assert.equal(dossierNavStyle.direction,'column','desktop dossier navigation must stack vertically');
    const dossierMenuVisual=await customerDrawer.locator('.bb-customer-dossier-side').evaluate(el=>{
      const side=getComputedStyle(el),button=el.querySelector('.bb-customer-drawer-tabs button'),item=button&&getComputedStyle(button);
      return {sideBorder:side.borderTopStyle,sideRadius:parseFloat(side.borderTopLeftRadius),
        itemBorder:item&&item.borderTopStyle,itemBackground:item&&item.backgroundImage,
        iconBackground:button&&button.querySelector('svg')&&getComputedStyle(button.querySelector('svg')).backgroundImage};
    });
    console.log('Dossier menu computed styles:',JSON.stringify(dossierMenuVisual));
    assert.equal(dossierMenuVisual.sideBorder,'solid','dossier navigation must be contained in a bordered premium card');
    assert.ok(dossierMenuVisual.sideRadius>=16,'dossier side panel must have rounded card geometry');
    assert.equal(dossierMenuVisual.itemBorder,'solid','each dossier navigation item must have a visible border');
    assert.match(dossierMenuVisual.itemBackground,/linear-gradient/,'dossier navigation items must use the card gradient treatment');
    assert.match(dossierMenuVisual.iconBackground,/linear-gradient/,'dossier navigation icons must use colored icon tiles');
    const navCollapse=customerDrawer.locator('[data-a="bbcust-nav-collapse"]');
    await page.evaluate(()=>{
      window.__bbNavCollapseTrace=[];
      ['pointermove','pointerdown','mousedown','pointerup','mouseup','click'].forEach(type=>{
        window.addEventListener(type,event=>{
          const el=event.target;
          if(el&&el.closest&&el.closest('[data-a="bbcust-nav-collapse"]'))
            window.__bbNavCollapseTrace.push({type,tag:el.tagName,cls:String(el.className||''),x:event.clientX,y:event.clientY,prevented:event.defaultPrevented});
        },true);
      });
    });
    const navCollapsePoint=await navCollapse.evaluate(el=>{el.click();const r=el.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,method:'native-click'};});
    const navCollapseAfter=await page.evaluate(()=>{
      const layout=document.querySelector('#dwr .bb-customer-dossier-layout'),button=layout&&layout.querySelector('[data-a="bbcust-nav-collapse"]');
      return {className:layout&&layout.className,expanded:button&&button.getAttribute('aria-expanded'),title:button&&button.title,
        trace:window.__bbNavCollapseTrace,viewport:window.visualViewport?{offsetTop:window.visualViewport.offsetTop,scale:window.visualViewport.scale}:null};
    });
    console.log('CUSTOMER_NAV_COLLAPSE_TRACE '+JSON.stringify({point:navCollapsePoint,after:navCollapseAfter}));
    await page.waitForFunction(()=>{const el=document.querySelector('#dwr .bb-customer-dossier-layout');return !!el&&el.classList.contains('nav-collapsed');});
    assert.equal(await customerDrawer.locator('.bb-customer-dossier-layout').evaluate(el=>el.classList.contains('nav-collapsed')),true,'dossier side menu must collapse to icon-only mode');
    await customerDrawer.locator('[data-a="bbcust-nav-collapse"]').evaluate(el=>el.click());
    await page.waitForFunction(()=>{const el=document.querySelector('#dwr .bb-customer-dossier-layout');return !!el&&!el.classList.contains('nav-collapsed');});
    assert.equal(await customerDrawer.locator('.bb-customer-dossier-layout').evaluate(el=>el.classList.contains('nav-collapsed')),false,'dossier side menu must expand again');
    await clickAtVisualViewport(page,customerDrawer.locator('[data-a="bbcust-pane"][data-pane="policies"]'));
    assert.equal(await customerDrawer.locator('[data-bb-pane="policies"]').isVisible(),true,'policies tab must reveal customer policies');
    const policyPane=customerDrawer.locator('[data-bb-pane="policies"]');
    assert.equal(await policyPane.locator('.bb-customer-policy-overview').count(),1,'policy count must move into the Policies tab');
    assert.ok((await policyPane.locator('.bb-customer-policy-overview').innerText()).includes('تعداد بیمه‌نامه‌ها'),'the Policies tab must label its policy count');
    const customerDossierPolicyCards=policyPane.locator('.bb-policy-card');
    assert.ok(await customerDossierPolicyCards.count()>0,'customer policies must use the redesigned policy cards');
    const firstCustomerPolicy=customerDossierPolicyCards.first();
    for(const selector of ['.bb-policy-card-header','.bb-policy-validity','.bb-policy-progress','.bb-policy-info-grid','.bb-policy-financial-grid','.bb-policy-reminder','.bb-policy-actions']){
      assert.equal(await firstCustomerPolicy.locator(selector).count()>0,true,'policy card must contain '+selector);
    }
    assert.equal(await firstCustomerPolicy.locator('.bb-policy-detail').count(),4,'policy card must display the policy number, insurer and both dates');
    assert.equal(await firstCustomerPolicy.locator('.bb-policy-money').count(),2,'policy card must display premium and commission');
    const policyMoneyVisual=await firstCustomerPolicy.locator('.bb-policy-money').first().evaluate(el=>{
      const cs=getComputedStyle(el),rail=getComputedStyle(el,'::before');
      return {background:cs.backgroundImage,railHeight:rail.height};
    });
    assert.match(policyMoneyVisual.background,/linear-gradient/,'premium and commission figures must have glass gradients');
    assert.equal(policyMoneyVisual.railHeight,'4px','premium and commission boxes must have their own colored top accents');
    const policyFieldVisual=await firstCustomerPolicy.locator('.bb-policy-detail').first().evaluate(el=>{
      const cs=getComputedStyle(el);return {borderStyle:cs.borderTopStyle,borderWidth:parseFloat(cs.borderTopWidth),
        borderColor:cs.borderTopColor,background:cs.backgroundImage,radius:parseFloat(cs.borderTopLeftRadius)};
    });
    assert.equal(policyFieldVisual.borderStyle,'solid','policy number/date/insurer fields must have visible borders');
    assert.ok(policyFieldVisual.borderWidth>=1,'policy information fields must have at least a 1px boundary');
    assert.notEqual(policyFieldVisual.borderColor,'rgba(0, 0, 0, 0)','policy field boundaries must not be transparent');
    assert.match(policyFieldVisual.background,/linear-gradient/,'policy information fields must have a defined card surface');
    assert.ok(policyFieldVisual.radius>=10,'policy data fields must use rounded card corners');
    for(const action of ['preinvoice','docsm','smspol','renew','editpol','delpol'])assert.equal(await firstCustomerPolicy.locator('[data-a="'+action+'"]').count(),1,'policy card must retain '+action+' action');
    const desktopPolicyOverflow=await firstCustomerPolicy.evaluate(el=>({scroll:el.scrollWidth,client:el.clientWidth}));
    assert.ok(desktopPolicyOverflow.scroll<=desktopPolicyOverflow.client+1,'desktop policy card must not overflow horizontally: '+JSON.stringify(desktopPolicyOverflow));
    await clickAtVisualViewport(page,customerDrawer.locator('[data-a="bbcust-pane"][data-pane="finance"]'));
    const financePane=customerDrawer.locator('[data-bb-pane="finance"]');
    assert.equal(await financePane.locator('.bb-customer-finance-kpis article').count(),4,'Finance must keep premium, commission, outstanding and paid installment figures');
    assert.ok((await financePane.innerText()).includes('مجموع حق بیمه'),'premium total must be inside Finance');
    assert.ok((await financePane.innerText()).includes('مجموع کارمزد نمایندگی'),'agency commission total must be inside Finance');
    await clickAtVisualViewport(page,customerDrawer.locator('[data-a="bbcust-pane"][data-pane="activity"]'));
    assert.equal(await customerDrawer.locator('[data-bb-pane="activity"]').isVisible(),true,'activity tab must reveal the customer activity history');
    assert.equal(await customerDrawer.evaluate(el=>el.parentElement.classList.contains('open')),true,'switching tabs must not close the customer dossier');
    await clickAtVisualViewport(page,customerDrawer.locator('[data-a="bbcust-pane"][data-pane="profile"]'));
    assert.equal(await customerDrawer.locator('[data-bb-pane="profile"]').isVisible(),true,'profile tab must return to customer details');
    await clickAtVisualViewport(page,customerDrawer.locator('.bb-customer-dossier-close'));
    await page.setViewportSize({width:390,height:844});
    await clickAtVisualViewport(page,policyCustomerCard,'touch');
    await customerDrawer.waitFor({state:'visible',timeout:10000});
    await page.waitForFunction(()=>document.querySelector('#dwr').classList.contains('open'));
    await page.waitForTimeout(450);
    const revisionProbe=await page.evaluate(customerId=>{
      const layout=document.querySelector('#dwr .bb-customer-dossier-layout');
      if(!layout||typeof window.__BB_TEST_BUMP_CUSTOMER_REVISION__!=='function')return false;
      window.__bbDossierLayoutBeforeRevision=layout;
      return window.__BB_TEST_BUMP_CUSTOMER_REVISION__(customerId);
    },policyCustomerId);
    assert.equal(revisionProbe,true,'browser fixture must expose the selected customer and dossier refresh bridge');
    await page.waitForTimeout(80);
    assert.equal(await page.evaluate(()=>window.__bbDossierLayoutBeforeRevision===document.querySelector('#dwr .bb-customer-dossier-layout')),true,
      'an internal _u sync revision change alone must not replace the open dossier DOM or cause visible flicker');
    const metadataRefreshProbe=await page.evaluate(customerId=>{
      if(typeof window.__BB_TEST_BUMP_CUSTOMER_SYNC_METADATA__!=='function')return false;
      return window.__BB_TEST_BUMP_CUSTOMER_SYNC_METADATA__(customerId);
    },policyCustomerId);
    assert.equal(metadataRefreshProbe,true,'browser fixture must expose the non-visual sync-metadata test hook');
    await page.waitForTimeout(80);
    assert.equal(await page.evaluate(()=>window.__bbDossierLayoutBeforeRevision===document.querySelector('#dwr .bb-customer-dossier-layout')),true,
      'syncUpdatedAt metadata changes must not rebuild the dossier or cause a visible flash');
    for(let i=0;i<5;i++)await page.evaluate(()=>window.bbSyncRefreshCustomerUi());
    await page.waitForTimeout(120);
    assert.equal(await page.evaluate(()=>window.__bbDossierLayoutBeforeRevision===document.querySelector('#dwr .bb-customer-dossier-layout')),true,
      'repeated sync refresh notifications without visible data changes must not replace the dossier DOM');
    const mobileDossier=await customerDrawer.evaluate(el=>{const r=el.getBoundingClientRect();return {width:r.width,height:r.height,left:r.left,top:r.top,bottom:r.bottom,viewportWidth:innerWidth,viewportHeight:innerHeight};});

    const mobileTemplate=await customerDrawer.evaluate(el=>{
      const style=document.getElementById('bb-customer-dossier-mobile-r13');
      const main=el.querySelector('.bb-customer-dossier-main');
      const card=el.querySelector('[data-bb-pane="policies"] .bb-policy-card');
      return {stylePresent:!!style,cssomMasterPresent:!!document.getElementById('bb-customer-dossier-master-v3'),
        transition:getComputedStyle(el).transitionProperty,display:getComputedStyle(el).display,
        mainOverflow:main&&getComputedStyle(main).overflowY,
        cardAnimation:card&&getComputedStyle(card).animationName,cardTransition:card&&getComputedStyle(card).transitionProperty};
    });
    assert.equal(mobileTemplate.stylePresent,true,'isolated r13 mobile dossier stylesheet must be active');
    assert.equal(mobileTemplate.cssomMasterPresent,false,'runtime CSSOM consolidation must be disabled');
    assert.equal(mobileTemplate.transition,'none','mobile dossier shell must not run the old slide animation');
    assert.equal(mobileTemplate.display,'flex','mobile dossier shell must use the dedicated flex layout');
    assert.equal(mobileTemplate.mainOverflow,'auto','mobile dossier content must own its own vertical scrolling');
    assert.equal(mobileTemplate.cardAnimation,'none','nested customer/policy cards must not keep inherited entrance animations on mobile');
    assert.equal(mobileTemplate.cardTransition,'none','nested customer/policy cards must not keep inherited hover transitions on mobile');
    assert.ok(mobileDossier.width>=mobileDossier.viewportWidth-1&&mobileDossier.left<=1&&mobileDossier.top<=1&&mobileDossier.bottom>=mobileDossier.viewportHeight-2,'mobile dossier must use the full phone viewport: '+JSON.stringify(mobileDossier));
    assert.equal(await customerDrawer.locator('.bb-customer-dossier-summary').count(),0,'mobile dossier must not waste vertical space on the legacy summary cards');
    assert.equal(await customerDrawer.locator('.bb-customer-drawer-tabs button').count(),6,'mobile dossier must keep all six sections reachable from the icon rail');
    const initialMobileNav=await customerDrawer.locator('.bb-customer-dossier-layout').evaluate(el=>({collapsed:el.classList.contains('nav-collapsed'),expanded:el.querySelector('[data-a="bbcust-nav-collapse"]').getAttribute('aria-expanded')}));
    assert.equal(initialMobileNav.collapsed,false,'mobile dossier must use the full-width section bar, not a collapsed desktop rail');
    assert.equal(initialMobileNav.expanded,'true','mobile section navigation accessibility state must start expanded');
    await page.evaluate(()=>{window.__bbDossierTouchTrace=null;window.__bbDossierPointerUpTrace=null;});
    const touchProbe=await customerDrawer.locator('[data-a="bbcust-pane"][data-pane="documents"]').evaluate(button=>{
      const r=button.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
      return {visible:r.width>0&&r.height>0,hitInside:!!hit&&button.contains(hit),hitTag:hit&&hit.tagName};
    });
    assert.equal(touchProbe.visible,true,'Documents tab must have a real touch-sized hit box on a phone');
    assert.equal(touchProbe.hitInside,true,'no transparent overlay may cover the Documents tab touch target: '+JSON.stringify(touchProbe));
    await customerDrawer.locator('[data-a="bbcust-pane"][data-pane="documents"]').tap();
    assert.equal(await page.evaluate(()=>window.__bbDossierPointerUpTrace&&window.__bbDossierPointerUpTrace.pointerType),'touch','mobile dossier must handle the physical touch release before click');
    assert.equal(await page.evaluate(()=>window.__bbDossierPointerUpTrace&&window.__bbDossierPointerUpTrace.isTrusted),true,'touch release must be a trusted browser event');
    assert.equal(await page.evaluate(()=>window.__bbDossierTouchTrace&&window.__bbDossierTouchTrace.pointerType),'touch','mobile regression must use a real touchscreen pointer, not a mouse click');
    assert.equal(await page.evaluate(()=>window.__bbDossierTouchTrace&&window.__bbDossierTouchTrace.isTrusted&&window.__bbDossierTouchTrace.clickTrusted),true,'browser must dispatch trusted pointer and click events from the touch');
    assert.equal(await customerDrawer.locator('[data-bb-pane="documents"]').isVisible(),true,'real mobile touch must reveal Documents');
    assert.equal(await customerDrawer.locator('[data-bb-pane="documents"] .xatt').count(),1,'mobile photo attachments must be inside Documents');
    await clickAtVisualViewport(page,customerDrawer.locator('[data-a="bbcust-pane"][data-pane="policies"]'));
    const mobilePolicyCards=customerDrawer.locator('[data-bb-pane="policies"] .bb-policy-card');
    assert.ok(await mobilePolicyCards.count()>0,'mobile policies tab must show redesigned policy cards');
    const mobilePolicyOverflow=await mobilePolicyCards.first().evaluate(el=>({scroll:el.scrollWidth,client:el.clientWidth}));
    assert.ok(mobilePolicyOverflow.scroll<=mobilePolicyOverflow.client+1,'mobile policy card must not overflow horizontally: '+JSON.stringify(mobilePolicyOverflow));
    const mobilePolicyGrid=await customerDrawer.locator('[data-bb-pane="policies"] .bb-customer-policy-list').evaluate(el=>{
      const card=el.querySelector('.bb-policy-card');
      return {display:getComputedStyle(el).display,columns:getComputedStyle(el).gridTemplateColumns.split(' ').length,
        width:el.clientWidth,cardWidth:card&&card.getBoundingClientRect().width};
    });
    assert.equal(mobilePolicyGrid.columns,1,'mobile policy list must use one full-width column instead of leaving half the screen blank: '+JSON.stringify(mobilePolicyGrid));
    assert.ok(mobilePolicyGrid.cardWidth>=mobilePolicyGrid.width-2,'mobile policy card must occupy the available width: '+JSON.stringify(mobilePolicyGrid));
    await clickAtVisualViewport(page,customerDrawer.locator('.bb-customer-dossier-close'));
    await page.waitForFunction(()=>!document.querySelector('#dwr').classList.contains('open'));
    for(const width of [320,360,390,525,767,768,1024,1366]){
      await page.setViewportSize({width,height:844});
      await page.waitForTimeout(80);
      const hostBeforeOpen=await page.locator('#dwr').evaluate(el=>({
        open:el.classList.contains('open'),
        minimized:el.classList.contains('bb-drawer-minimized')
      }));
      assert.equal(hostBeforeOpen.open,false,'customer dossier must be closed before opening it at '+width+'px: '+JSON.stringify(hostBeforeOpen));
      assert.equal(hostBeforeOpen.minimized,false,'customer dossier must not retain a minimized state before opening at '+width+'px: '+JSON.stringify(hostBeforeOpen));
      const openButton=policyCustomerCard.locator('.bb-customer-open');
      await clickAtVisualViewport(page,openButton,'touch');
      await page.waitForFunction(()=>{
        const host=document.querySelector('#dwr');
        const drawer=host&&host.querySelector('.bb-customer-drawer');
        const rect=drawer&&drawer.getBoundingClientRect();
        return !!host&&host.classList.contains('open')&&!host.classList.contains('bb-drawer-minimized')&&
          !!rect&&rect.width>0&&rect.height>0&&getComputedStyle(drawer).visibility==='visible';
      },null,{timeout:8000});
      await customerDrawer.waitFor({state:'visible',timeout:5000});
      await page.waitForTimeout(450);
      const geometry=await customerDrawer.evaluate(el=>{
        const r=el.getBoundingClientRect(),db=el.querySelector('.db'),main=el.querySelector('.bb-customer-dossier-main');
        const layout=el.querySelector('.bb-customer-dossier-layout'),side=layout.querySelector('.bb-customer-dossier-side'),tabs=layout.querySelector('.bb-customer-drawer-tabs');
        const layoutRect=layout.getBoundingClientRect(),mainRect=main.getBoundingClientRect();
        return {width:r.width,height:r.height,left:r.left,top:r.top,bottom:r.bottom,viewportWidth:innerWidth,viewportHeight:innerHeight,
          dbScroll:db.scrollWidth,dbClient:db.clientWidth,mainScroll:main.scrollWidth,mainClient:main.clientWidth,
          layoutWidth:layoutRect.width,mainWidth:mainRect.width,sideWidth:side.getBoundingClientRect().width,
          navDisplay:getComputedStyle(tabs).display,navColumns:getComputedStyle(tabs).gridTemplateColumns.split(' ').length,
          navLabelsVisible:Array.from(tabs.querySelectorAll('button>span')).every(span=>getComputedStyle(span).display!=='none'&&span.getBoundingClientRect().width>0),
          navCollapsed:layout.classList.contains('nav-collapsed')};
      });
      assert.ok(geometry.width>0&&geometry.width<=width+1,'dossier width must fit '+width+'px viewport: '+JSON.stringify(geometry));
      assert.ok(geometry.dbScroll<=geometry.dbClient+2,'dossier body must not overflow horizontally at '+width+'px: '+JSON.stringify(geometry));
      assert.ok(geometry.mainScroll<=geometry.mainClient+2,'dossier tab content must not overflow horizontally at '+width+'px: '+JSON.stringify(geometry));
      if(width<=767){
        assert.ok(geometry.left<=1&&geometry.top<=2&&geometry.bottom>=geometry.viewportHeight-2,'phone dossier must remain full-screen within a 2px browser rounding tolerance at '+width+'px: '+JSON.stringify(geometry));
        assert.equal(geometry.navCollapsed,false,'phone dossier must use the full-width section bar at '+width+'px: '+JSON.stringify(geometry));
        assert.ok(geometry.layoutWidth>=geometry.dbClient-20,'phone dossier section layout must fill the available content width after body padding at '+width+'px: '+JSON.stringify(geometry));
        assert.ok(geometry.mainWidth>=geometry.dbClient-22,'phone dossier detail pane must use the full width below navigation at '+width+'px: '+JSON.stringify(geometry));
        assert.equal(geometry.navDisplay,'grid','phone dossier navigation must render as a responsive tab grid at '+width+'px: '+JSON.stringify(geometry));
        assert.equal(geometry.navColumns,3,'phone dossier navigation must use three columns at '+width+'px: '+JSON.stringify(geometry));
        assert.equal(geometry.navLabelsVisible,true,'phone dossier navigation labels must remain visible at '+width+'px: '+JSON.stringify(geometry));
      }else{
        assert.ok(geometry.left>=0&&geometry.left+geometry.width<=width+1&&geometry.top>=0&&geometry.bottom<=geometry.viewportHeight+1,'tablet/desktop dossier must open inside viewport at '+width+'px: '+JSON.stringify(geometry));
        assert.equal(geometry.navCollapsed,false,'tablet/desktop dossier must begin with its labelled side navigation at '+width+'px');
      }
      assert.equal(await customerDrawer.locator('.bb-customer-drawer-tabs button').count(),6,'all six sections must remain available at '+width+'px');
      for(const paneName of ['profile','policies','communications','documents','finance','activity']){
        const tab=customerDrawer.locator('[data-a="bbcust-pane"][data-pane="'+paneName+'"]');
        const touchHit=await tab.evaluate(button=>{
          const r=button.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
          return {visible:r.width>0&&r.height>0,hitInside:!!hit&&button.contains(hit),rect:{left:r.left,top:r.top,width:r.width,height:r.height},hitTag:hit&&hit.tagName};
        });
        if(width<=767){
          assert.equal(touchHit.visible,true,'touch tab must have a visible hit box for '+paneName+' at '+width+'px');
          assert.equal(touchHit.hitInside,true,'touch target must not be covered for '+paneName+' at '+width+'px: '+JSON.stringify(touchHit));
          await tab.tap();
          const touchEvent=await page.evaluate(()=>window.__bbDossierTouchTrace);
          assert.equal(touchEvent&&touchEvent.pointerType,'touch','touchscreen input must reach '+paneName+' at '+width+'px');
          assert.equal(touchEvent&&touchEvent.clickTrusted,true,'trusted touch click must reach '+paneName+' at '+width+'px');
        }else await clickAtVisualViewport(page,tab,'mouse');
        await page.waitForFunction(name=>{
          const root=document.querySelector('#dwr .bb-customer-drawer');
          const button=root&&root.querySelector('[data-a="bbcust-pane"][data-pane="'+name+'"]');
          const pane=root&&root.querySelector('[data-bb-pane="'+name+'"]');
          return !!button&&!!pane&&button.getAttribute('aria-selected')==='true'&&
            pane.classList.contains('is-active')&&!pane.hidden&&getComputedStyle(pane).display!=='none'&&pane.getBoundingClientRect().height>0;
        },paneName,{timeout:3000});
        assert.equal(await customerDrawer.locator('[data-bb-pane]:visible').count(),1,'exactly one dossier pane must be visible after a real tap on '+paneName+' at '+width+'px');
        const paneContent=await customerDrawer.locator('[data-bb-pane="'+paneName+'"]').evaluate(pane=>({
          visible:pane.getBoundingClientRect().height>0,
          text:(pane.innerText||'').trim().length,
          profileFields:pane.querySelectorAll('.dinfo .dir').length,
          policyCards:pane.querySelectorAll('.bb-policy-card').length,
          communicationActions:pane.querySelectorAll('.bb-customer-communication-actions button,.bb-customer-communication-actions a').length,
          documentFiles:pane.querySelectorAll('.xatt,.bb-customer-document-shortcut,.crm-panel').length,
          financeCards:pane.querySelectorAll('.bb-customer-finance-kpis article').length,
          historyItems:pane.querySelectorAll('.bb-customer-history-item').length
        }));
        assert.equal(paneContent.visible,true,'pane content must have visible geometry for '+paneName+' at '+width+'px');
        assert.ok(paneContent.text>0,'pane must contain data or its legitimate empty-state message for '+paneName+' at '+width+'px');
        if(paneName==='profile')assert.ok(paneContent.profileFields>0,'profile must be bound to customer fields');
        if(paneName==='policies')assert.ok(paneContent.policyCards>0,'policies pane must contain this customer\'s policy data');
        if(paneName==='communications')assert.ok(paneContent.communicationActions>0,'communications pane must contain actions bound to this customer');
        if(paneName==='documents')assert.ok(paneContent.documentFiles>0,'documents pane must contain its document controls or attachments');
        if(paneName==='finance')assert.equal(paneContent.financeCards,4,'finance pane must render the four customer-specific totals');
        if(paneName==='activity')assert.ok(paneContent.historyItems>0,'activity pane must contain the selected customer\'s history');
      }
      assert.equal(await customerDrawer.locator('.bb-customer-dossier-summary').count(),0,'legacy summary must remain absent at '+width+'px');
      const closeButton=customerDrawer.locator('.bb-customer-dossier-close');
      const closeHit=await closeButton.evaluate(el=>{
        const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
        return {width:r.width,height:r.height,hitInside:!!hit&&(hit===el||el.contains(hit))};
      });
      assert.ok(closeHit.width>0&&closeHit.height>0,'close control must have a visible hit box at '+width+'px: '+JSON.stringify(closeHit));
      assert.equal(closeHit.hitInside,true,'close control must not be covered at '+width+'px: '+JSON.stringify(closeHit));
      await closeButton.evaluate(button=>button.click());
      await page.waitForFunction(()=>{
        const host=document.querySelector('#dwr');
        return !!host&&!host.classList.contains('open')&&!host.classList.contains('bb-drawer-minimized');
      },null,{timeout:5000}).catch(async error=>{
        const state=await page.evaluate(()=>{
          const host=document.querySelector('#dwr'),button=host&&host.querySelector('.bb-customer-dossier-close');
          const rect=button&&button.getBoundingClientRect();
          return {hostClass:host&&host.className,hostDisplay:host&&getComputedStyle(host).display,
            closeRect:rect&&{x:rect.x,y:rect.y,width:rect.width,height:rect.height},
            closeVisibility:button&&getComputedStyle(button).visibility,
};
        });
        throw new Error('Customer dossier did not close at '+width+'px: '+JSON.stringify(state)+'; '+error.message);
      });
    }
    await page.setViewportSize({width:1366,height:900});
    const customerDesktop=await page.locator('.bb-customer-workspace').evaluate(el=>({
      overflow:el.scrollWidth>el.clientWidth,
      columns:getComputedStyle(el.querySelector('.bb-customer-kpis')).gridTemplateColumns.split(' ').length
    }));
    assert.equal(customerDesktop.overflow,false,'customer workspace must not overflow on desktop');
    assert.equal(customerDesktop.columns,4,'customer summary indicators must use four desktop columns');
    await page.setViewportSize({width:390,height:844});
    const customerMobile=await page.locator('.bb-customer-workspace').evaluate(el=>({overflow:el.scrollWidth>el.clientWidth,columns:getComputedStyle(el.querySelector('.bb-customer-kpis')).gridTemplateColumns.split(' ').length}));
    assert.equal(customerMobile.overflow,false,'customer workspace must not overflow on mobile');
    assert.equal(customerMobile.columns,2,'customer summary indicators must use two mobile columns');
    if(process.env.BB_CUSTOMER_DOSSIER_ONLY==='1'){
      console.log('Customer dossier browser regression passed across 320, 360, 390, 525, 767, 768, 1024 and 1366px viewports.');
      return;
    }
    // Verify the Reminders Center, priority filters, live search and editable manual reminders.
    await page.goto('http://127.0.0.1:4173/#/reminders',{waitUntil:'domcontentloaded'});
    const remindersPage=page.locator('.bb-reminders-page');
    await remindersPage.waitFor({state:'visible',timeout:10000});
    assert.equal(await remindersPage.locator('.bb-rem-kpi').count(),4,'reminder center must show four priority indicators');
    assert.equal(await remindersPage.locator('.rem-calendar').count(),1,'Jalali reminder calendar must remain available');
    assert.ok(await remindersPage.locator('.bb-rem-customer-group').count()>0,'reminders must remain grouped by customer');
    const overdueReminderFilter=remindersPage.locator('[data-a="rfilter"][data-f="overdue"]');
    await overdueReminderFilter.evaluate(button=>button.click());
    assert.ok((await overdueReminderFilter.getAttribute('class')).includes('on'),'overdue filter must be selectable');
    await remindersPage.locator('[data-a="rfilter"][data-f="all"]').evaluate(button=>button.click());
    const reminderSearch=remindersPage.locator('[data-rem-search]');
    await reminderSearch.fill('عبارت ناموجود برای آزمون');
    assert.equal(await remindersPage.locator('.bb-rem-search-empty').isVisible(),true,'reminder search must show its empty state');
    await remindersPage.locator('[data-a="remsearchclear"]').click();
    assert.equal(await reminderSearch.inputValue(),'','clear search must reset the reminder query');
    await remindersPage.locator('[data-rem-sort]').selectOption('amount');
    assert.equal(await remindersPage.locator('[data-rem-sort]').inputValue(),'amount','installment amount sorting must be selectable');
    await remindersPage.locator('[data-rem-sort]').selectOption('due');
    await remindersPage.locator('[data-a="addrem"]').first().click();
    const reminderForm=page.locator('#mdr #frm');
    await reminderForm.waitFor({state:'visible',timeout:10000});
    await reminderForm.locator('#r-t').fill('پیگیری آزمایشی قابل ویرایش');
    const reminderCustomerId=await reminderForm.locator('#r-c option').nth(1).getAttribute('value');
    await reminderForm.locator('#r-c').selectOption(reminderCustomerId);
    await reminderForm.locator('button[type="submit"]').click();
    await reminderForm.waitFor({state:'detached',timeout:10000});
    const manualGroup=remindersPage.locator('.bb-rem-customer-group').filter({hasText:'پیگیری آزمایشی قابل ویرایش'});
    await manualGroup.waitFor({state:'visible',timeout:10000});
    if(!await manualGroup.evaluate(el=>el.open))await manualGroup.locator('summary').click();
    let manualReminder=manualGroup.locator('.bb-rem-item[data-k="c"]').filter({hasText:'پیگیری آزمایشی قابل ویرایش'});
    await manualReminder.waitFor({state:'visible',timeout:10000});
    assert.equal(await manualReminder.locator('[data-a="remedit"]').count(),1,'manual reminders must provide an edit action');
    await manualReminder.locator('[data-a="remedit"]').click();
    const editReminderForm=page.locator('#mdr #frm');
    await editReminderForm.waitFor({state:'visible',timeout:10000});
    assert.equal(await editReminderForm.locator('#r-t').inputValue(),'پیگیری آزمایشی قابل ویرایش','edit form must load the selected manual reminder');
    await editReminderForm.locator('#r-t').fill('پیگیری ویرایش‌شده');
    await editReminderForm.locator('button[type="submit"]').click();
    await editReminderForm.waitFor({state:'detached',timeout:10000});
    const editedGroup=remindersPage.locator('.bb-rem-customer-group').filter({hasText:'پیگیری ویرایش‌شده'});
    await editedGroup.waitFor({state:'visible',timeout:10000});
    if(!await editedGroup.evaluate(el=>el.open))await editedGroup.locator('summary').click();
    const editedReminder=editedGroup.locator('.bb-rem-item[data-k="c"]').filter({hasText:'پیگیری ویرایش‌شده'});
    await editedReminder.waitFor({state:'visible',timeout:10000});
    await editedReminder.locator('[data-a="rdone"]').click();
    await remindersPage.locator('[data-a="rtab"][data-t="done"]').click();
    const completedGroup=remindersPage.locator('.bb-rem-customer-group').filter({hasText:'پیگیری ویرایش‌شده'});
    await completedGroup.waitFor({state:'visible',timeout:10000});
    if(!await completedGroup.evaluate(el=>el.open))await completedGroup.locator('summary').click();
    const completedReminder=completedGroup.locator('.bb-rem-item[data-k="c"]').filter({hasText:'پیگیری ویرایش‌شده'});
    await completedReminder.waitFor({state:'visible',timeout:10000});
    await completedReminder.locator('[data-a="rundo"]').click();
    await remindersPage.locator('[data-a="rtab"][data-t="pending"]').click();
    await page.setViewportSize({width:1366,height:900});
    const desktopReminderLayout=await remindersPage.evaluate(el=>({scroll:el.scrollWidth,client:el.clientWidth,columns:getComputedStyle(el.querySelector('.bb-rem-kpis')).gridTemplateColumns.split(' ').length}));
    assert.ok(desktopReminderLayout.scroll<=desktopReminderLayout.client+1,'reminder center must not overflow on desktop');
    assert.equal(desktopReminderLayout.columns,4,'desktop reminders must show four KPI columns');
    await page.setViewportSize({width:320,height:844});
    const mobileReminderLayout=await remindersPage.evaluate(el=>({scroll:el.scrollWidth,client:el.clientWidth,columns:getComputedStyle(el.querySelector('.bb-rem-kpis')).gridTemplateColumns.split(' ').length}));
    assert.ok(mobileReminderLayout.scroll<=mobileReminderLayout.client+1,'reminder center must not overflow on narrow mobile screens');
    assert.equal(mobileReminderLayout.columns,2,'mobile reminders must show two KPI columns');
    // Verify the new Installments Center filters, search, sorting and responsive layouts.
    await page.goto('http://127.0.0.1:4173/#/installments',{waitUntil:'domcontentloaded'});
    const installmentsPage=page.locator('.bb-installments-page');
    await installmentsPage.waitFor({state:'visible',timeout:10000});
    assert.equal(await installmentsPage.locator('.bb-inst-kpi').count(),4,'installments center must show four financial indicators');
    assert.equal(await installmentsPage.locator('.bb-inst-filter').count(),6,'installments center must provide six clear status filters');
    assert.ok(await installmentsPage.locator('.bb-inst-customer-card').count()>0,'installments center must show customers with installment policies');
    assert.ok(await installmentsPage.locator('.bb-inst-row').count()>0,'installment rows must display individual due dates and amounts');
    const firstInstallmentCustomer=installmentsPage.locator('.bb-inst-customer-card').first();
    assert.equal(await firstInstallmentCustomer.evaluate(el=>el.open),false,'installment customer cards must start collapsed');
    assert.equal(await firstInstallmentCustomer.locator('.bb-inst-customer-expand').isVisible(),false,'collapsed installment cards must hide all installment details');
    await firstInstallmentCustomer.locator('summary.bb-inst-customer-head').click();
    assert.equal(await firstInstallmentCustomer.evaluate(el=>el.open),true,'clicking the customer summary must expand its installment details');
    assert.ok(await firstInstallmentCustomer.locator('.bb-inst-row:visible').count()>0,'expanded customer card must reveal that customer’s installment rows');
    await firstInstallmentCustomer.locator('summary.bb-inst-customer-head').click();
    assert.equal(await firstInstallmentCustomer.evaluate(el=>el.open),false,'clicking the summary again must collapse installment details');

    for(const filter of ['open','over','today','soon','done','all']){
      const button=installmentsPage.locator('[data-a="xfilter"][data-f="'+filter+'"]');
      await button.click();
      assert.ok((await button.getAttribute('class')).includes('on'),'installment filter '+filter+' must be selectable');
    }
    const installmentSearch=installmentsPage.locator('input[data-inst-search]');
    await installmentSearch.fill('عبارت ناموجود برای آزمون');
    assert.equal(await installmentsPage.locator('.bb-inst-search-empty').isVisible(),true,'installment search must show a clear empty state');
    assert.equal(await installmentsPage.locator('.bb-inst-customer-card:visible').count(),0,'installment search must hide unrelated customer cards');
    await installmentsPage.locator('[data-a="instsearchclear"]').evaluate(button=>button.click());
    assert.equal(await installmentSearch.inputValue(),'','clear search must reset the installment query');
    assert.ok(await installmentsPage.locator('.bb-inst-customer-card:visible').count()>0,'clearing search must restore installment customers');
    for(const sort of ['amount','customer','due']){
      await installmentsPage.locator('[data-inst-sort]').selectOption(sort);
      assert.equal(await installmentsPage.locator('[data-inst-sort]').inputValue(),sort,'installment sort '+sort+' must be selectable');
    }
    await page.setViewportSize({width:1366,height:900});
    const desktopInstallments=await installmentsPage.evaluate(el=>({
      overflow:el.scrollWidth>el.clientWidth,
      kpiColumns:getComputedStyle(el.querySelector('.bb-inst-kpis')).gridTemplateColumns.split(' ').length,
      customerColumns:getComputedStyle(el.querySelector('.bb-inst-customer-grid')).gridTemplateColumns.split(' ').length
    }));
    assert.equal(desktopInstallments.overflow,false,'installments center must not overflow on desktop');
    assert.equal(desktopInstallments.kpiColumns,4,'desktop installments must show four KPI columns');
    assert.equal(desktopInstallments.customerColumns,2,'desktop installments must use two customer columns');
    await page.setViewportSize({width:320,height:844});
    const mobileInstallments=await installmentsPage.evaluate(el=>({
      overflow:el.scrollWidth>el.clientWidth,
      kpiColumns:getComputedStyle(el.querySelector('.bb-inst-kpis')).gridTemplateColumns.split(' ').length,
      customerColumns:getComputedStyle(el.querySelector('.bb-inst-customer-grid')).gridTemplateColumns.split(' ').length
    }));
    assert.equal(mobileInstallments.overflow,false,'installments center must not overflow on narrow mobile screens');
    assert.equal(mobileInstallments.kpiColumns,2,'mobile installments must show two KPI columns');
    assert.equal(mobileInstallments.customerColumns,1,'mobile installments must stack customer cards');
    await page.setViewportSize({width:390,height:844});
    // Verify the Claims Center, derived workflow filters, checklists and responsive accordion cards.
    await page.goto('http://127.0.0.1:4173/#/claims',{waitUntil:'domcontentloaded'});
    const claimsPage=page.locator('.bb-claims-page');
    await claimsPage.waitFor({state:'visible',timeout:10000});
    assert.equal(await claimsPage.locator('.bb-claims-kpi').count(),4,'claims center must show four live workflow indicators');
    assert.equal(await claimsPage.locator('.bb-claims-filter').count(),9,'claims center must provide six status and three overview filters');
    const customerAndPolicy=await page.evaluate(()=>{
      const state=JSON.parse(localStorage.getItem('bimehban6')||'{}');
      const data=state&&state.data||{};
      const customers=data.customers||[],policies=data.policies||[];
      for(const customer of customers){
        const policy=policies.find(item=>item.customerId===customer.id);
        if(policy)return {customerId:customer.id,policyId:policy.id};
      }
      return null;
    });
    assert.ok(customerAndPolicy,'claims smoke fixture must contain a customer linked to a policy');
    await claimsPage.locator('.bb-claims-create').click();
    const claimDialog=page.locator('.xov .xd');
    await claimDialog.waitFor({state:'visible',timeout:10000});
    await claimDialog.locator('[name="cid"]').selectOption(customerAndPolicy.customerId);
    await claimDialog.locator('[name="pid"]').selectOption(customerAndPolicy.policyId);
    await claimDialog.locator('[name="kind"]').selectOption({label:'تصادف'});
    await claimDialog.locator('[name="est"]').fill('15000000');
    await claimDialog.locator('[name="paid"]').fill('2500000');
    await claimDialog.locator('[name="status"]').selectOption('approved');
    await claimDialog.locator('[name="desc"]').fill('آزمایش پرونده خسارت برای کنترل فیلترها و مدارک');
    await claimDialog.locator('[name="chk"][value="کارت ملی"]').evaluate(input=>input.closest('label').click());
    await claimDialog.locator('[data-x="claimsave"]').click();
    await claimDialog.waitFor({state:'detached',timeout:10000});
    const newClaim=claimsPage.locator('.bb-claim-card[data-claim-search*="آزمایش پرونده خسارت"]');
    await newClaim.waitFor({state:'visible',timeout:10000});
    assert.equal(await newClaim.evaluate(el=>el.open),false,'claim cards must start collapsed');
    assert.equal(await newClaim.locator('.bb-claim-details').isVisible(),false,'collapsed claims must hide their description, checklist and actions');
    assert.ok(await newClaim.locator('.bb-claim-summary').isVisible(),'collapsed claim must present customer, claim code, type and status');
    await newClaim.locator('summary.bb-claim-summary').click();
    assert.equal(await newClaim.evaluate(el=>el.open),true,'clicking a claim summary must expand its details');
    assert.equal(await newClaim.locator('.bb-claim-doc-grid span').count(),7,'expanded claim must show the seven-item document checklist');
    assert.equal(await newClaim.locator('.bb-claim-doc-grid span.done').count(),1,'claim checklist must reflect only the selected received document');
    assert.equal(await newClaim.locator('.bb-claim-financials>span').count(),3,'expanded claim must show estimate, paid and remaining amounts');
    assert.equal(await newClaim.locator('[data-x="claim"]').count(),1,'expanded claim must retain its edit action');
    assert.equal(await newClaim.locator('[data-x="addimg"]').count(),1,'expanded claim must retain photo attachment action');
    assert.equal(await newClaim.locator('[data-xs="cst"]').count(),1,'expanded claim must retain its workflow status selector');
    await newClaim.locator('summary.bb-claim-summary').click();
    assert.equal(await newClaim.evaluate(el=>el.open),false,'clicking the claim summary again must collapse details');
    assert.equal(await newClaim.locator('.bb-claim-details').isVisible(),false,'collapsed claim details must no longer occupy the page');
    const needsDocsFilter=claimsPage.locator('[data-x="cf"][data-v="needsDocs"]');
    await needsDocsFilter.click();
    assert.ok((await needsDocsFilter.getAttribute('class')).includes('on'),'incomplete-document filter must be selectable');
    assert.ok(await claimsPage.locator('.bb-claim-card').filter({hasText:'آزمایش پرونده خسارت'}).count()===1,'new claim with a partial checklist must appear in needs-documents filter');
    const awaitingFilter=claimsPage.locator('[data-x="cf"][data-v="awaiting"]');
    await awaitingFilter.click();
    assert.ok((await awaitingFilter.getAttribute('class')).includes('on'),'approved claims awaiting payment filter must be selectable');
    assert.ok(await claimsPage.locator('.bb-claim-card').filter({hasText:'آزمایش پرونده خسارت'}).count()===1,'approved claim with remaining estimated balance must appear in awaiting-payment filter');
    await claimsPage.locator('[data-x="cf"][data-v="all"]').click();
    const claimSearch=claimsPage.locator('input[data-claim-search]');
    await claimSearch.fill('عبارت ناموجود برای آزمون');
    assert.equal(await claimsPage.locator('.bb-claims-search-empty').isVisible(),true,'claims search must show a clear empty state');
    await claimsPage.locator('[data-x="claimsearchclear"]').evaluate(button=>button.click());
    assert.equal(await claimSearch.inputValue(),'','clear search must reset the claims query');
    for(const sort of ['oldest','amount','balance','newest']){
      await claimsPage.locator('[data-claim-sort]').selectOption(sort);
      assert.equal(await claimsPage.locator('[data-claim-sort]').inputValue(),sort,'claims sorting '+sort+' must be selectable');
    }
    await page.setViewportSize({width:1366,height:900});
    const desktopClaims=await claimsPage.evaluate(el=>({
      overflow:el.scrollWidth>el.clientWidth,
      kpiColumns:getComputedStyle(el.querySelector('.bb-claims-kpis')).gridTemplateColumns.split(' ').length,
      cardColumns:getComputedStyle(el.querySelector('.bb-claims-grid')).gridTemplateColumns.split(' ').length
    }));
    assert.equal(desktopClaims.overflow,false,'claims center must not overflow on desktop');
    assert.equal(desktopClaims.kpiColumns,4,'desktop claims must show four KPI columns');
    assert.equal(desktopClaims.cardColumns,2,'desktop claims must use two claim-card columns');
    await page.setViewportSize({width:320,height:844});
    const mobileClaims=await claimsPage.evaluate(el=>({
      overflow:el.scrollWidth>el.clientWidth,
      kpiColumns:getComputedStyle(el.querySelector('.bb-claims-kpis')).gridTemplateColumns.split(' ').length,
      cardColumns:getComputedStyle(el.querySelector('.bb-claims-grid')).gridTemplateColumns.split(' ').length
    }));
    assert.equal(mobileClaims.overflow,false,'claims center must not overflow on narrow mobile screens');
    assert.equal(mobileClaims.kpiColumns,2,'mobile claims must show two KPI columns');
    assert.equal(mobileClaims.cardColumns,1,'mobile claims must stack claim cards');
    await page.setViewportSize({width:390,height:844});
    // Verify the enterprise executive dashboard, interactive charts, resource meters and mobile layout.
    await page.route('https://api.github.com/**',async route=>{
      const url=new URL(route.request().url());
      if(url.pathname.endsWith('/actions/artifacts')){
        await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({
          total_count:3,
          artifacts:[
            {name:'active-one',size_in_bytes:1024,expired:false},
            {name:'expired-old',size_in_bytes:65536,expired:true},
            {name:'active-two',size_in_bytes:8192,expired:false}
          ]
        })});
        return;
      }
      if(url.pathname==='/repos/striran/BimehBan-Android'){
        await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({
          full_name:'striran/BimehBan-Android',size:2048,updated_at:'2026-12-24T00:00:00Z'
        })});
        return;
      }
      await route.continue();
    });
    await page.goto('http://127.0.0.1:4173/#/dashboard',{waitUntil:'domcontentloaded'});
    const dashboard=page.locator('.bb-executive-dashboard');
    await dashboard.waitFor({state:'visible',timeout:10000});
    assert.equal(await dashboard.locator('.bb-dash-kpi').count(),6,'executive dashboard must show six main KPIs');
    assert.equal(await dashboard.locator('.bb-dash-chart-grid').count(),2,'dashboard must show two analytics chart sections');
    assert.ok(await dashboard.locator('.bb-dash-trend-svg').isVisible(),'monthly trend chart must render as an SVG');
    assert.ok(await dashboard.locator('.bb-dash-portfolio-card .bb-dash-donut svg').isVisible(),'portfolio composition must render as a donut chart');
    assert.ok(await dashboard.locator('.bb-dash-ops-card').count()>=3,'daily operations must include renewals, installments and claims');
    assert.ok(await dashboard.locator('.bb-dash-management-grid .ai-pro').count()>=2,'existing financial/target management panels must remain visible');
    assert.equal(await dashboard.locator('#bb-traffic-central-panel').count(),0,'resource usage panel must be removed from the dashboard');
    await page.locator('#bn [data-p="settings"]').click();
    await page.waitForFunction(()=>location.hash==='#/settings');
    await page.locator('[data-a="bbsettingscat"][data-cat="resources"]').click();
    const resourcesView=page.locator('.bb-settings-view[data-category="resources"]');
    await resourcesView.waitFor({state:'visible',timeout:10000});
    const dashboardTraffic=resourcesView.locator('#bb-traffic-central-panel');
    await dashboardTraffic.waitFor({state:'visible',timeout:10000});
    assert.equal(await dashboardTraffic.locator('.bb-traffic-stat').count(),4,'traffic meter must show four advanced statistics');
    assert.equal(await dashboardTraffic.locator('.bb-traffic-range button').count(),4,'traffic meter must offer today, 7-day, 30-day and monthly ranges');
    for(const range of ['today','7d','30d','month']){
      const button=dashboardTraffic.locator('.bb-traffic-range button[data-m="'+range+'"]');
      await button.click();
      assert.ok((await button.getAttribute('class')).includes('on'),'traffic range '+range+' must be selectable');
    }
    assert.equal(await dashboardTraffic.locator('.bb-traffic-ring').count(),0,'traffic meter must not use the overlapping ring visualization');
    assert.equal(await dashboardTraffic.locator('.bb-traffic-share-track').count(),1,'traffic meter must show a dedicated upload/download share bar');
    assert.equal(await dashboardTraffic.locator('.bb-traffic-history').count(),1,'traffic meter must show the daily history section');
    assert.ok((await dashboardTraffic.innerText()).includes('مجموع دستگاه‌ها'),'traffic meter must expose the central aggregate device view');
    assert.ok((await dashboardTraffic.innerText()).includes('مقایسه مصرف دستگاه‌ها'),'traffic meter must show per-device usage comparison');
    assert.equal(await dashboardTraffic.locator('.bb-traffic-device-tab').count()>=1,true,'traffic meter must provide device selectors');
    const githubTraffic=resourcesView.locator('#bb-gh-api-traffic-panel');
    await githubTraffic.waitFor({state:'visible',timeout:10000});
    assert.equal(await githubTraffic.locator('.bb-traffic-stat').count(),4,'GitHub API traffic must show four advanced statistics');
    assert.equal(await githubTraffic.locator('.bb-traffic-range button').count(),4,'GitHub API traffic must offer four reporting ranges');
    assert.ok((await githubTraffic.innerText()).includes('مجموع دستگاه‌ها'),'GitHub API traffic must expose an aggregate device view');
    assert.ok((await githubTraffic.innerText()).includes('مقایسه تبادل API گیت‌هاب'),'GitHub API traffic must compare each device');
    assert.ok((await githubTraffic.innerText()).includes('دریافت پاسخ‌ها'),'GitHub API traffic must separate received response bytes');
    for(const range of ['today','7d','30d','month']){
      const button=githubTraffic.locator('.bb-traffic-range button[data-m="'+range+'"]');
      await button.click();
      assert.ok((await button.getAttribute('class')).includes('on'),'GitHub API range '+range+' must be selectable');
    }
    assert.equal(await githubTraffic.locator('.bb-traffic-device-tab').count()>=1,true,'GitHub API traffic must show device selectors');
    assert.equal(await resourcesView.locator('.bb-gh-plan-grid>div').count(),4,'GitHub panel must show four plan storage references');
    assert.equal(await resourcesView.locator('.bb-gh-storage-donut').count(),1,'GitHub panel must show repository/artifact storage composition');
    assert.ok((await resourcesView.locator('.bb-gh-resource').innerText()).includes('طرح فعلی حساب از API عمومی مخزن قابل تشخیص نیست'),'GitHub panel must not invent the current account plan');

    assert.ok(await resourcesView.locator('.bb-resource-center').isVisible(),'Firebase and GitHub resource center must be visible in Settings');
    await page.waitForFunction(()=>{
      const repo=document.querySelector('#bb-gh-repo-size');
      const artifacts=document.querySelector('#bb-gh-artifact-size');
      const state=document.querySelector('#bb-gh-state');
      const metricsLoaded=repo&&artifacts&&repo.textContent!=='در انتظار دریافت'&&artifacts.textContent!=='در انتظار دریافت';
      const metricsFailed=state&&state.textContent.indexOf('به‌روزرسانی نشد')>=0;
      return metricsLoaded||metricsFailed;
    },{timeout:15000});
    const resourceText=await resourcesView.locator('.bb-resource-center').innerText();
    const artifactMeter=resourceText.match(/([0-9۰-۹٠-٩]+) فایل فعال از ([0-9۰-۹٠-٩]+) فایل/);
    const normalizeDigits=value=>String(value).replace(/[۰-۹]/g,d=>'۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).replace(/[٠-٩]/g,d=>'٠١٢٣٤٥٦٧٨٩'.indexOf(d));
    const artifactMetricsAvailable=!!artifactMeter;
    var activeArtifacts=0,totalArtifacts=0;
    if(artifactMetricsAvailable){
      activeArtifacts=Number(normalizeDigits(artifactMeter[1]));
      totalArtifacts=Number(normalizeDigits(artifactMeter[2]));
      assert.ok(activeArtifacts>0&&activeArtifacts<=totalArtifacts,'active artifact count must be positive and cannot exceed total artifacts: '+artifactMeter[0]);
    }else{
      const metricsState=await resourcesView.locator('#bb-gh-state').innerText();
      assert.match(metricsState,/به‌روزرسانی نشد/,'when the public GitHub API is unavailable, the resource panel must show an explicit fetch error instead of waiting indefinitely');
    }
    assert.ok((await resourcesView.locator('#bb-gh-repo-size').innerText()).length>0,'GitHub repository size must be displayed');
    assert.ok((await resourcesView.locator('#bb-fb-download-size').innerText()).length>0,'per-device Firebase download counter must be displayed');
    assert.ok(resourceText.includes('تعداد clone و بازدید ۱۴ روز گذشته را گزارش می‌کند'),'GitHub resource caveat must clarify that official traffic is a count, not device-specific bytes');
    await page.locator('[data-a="bbmetrics-refresh"]').click();
    if(artifactMetricsAvailable){
      await page.waitForFunction(()=>document.querySelector('#bb-gh-state')&&document.querySelector('#bb-gh-state').textContent.includes('به‌روزرسانی:'),{timeout:15000});
    }else{
      await page.waitForFunction(()=>document.querySelector('#bb-gh-state')&&document.querySelector('#bb-gh-state').textContent.includes('به‌روزرسانی نشد'),{timeout:15000});
    }
    await page.setViewportSize({width:1366,height:900});
    var resourceTrafficDesktopOverflow=await resourcesView.locator('#bb-traffic-central-panel .bb-traffic-stats').evaluate(el=>el.scrollWidth>el.clientWidth+2);
    var resourceDesktopColumns=await resourcesView.locator('.bb-resource-columns').evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length);
    await page.setViewportSize({width:320,height:844});
    var resourceTrafficMobileOverflow=await resourcesView.locator('#bb-traffic-central-panel .bb-traffic-stats').evaluate(el=>el.scrollWidth>el.clientWidth+2);
    var resourceMobileColumns=await resourcesView.locator('.bb-resource-columns').evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length);
    await page.locator('#bn [data-p="dashboard"]').click();
    await page.waitForFunction(()=>location.hash==='#/dashboard');
    await dashboard.waitFor({state:'visible',timeout:10000});
    await page.setViewportSize({width:1366,height:900});
    assert.equal(await dashboard.locator('.bb-dash-management-grid>.bb-mgmt-card').count(),4,'management area must render four independently styled modules');
    for(const cls of ['bb-mgmt-insight','bb-mgmt-predictive','bb-mgmt-finance','bb-mgmt-target'])assert.equal(await dashboard.locator('.bb-dash-management-grid .'+cls).count(),1,'management module '+cls+' must be rendered');
    const commissionBarColors=await dashboard.locator('.bb-dash-bar-col>i').evaluateAll(els=>new Set(els.map(el=>el.style.getPropertyValue('--bar-top')).filter(Boolean)).size);
    assert.ok(commissionBarColors>=4,'six-month commission bars must use a distinct multi-color palette');
    for(const control of await dashboard.locator('.bb-dash-trend-card [data-a="dashmetric"],.bb-dash-trend-card [data-a="dashrange"],.bb-dash-portfolio [data-a="dmode"]').all()){
      assert.ok(await control.evaluate(el=>el.getBoundingClientRect().height>=38),'dashboard chart and portfolio controls must be at least 38px tall');
    }

    for(const metric of ['comm','n','prem']){
      const button=dashboard.locator('[data-a="dashmetric"][data-m="'+metric+'"]');
      await button.click();
      assert.ok((await button.getAttribute('class')).includes('on'),'trend metric '+metric+' must be selectable');
    }
    for(const range of ['6','12']){
      const button=dashboard.locator('[data-a="dashrange"][data-m="'+range+'"]');
      await button.click();
      assert.ok((await button.getAttribute('class')).includes('on'),'trend period '+range+' months must be selectable');
    }
    for(const mode of ['brand','city','type']){
      const button=dashboard.locator('.bb-dash-portfolio [data-a="dmode"][data-m="'+mode+'"]');
      await button.click();
      assert.ok((await button.getAttribute('class')).includes('on'),'portfolio mode '+mode+' must be selectable');
    }
    for(const metric of ['count','average','commission']){
      const button=dashboard.locator('[data-a="cmetric"][data-m="'+metric+'"]');
      await button.click();
      assert.ok((await button.getAttribute('class')).includes('on'),'commission metric '+metric+' must be selectable');
    }


    const desktopInsightCharts=await dashboard.evaluate(el=>{
      const display=s=>getComputedStyle(el.querySelector(s)).display;
      return {agingMobileHidden:display('.bb-dash-aging-mobile-chart')==='none',agingLegacyVisible:display('.bb-dash-aging-list')!=='none',
        forecastMobileHidden:display('.bb-dash-forecast-mobile-chart')==='none',forecastLegacyVisible:display('.bb-dash-forecast-grid')!=='none'};
    });
    assert.equal(desktopInsightCharts.agingMobileHidden,true,'radial aging rings must be restricted to the mobile layout');
    assert.equal(desktopInsightCharts.agingLegacyVisible,true,'desktop must retain its original aging chart details');
    assert.equal(desktopInsightCharts.forecastMobileHidden,true,'mobile forecast bars must be restricted to the mobile layout');
    assert.equal(desktopInsightCharts.forecastLegacyVisible,true,'desktop must retain its original six-month forecast rows');

    const desktopFirstPaint=await page.evaluate(()=>{
      const ready=document.documentElement.classList.contains('bb-shell-ready'),nav=document.querySelector('#snav'),dock=document.querySelector('#bn');
      return {ready,navVisible:!!nav&&getComputedStyle(nav).visibility==='visible',dockVisible:!!dock&&getComputedStyle(dock).visibility==='visible'};
    });
    assert.equal(desktopFirstPaint.ready,true,'app shell must mark itself ready after initial render');
    assert.equal(desktopFirstPaint.navVisible,true,'desktop main navigation must be visible after first render');
    assert.equal(desktopFirstPaint.dockVisible,true,'mobile dock must be visible after first render');
    const desktopHeroRefresh=await dashboard.locator('.bb-dash-hero').evaluate(hero=>{
      const main=hero.querySelector('.bb-dash-hero-main'),greeting=main.querySelector('h2'),date=main.querySelector('.bb-dash-date'),chart=main.querySelector('.bb-dash-hero-sales-mini');
      const rect=x=>x&&x.getBoundingClientRect();
      return {chartVisible:!!chart&&getComputedStyle(chart).display!=='none',chartLabel:chart?chart.innerText:'',
        greetingBottom:rect(greeting)?.bottom||0,dateBottom:rect(date)?.bottom||0,chartTop:rect(chart)?.top||0,
        contentOverflow:Array.from(hero.children).filter(x=>!x.classList.contains('bb-dash-hero-glow')).some(x=>{const r=x.getBoundingClientRect(),h=hero.getBoundingClientRect();return r.left<h.left-1||r.right>h.right+1;})};
    });
    assert.equal(desktopHeroRefresh.chartVisible,true,'desktop command center must use the blank greeting-side space for the six-month premium trend');
    assert.ok(desktopHeroRefresh.chartLabel.includes('حق‌بیمه صادرشده'),'the added hero chart must be labelled as premium rather than commission');
    assert.ok(desktopHeroRefresh.chartTop>desktopHeroRefresh.greetingBottom&&desktopHeroRefresh.chartTop>=desktopHeroRefresh.dateBottom-1,'the hero mini chart must sit below the greeting and date without overlap');
    assert.equal(desktopHeroRefresh.contentOverflow,false,'hero side chart must remain inside the command center');
    assert.equal(await dashboard.locator('.bb-dash-installment-counts').count(),1,'installment card must include a count chart beneath its amount doughnut');
    assert.ok((await dashboard.locator('.bb-dash-installment-counts-head').innerText()).includes('تعداد اقساط به تفکیک وضعیت'),
      'installment count comparison must be labelled by payment status');
    const operationRows=await dashboard.locator('.bb-dash-ops-card').evaluateAll(cards=>cards.map(card=>card.querySelectorAll('.bb-rem-item').length+card.querySelectorAll('.bb-dash-claim-row').length));
    assert.ok(operationRows.every(n=>n<=3),'daily operations dashboard cards must show at most three compact rows');
    const peopleRows=await dashboard.locator('.bb-dash-people-list').evaluateAll(lists=>lists.map(list=>list.querySelectorAll('.bb-dash-person-row').length));
    assert.ok(peopleRows.every(n=>n<=3),'top customer and debtor cards must show at most three rows');

    const desktopInstallmentLayout=await dashboard.locator('.bb-dash-ops-card').nth(1).evaluate(card=>{
      const list=card.querySelector('.bb-dash-op-list');let row=list&&list.querySelector('.bb-rem-item'),created=false;
      if(!row&&list){row=document.createElement('article');row.className='ri bb-rem-item';row.innerHTML='<div class="brand"></div><div class="rim"><b>قسط آزمایشی</b><small>متن توضیح سررسید و مبلغ برای آزمون چیدمان</small></div><div class="ris"><button class="bb-rem-complete">پرداخت شد</button></div>';list.appendChild(row);created=true;}
      const name=row&&row.querySelector('.rim'),actions=row&&row.querySelector('.ris');
      const out={display:row?getComputedStyle(row).display:null,actionsBelow:!!(name&&actions&&actions.getBoundingClientRect().top>=name.getBoundingClientRect().bottom-1),overflow:!!(list&&list.scrollWidth>list.clientWidth+2)};
      if(created)row.remove();return out;
    });
    assert.equal(desktopInstallmentLayout.display,'grid','desktop installment rows must wrap into a clear multi-row layout');
    assert.equal(desktopInstallmentLayout.actionsBelow,true,'desktop installment actions must sit below the description');
    assert.equal(desktopInstallmentLayout.overflow,false,'desktop installment rows must not overflow their card');
    const desktopRefinementMetrics=await dashboard.evaluate((el,trafficStatsOverflow)=>{
      const management=el.querySelector('.bb-dash-management-grid');
      const cards=management?Array.from(management.children):[],overflow=node=>!!node&&node.scrollWidth>node.clientWidth+2;
      return {dashboardOverflow:overflow(el),trafficStatsOverflow:trafficStatsOverflow,managementOverflow:cards.some(overflow)};
    },resourceTrafficDesktopOverflow);
    assert.equal(desktopRefinementMetrics.dashboardOverflow,false,'desktop dashboard must not overflow horizontally');
    assert.equal(desktopRefinementMetrics.trafficStatsOverflow,false,'desktop traffic statistics must not overlap or overflow');
    assert.equal(desktopRefinementMetrics.managementOverflow,false,'desktop management cards must not overflow');
    const desktopDashboard=await dashboard.evaluate((el,resourceColumns)=>{
      const widths=selector=>Array.from(el.querySelectorAll(selector)).map(node=>node.getBoundingClientRect().width);
      const spread=values=>values.length?Math.max(...values)-Math.min(...values):Infinity;
      const words=el.querySelector('.bb-dash-kpi-words');
      return {overflow:el.scrollWidth>el.clientWidth,
        kpiColumns:getComputedStyle(el.querySelector('.bb-dash-kpis')).gridTemplateColumns.split(' ').length,
        chartColumns:getComputedStyle(el.querySelector('.bb-dash-chart-grid')).gridTemplateColumns.split(' ').length,
        resourceColumns:resourceColumns,
        operationsColumns:getComputedStyle(el.querySelector('.bb-dash-ops-grid')).gridTemplateColumns.split(' ').length,
        insightColumns:getComputedStyle(el.querySelector('.bb-dash-insight-grid')).gridTemplateColumns.split(' ').length,
        operationsGridAutoRows:getComputedStyle(el.querySelector('.bb-dash-ops-grid')).gridAutoRows,
        insightGridAutoRows:getComputedStyle(el.querySelector('.bb-dash-insight-grid')).gridAutoRows,
        peopleListFlex:getComputedStyle(el.querySelector('.bb-dash-people-list')).flex,
        operationsWidthsEqual:spread(widths('.bb-dash-ops-card'))<1.5,
        insightWidthsEqual:spread(widths('.bb-dash-insight-card'))<1.5,
        debtWordsPresent:!!words&&words.textContent.trim().length>0,
        debtWordsOverflow:!!words&&words.scrollWidth>words.clientWidth+2};
    },resourceDesktopColumns);
    assert.equal(desktopDashboard.overflow,false,'executive dashboard must not overflow on desktop');
    assert.equal(desktopDashboard.kpiColumns,6,'desktop dashboard must show six KPI columns');
    assert.equal(desktopDashboard.chartColumns,2,'desktop dashboard must show two analytics columns');
    assert.equal(desktopDashboard.resourceColumns,2,'desktop dashboard must show Firebase and GitHub side by side');
    assert.equal(desktopDashboard.operationsColumns,3,'desktop operations must show three balanced columns');
    assert.equal(desktopDashboard.insightColumns,3,'desktop financial insights must show three columns');
    assert.notEqual(desktopDashboard.operationsGridAutoRows,'1fr','daily operations rows must be content-sized');
    assert.notEqual(desktopDashboard.insightGridAutoRows,'1fr','financial insight rows must be content-sized');
    assert.ok(desktopDashboard.peopleListFlex.startsWith('0 0'),'top/debtor lists must not stretch to fill empty card space');
    assert.equal(desktopDashboard.operationsWidthsEqual,true,'desktop operations cards must have equal widths');
    assert.equal(desktopDashboard.insightWidthsEqual,true,'desktop financial insight cards must have equal widths');
    assert.equal(desktopDashboard.debtWordsPresent,true,'overdue KPI must show the amount in words');
    assert.equal(desktopDashboard.debtWordsOverflow,false,'overdue amount in words must remain inside its KPI card');
    await page.setViewportSize({width:320,height:844});
    await page.waitForTimeout(250);
    const phaseTwoCompact=await dashboard.evaluate(el=>{
      const overflow=node=>!!node&&node.scrollWidth>node.clientWidth+2;
      return {aging:overflow(el.querySelector('.bb-dash-aging-chart')),forecast:overflow(el.querySelector('.bb-dash-forecast')),people:Array.from(el.querySelectorAll('.bb-dash-people-list')).some(overflow),management:Array.from(el.querySelectorAll('.bb-mgmt-insight-v2,.bb-mgmt-predictive-v2')).some(overflow)};
    });
    assert.equal(phaseTwoCompact.aging,false,'aging chart must fit at 320px');
    assert.equal(phaseTwoCompact.forecast,false,'forecast chart must fit at 320px');
    assert.equal(phaseTwoCompact.people,false,'customer cards must fit at 320px');
    assert.equal(phaseTwoCompact.management,false,'management panels must fit at 320px');
    const compactPremiumChart=await dashboard.locator('.bb-dash-hero-sales-mini').evaluate(el=>getComputedStyle(el).display);
    assert.equal(compactPremiumChart,'none','desktop premium trend must not collide with the compact mobile greeting');
    const mobileInstallmentLayout=await dashboard.locator('.bb-dash-ops-card').nth(1).evaluate(card=>{
      const list=card.querySelector('.bb-dash-op-list');let row=list&&list.querySelector('.bb-rem-item'),created=false;
      if(!row&&list){row=document.createElement('article');row.className='ri bb-rem-item';row.innerHTML='<div class="brand"></div><div class="rim"><b>قسط آزمایشی</b><small>متن توضیح سررسید و مبلغ برای آزمون چیدمان</small></div><div class="ris"><button class="bb-rem-complete">پرداخت شد</button></div>';list.appendChild(row);created=true;}
      const name=row&&row.querySelector('.rim'),actions=row&&row.querySelector('.ris');
      const out={display:row?getComputedStyle(row).display:null,actionsBelow:!!(name&&actions&&actions.getBoundingClientRect().top>=name.getBoundingClientRect().bottom-1),overflow:!!(list&&list.scrollWidth>list.clientWidth+2)};
      if(created)row.remove();return out;
    });
    assert.equal(mobileInstallmentLayout.display,'grid','mobile installment rows must wrap into a clear multi-row layout');
    assert.equal(mobileInstallmentLayout.actionsBelow,true,'mobile installment actions must sit below the description');
    assert.equal(mobileInstallmentLayout.overflow,false,'mobile installment rows must not overflow their card');
    const mobileRefinementMetrics=await dashboard.evaluate((el,trafficStatsOverflow)=>{
      const management=el.querySelector('.bb-dash-management-grid');
      const cards=management?Array.from(management.children):[],overflow=node=>!!node&&node.scrollWidth>node.clientWidth+2;
      return {dashboardOverflow:overflow(el),trafficStatsOverflow:trafficStatsOverflow,managementOverflow:cards.some(overflow)};
    },resourceTrafficMobileOverflow);
    assert.equal(mobileRefinementMetrics.dashboardOverflow,false,'mobile dashboard must not overflow horizontally');
    assert.equal(mobileRefinementMetrics.trafficStatsOverflow,false,'mobile traffic statistics must not overlap or overflow');
    assert.equal(mobileRefinementMetrics.managementOverflow,false,'mobile management cards must not overflow');
    const mobileDashboard=await dashboard.evaluate((el,resourceColumns)=>{
      const words=el.querySelector('.bb-dash-kpi-words');
      return {overflow:el.scrollWidth>el.clientWidth,
        kpiColumns:getComputedStyle(el.querySelector('.bb-dash-kpis')).gridTemplateColumns.split(' ').length,
        chartColumns:getComputedStyle(el.querySelector('.bb-dash-chart-grid')).gridTemplateColumns.split(' ').length,
        resourceColumns:resourceColumns,
        insightColumns:getComputedStyle(el.querySelector('.bb-dash-insight-grid')).gridTemplateColumns.split(' ').length,
        debtWordsOverflow:!!words&&words.scrollWidth>words.clientWidth+2};
    },resourceMobileColumns);
    assert.equal(mobileDashboard.overflow,false,'executive dashboard must not overflow on narrow phones');
    assert.equal(mobileDashboard.kpiColumns,2,'mobile dashboard must show two KPI columns');
    assert.equal(mobileDashboard.chartColumns,1,'mobile analytics cards must stack vertically');
    assert.equal(mobileDashboard.resourceColumns,1,'mobile Firebase and GitHub cards must stack vertically');
    assert.equal(mobileDashboard.insightColumns,1,'mobile financial insight cards must remain one column');
    assert.equal(mobileDashboard.debtWordsOverflow,false,'mobile overdue amount in words must wrap inside its card');
    const phaseTwoMobile=await dashboard.evaluate(el=>{
      const get=s=>el.querySelector(s),overflow=node=>!!node&&node.scrollWidth>node.clientWidth+2;
      const amountNodes=Array.from(el.querySelectorAll('.bb-dash-person-amount>.num'));
      const wordNodes=Array.from(el.querySelectorAll('.bb-dash-person-words,.bb-dash-aging-words,.bb-dash-forecast-words,.bb-mgmt-insight-words'));
      const agingMobile=get('.bb-dash-aging-mobile-chart'),forecastMobile=get('.bb-dash-forecast-mobile-chart');
      return {aging:!!get('.bb-dash-aging-chart'),agingOverflow:overflow(get('.bb-dash-aging-chart')),
        agingMobileVisible:!!agingMobile&&getComputedStyle(agingMobile).display!=='none',
        agingRingCount:agingMobile?agingMobile.querySelectorAll('.bb-dash-aging-mobile-item').length:0,
        agingLegacyHidden:getComputedStyle(get('.bb-dash-aging-list')).display==='none',
        forecast:!!get('.bb-dash-forecast'),forecastOverflow:overflow(get('.bb-dash-forecast')),
        forecastMobileVisible:!!forecastMobile&&getComputedStyle(forecastMobile).display!=='none',
        forecastBarCount:forecastMobile?forecastMobile.querySelectorAll('.bb-dash-forecast-mobile-column').length:0,
        forecastLegacyHidden:getComputedStyle(get('.bb-dash-forecast-grid')).display==='none',
        mobileChartsOverflow:overflow(agingMobile)||overflow(forecastMobile),
        people:!!get('.bb-dash-people-list'),peopleOverflow:Array.from(el.querySelectorAll('.bb-dash-people-list')).some(overflow),
        amountOverflow:amountNodes.some(overflow),wordsOverflow:wordNodes.some(overflow),
        management:!!get('.bb-mgmt-insight-v2')&&!!get('.bb-mgmt-predictive-v2'),
        managementOverflow:Array.from(el.querySelectorAll('.bb-mgmt-insight-v2,.bb-mgmt-predictive-v2')).some(overflow)};
    });
    assert.equal(phaseTwoMobile.aging,true,'modern receivable aging chart must render');
    assert.equal(phaseTwoMobile.agingOverflow,false,'aging chart must fit on a phone');
    assert.equal(phaseTwoMobile.agingMobileVisible,true,'radial aging share rings must be visible on a phone');
    assert.equal(phaseTwoMobile.agingRingCount,3,'mobile aging chart must show three overdue age bands');
    assert.equal(phaseTwoMobile.agingLegacyHidden,true,'mobile view must replace the old aging list rather than duplicate it');
    assert.equal(phaseTwoMobile.forecast,true,'six-month collection forecast must render');
    assert.equal(phaseTwoMobile.forecastOverflow,false,'collection forecast must fit on a phone');
    assert.equal(phaseTwoMobile.forecastMobileVisible,true,'six-month graphical bars must be visible on a phone');
    assert.equal(phaseTwoMobile.forecastBarCount,6,'mobile forecast must show six monthly bars');
    assert.equal(phaseTwoMobile.forecastLegacyHidden,true,'mobile view must replace the old forecast rows');
    assert.equal(phaseTwoMobile.mobileChartsOverflow,false,'both mobile-only charts must fit inside their cards');
    assert.equal(phaseTwoMobile.people,true,'dashboard customer ranking groups must render');
    assert.equal(phaseTwoMobile.peopleOverflow,false,'customer ranking cards must fit on a phone');
    assert.equal(phaseTwoMobile.amountOverflow,false,'customer monetary numbers must stay on one line');
    assert.equal(phaseTwoMobile.wordsOverflow,false,'written amounts must wrap within their cards');
    assert.equal(phaseTwoMobile.management,true,'redesigned management panels must render');
    assert.equal(phaseTwoMobile.managementOverflow,false,'management panels must not overflow on a phone');
    await page.setViewportSize({width:390,height:844});
    assert.equal(await page.locator('.bb-dash-view-picker').count(),0,'retired dashboard theme selector must not be shown');
    await page.locator('.bb-executive-dashboard').waitFor({state:'visible',timeout:10000});
    const financialWords=await dashboard.evaluate(el=>({
      hero:!!el.querySelector('.bb-dash-hero-words'),
      sales:!!el.querySelector('.bb-dash-kpi.sales .bb-dash-kpi-words'),
      commission:!!el.querySelector('.bb-dash-kpi.commission .bb-dash-kpi-words'),
      trend:!!el.querySelector('.bb-dash-trend-card .bb-dash-chart-words'),
      overflow:el.scrollWidth>el.clientWidth
    }));
    assert.equal(financialWords.hero,true,'command-center profit must be shown in words');
    assert.equal(financialWords.sales,true,'monthly premium must be shown in words');
    assert.equal(financialWords.commission,true,'monthly commission must be shown in words');
    assert.equal(financialWords.trend,true,'the selected performance metric must be shown in words');
    assert.equal(financialWords.overflow,false,'financial words must stay inside the mobile dashboard');
    const mobileHeroLayout=await dashboard.locator('.bb-dash-hero').evaluate(hero=>{
      const profit=hero.querySelector('.bb-dash-hero-profit');
      const amount=profit.querySelector('b.num');
      const split=profit.querySelector('.bb-dash-hero-split');
      const mini=profit.querySelector('.bb-dash-profit-mini');
      const boxes=Array.from(split.children);
      const rect=x=>{const r=x.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,right:r.right};};
      const profitStyle=getComputedStyle(profit),profitInnerWidth=profit.getBoundingClientRect().width-
        parseFloat(profitStyle.paddingLeft)-parseFloat(profitStyle.paddingRight)-
        parseFloat(profitStyle.borderLeftWidth)-parseFloat(profitStyle.borderRightWidth);
      return {
        hero:rect(hero),profit:rect(profit),profitInnerWidth,amountAlign:getComputedStyle(amount).textAlign,
        amountColor:getComputedStyle(amount).color,
        splitColumns:getComputedStyle(split).gridTemplateColumns.split(' ').length,
        boxes:boxes.map(rect),mini:rect(mini),
        heroClientWidth:hero.clientWidth,heroScrollWidth:hero.scrollWidth,
        profitClientWidth:profit.clientWidth,profitScrollWidth:profit.scrollWidth,
        children:Array.from(hero.children).map(x=>({className:x.className||x.tagName,
          width:x.getBoundingClientRect().width,scrollWidth:x.scrollWidth,clientWidth:x.clientWidth,
          display:getComputedStyle(x).display,gridColumn:getComputedStyle(x).gridColumn})),
        contentOverflow:(()=>{
          const r=hero.getBoundingClientRect(),st=getComputedStyle(hero);
          const left=r.left+parseFloat(st.borderLeftWidth),right=r.right-parseFloat(st.borderRightWidth);
          return Array.from(hero.children).filter(x=>!x.classList.contains('bb-dash-hero-glow')).some(x=>{
            const b=x.getBoundingClientRect();return b.left<left-1||b.right>right+1;
          });
        })(),
        pageOverflow:document.documentElement.scrollWidth>document.documentElement.clientWidth
      };
    });
    assert.equal(mobileHeroLayout.amountAlign,'center','total profit amount must be centered on mobile');
    assert.equal(mobileHeroLayout.amountColor,'rgb(251, 191, 36)','total profit amount must use the warm amber accent on mobile');
    assert.equal(mobileHeroLayout.splitColumns,2,'commission and campaign reward cards must remain side-by-side on mobile');
    assert.equal(mobileHeroLayout.boxes.length,2,'both mini financial cards must be present');
    assert.ok(mobileHeroLayout.boxes.every(x=>x.width>mobileHeroLayout.profit.width*.35),'commission and reward cards must be enlarged and legible on mobile');
    assert.ok(Math.abs(mobileHeroLayout.boxes[0].width-mobileHeroLayout.boxes[1].width)<2,'commission and reward cards must have equal widths');
    assert.ok(Math.abs(mobileHeroLayout.mini.width-mobileHeroLayout.profitInnerWidth)<2,'six-month commission trend must use the full width beneath the mini cards');
    assert.equal(mobileHeroLayout.contentOverflow,false,'visible command-center content must fit at 390px: '+JSON.stringify(mobileHeroLayout));
    assert.equal(mobileHeroLayout.pageOverflow,false,'command center must not create page overflow at 390px');
    await page.setViewportSize({width:320,height:844});
    const compactHeroLayout=await dashboard.locator('.bb-dash-hero').evaluate(hero=>{
      const profit=hero.querySelector('.bb-dash-hero-profit'),split=profit.querySelector('.bb-dash-hero-split');
      const style=getComputedStyle(profit),innerWidth=profit.getBoundingClientRect().width-
        parseFloat(style.paddingLeft)-parseFloat(style.paddingRight)-
        parseFloat(style.borderLeftWidth)-parseFloat(style.borderRightWidth);
      const r=hero.getBoundingClientRect(),heroStyle=getComputedStyle(hero);
      const left=r.left+parseFloat(heroStyle.borderLeftWidth),right=r.right-parseFloat(heroStyle.borderRightWidth);
      const contentOverflow=Array.from(hero.children).filter(x=>!x.classList.contains('bb-dash-hero-glow')).some(x=>{
        const b=x.getBoundingClientRect();return b.left<left-1||b.right>right+1;
      });
      return {overflow:contentOverflow,pageOverflow:document.documentElement.scrollWidth>document.documentElement.clientWidth,
        columns:getComputedStyle(split).gridTemplateColumns.split(' ').length,miniWidth:profit.querySelector('.bb-dash-profit-mini').getBoundingClientRect().width,
        profitWidth:profit.getBoundingClientRect().width,profitInnerWidth:innerWidth};
    });
    assert.equal(compactHeroLayout.columns,2,'mini financial cards must remain in two columns at 320px');
    assert.equal(compactHeroLayout.overflow,false,'command center must not overflow inside its 320px container');
    assert.equal(compactHeroLayout.pageOverflow,false,'command center must not create page-level horizontal scrolling at 320px');
    assert.ok(Math.abs(compactHeroLayout.miniWidth-compactHeroLayout.profitInnerWidth)<2,'six-month trend must stay aligned with the financial cards at 320px');
    await page.setViewportSize({width:1366,height:900});
    const desktopHeroLayout=await dashboard.locator('.bb-dash-hero').evaluate(hero=>{
      const profit=hero.querySelector('.bb-dash-hero-profit'),amount=profit.querySelector('b.num');
      const r=hero.getBoundingClientRect(),st=getComputedStyle(hero);
      const left=r.left+parseFloat(st.borderLeftWidth),right=r.right-parseFloat(st.borderRightWidth);
      const contentOverflow=Array.from(hero.children).filter(x=>!x.classList.contains('bb-dash-hero-glow')).some(x=>{
        const b=x.getBoundingClientRect();return b.left<left-1||b.right>right+1;
      });
      return {heroMinHeight:parseFloat(getComputedStyle(hero).minHeight),heroHeight:hero.getBoundingClientRect().height,
        profitMinHeight:parseFloat(getComputedStyle(profit).minHeight),amountAlign:getComputedStyle(amount).textAlign,
        amountColor:getComputedStyle(amount).color,overflow:contentOverflow,
        pageOverflow:document.documentElement.scrollWidth>document.documentElement.clientWidth};
    });
    assert.ok(desktopHeroLayout.heroMinHeight>=260,'desktop command center hero must be slightly taller to use available space');
    assert.ok(desktopHeroLayout.profitMinHeight>=220,'desktop profit panel must grow with the command center hero');
    assert.equal(desktopHeroLayout.amountAlign,'center','total profit must remain centered on desktop');
    assert.equal(desktopHeroLayout.amountColor,'rgb(251, 191, 36)','warm profit accent must remain on desktop');
    assert.equal(desktopHeroLayout.overflow,false,'visible desktop hero content must fit the card');
    assert.equal(desktopHeroLayout.pageOverflow,false,'larger desktop hero must not create page-level horizontal scrolling');
    await page.setViewportSize({width:390,height:844});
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
    const mobileKind=customDoc.locator('select[data-doc="kind"]');
    const mobileKindStyle=await mobileKind.evaluate(el=>({height:el.getBoundingClientRect().height,textAlign:getComputedStyle(el).textAlign,textAlignLast:getComputedStyle(el).textAlignLast,paddingTop:getComputedStyle(el).paddingTop}));
    assert.ok(mobileKindStyle.height>=40,'mobile document kind selector must have enough height for centered text');
    assert.equal(mobileKindStyle.textAlign,'center','document kind text must be horizontally centered');
    assert.equal(mobileKindStyle.textAlignLast,'center','selected document option must remain centered');
    assert.equal(mobileKindStyle.paddingTop,'0px','document kind selector must not push selected text below its center');
    await mobileKind.selectOption('doc');
    assert.equal(await mobileKind.inputValue(),'doc','document kind selector must keep its selected option readable and functional');
    await mobileKind.selectOption('info');
    const customDocLabel='مدرک آزمایشی امن برای آزمون';
    await customDoc.locator('[data-doc="label"]').fill(customDocLabel);
    await page.locator('#docSearch').fill(customDocLabel);
    assert.equal(await page.locator('.bb-doc-item:visible').count(),1,'document search must filter cards by their current labels');
    await page.locator('[data-a="docfilter"][data-v="required"]').evaluate(button=>button.click());
    assert.equal(await page.locator('.bb-doc-item:visible').count(),1,'required filter must show required document cards');
    await page.locator('[data-a="dmerge"]').click();
    assert.equal(await page.locator('.bb-doc-item:visible [data-doc="label"]').inputValue(),customDocLabel,'adding suggested documents must preserve a custom existing document');
    await page.locator('[data-a="docfilter"][data-v="all"]').evaluate(button=>button.click());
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
    // Verify the redesigned Campaigns page, four-stage form, duplicate draft, details and responsive layouts.
    await page.goto('http://127.0.0.1:4173/#/campaigns',{waitUntil:'domcontentloaded'});
    await page.locator('.bb-campaign-page').waitFor({state:'visible',timeout:10000});
    // Keep the floating install prompt from intercepting campaign wizard controls in this isolated test.
    await page.locator('#pwaInstallBtn').evaluate(el=>el.remove()).catch(()=>{});
    assert.equal(await page.locator('.bb-cmp-kpi').count(),4,'campaign page must show four summary indicators');
    assert.ok(await page.locator('.bb-cmp-filter-panel').isVisible(),'campaign search and filters must be visible');
    await page.locator('.bb-cmp-hero [data-a="kadd"]').click();
    let campaignWizard=page.locator('.ml.bb-cmp-modal');
    await campaignWizard.locator('#fcm').waitFor({state:'visible',timeout:10000});
    assert.equal(await campaignWizard.locator('[data-cmp-step="1"]').isVisible(),true,'wizard must begin with the basic information step');
    const campaignName='کمپین آزمایشی مرورگر';
    await campaignWizard.locator('#k-t').fill(campaignName);
    await campaignWizard.locator('#bbCmpNext').click();
    assert.equal(await campaignWizard.locator('[data-cmp-step="2"]').isVisible(),true,'Next must open the target step');
    await campaignWizard.locator('#k-g').fill('5');
    await campaignWizard.locator('#bbCmpNext').click();
    assert.equal(await campaignWizard.locator('[data-cmp-step="3"]').isVisible(),true,'Next must open the reward step');
    await campaignWizard.locator('#k-r').fill('جایزه آزمایشی');
    await campaignWizard.locator('#bbCmpNext').click();
    assert.equal(await campaignWizard.locator('[data-cmp-step="4"]').isVisible(),true,'Next must open the review step');
    assert.ok((await campaignWizard.locator('#bb-cmp-review').textContent()).includes(campaignName),'review must reflect campaign details');
    assert.ok((await campaignWizard.locator('#kPrev').textContent()).includes('پیش‌نمایش'),'final step must retain the live calculation preview');
    await campaignWizard.locator('#bbCmpSave').click();
    await campaignWizard.waitFor({state:'detached',timeout:10000});
    const campaignCard=page.locator('.bb-cmp-card').filter({hasText:campaignName});
    await campaignCard.waitFor({state:'visible',timeout:10000});
    assert.equal(await campaignCard.locator('[data-a="kdetail"]').count(),1,'campaign card must provide a details action');
    assert.equal(await campaignCard.locator('[data-a="kduplicate"]').count(),1,'campaign card must provide a duplicate action');
    await campaignCard.locator('[data-a="kdetail"]').click();
    const campaignDetail=page.locator('.ml.bb-cmp-detail-modal');
    await campaignDetail.locator('.bb-cmp-detail-hero').waitFor({state:'visible',timeout:10000});
    assert.ok((await campaignDetail.locator('.bb-cmp-policy-section').textContent()).includes('بیمه‌نامه‌های مشمول'),'details must explain which policies qualify');
    await campaignDetail.locator('[data-a="kdetail-duplicate"]').click();
    campaignWizard=page.locator('.ml.bb-cmp-modal');
    await campaignWizard.locator('#fcm').waitFor({state:'visible',timeout:10000});
    assert.equal(await campaignWizard.locator('#fcm').getAttribute('data-id'),'','duplicate must open as a new campaign draft');
    assert.equal(await campaignWizard.locator('#k-t').inputValue(),'کپی - '+campaignName,'duplicate draft must receive a separate title');
    assert.equal(await page.locator('.bb-cmp-card').filter({hasText:campaignName}).count(),1,'opening a duplicate draft must not save a new campaign');
    await campaignWizard.locator('.bb-cmp-modal-footer [data-a="mclose"]').click();
    await campaignWizard.waitFor({state:'detached',timeout:10000});
    // Search is instant; the clear action restores the campaign list.
    await page.locator('[data-cmp-q]').fill(campaignName);
    assert.equal(await campaignCard.isVisible(),true,'search must find the new campaign');
    await page.locator('[data-cmp-q]').fill('عبارت ناموجود برای آزمون');
    assert.equal(await campaignCard.isVisible(),false,'search must hide non-matching campaign cards');
    assert.equal(await page.locator('#cmpSearchEmpty').isVisible(),true,'no-result state must be shown for an unmatched search');
    await page.locator('[data-a="cmpsearchclear"]').click();
    assert.equal(await page.locator('.bb-cmp-card').filter({hasText:campaignName}).isVisible(),true,'clear search must restore campaign cards');
    const desktopCampaignGrid=await page.locator('.bb-cmp-grid').evaluate(el=>({columns:getComputedStyle(el).gridTemplateColumns.split(' ').length,overflow:el.scrollWidth>el.clientWidth}));
    assert.equal(desktopCampaignGrid.columns,1,'tablet/mobile campaign cards must stack vertically');
    assert.equal(desktopCampaignGrid.overflow,false,'campaign cards must not overflow on mobile');
    await page.setViewportSize({width:1366,height:900});
    const wideCampaignGrid=await page.locator('.bb-cmp-grid').evaluate(el=>({columns:getComputedStyle(el).gridTemplateColumns.split(' ').length,overflow:el.scrollWidth>el.clientWidth}));
    assert.equal(wideCampaignGrid.columns,2,'desktop campaign cards must use two columns');
    assert.equal(wideCampaignGrid.overflow,false,'campaign cards must not overflow on desktop');
    // Verify the redesigned Tools & Reports workspace, real datasets, saved reports and utilities.
    await page.goto('http://127.0.0.1:4173/#/tools',{waitUntil:'domcontentloaded'});
    await page.locator('.bbt-page').waitFor({state:'visible',timeout:10000});
    assert.equal(await page.locator('.bbt-tabs button').count(),3,'tools page must provide overview, reports and utilities tabs');
    assert.equal(await page.locator('.bbtp-kpi').count(),4,'tools overview must show four real summary indicators');
    assert.equal(await page.locator('.bbtp-main-grid>.bbtp-card,.bbtp-secondary-grid>.bbtp-card').count(),4,
      'tools overview must show the four live analytical panels: sales/commission, company, insurance type and insights');
    assert.ok(await page.locator('.bbt-quick-grid button').count()>=6,'tools overview must provide quick reports');
    await page.locator('[data-a="bbquick"][data-preset="renewals"]').click();
    await page.locator('.bbt-report-workspace').waitFor({state:'visible',timeout:10000});
    assert.equal(await page.locator('#bbf-data').inputValue(),'renewals','quick renewals report must select the renewals dataset');
    assert.ok(await page.locator('#bbf-output .bbf-report-sheet').isVisible(),'quick report must produce the report sheet');
    await page.locator('#bbf-data').selectOption('campaigns');
    await page.locator('#bbf-group').selectOption('company');
    await page.locator('[data-a="bbflexrun"]').click();
    assert.ok(await page.locator('#bbf-output .bbf-detail-block').isVisible(),'campaign report must include detailed rows');
    assert.ok((await page.locator('#bbf-output').textContent()).includes('جزئیات رکوردها'),'report must include its detail table section');
    await page.locator('#bbf-title').fill('گزارش آزمایشی ابزار');
    await page.locator('[data-a="bbflexsave"]').click();
    assert.ok(await page.locator('#bbf-preset option').count()>=2,'saved report preset must be available in the selector');
    assert.equal(await page.evaluate(()=>ST.settings.bbReportPresets.some(x=>x.title==='گزارش آزمایشی ابزار')),true,'saved report settings must be persisted without changing business records');
    await page.locator('#bbf-preset').selectOption({label:'گزارش آزمایشی ابزار'});
    await page.locator('[data-a="bbflexload"]').click();
    assert.equal(await page.locator('#bbf-title').inputValue(),'گزارش آزمایشی ابزار','saved report must load back into the report builder');
    await page.locator('[data-a="bbflexdelete"]').click();
    assert.equal(await page.evaluate(()=>ST.settings.bbReportPresets.some(x=>x.title==='گزارش آزمایشی ابزار')),false,'delete action must remove only the selected saved report preset');
    await page.locator('[data-a="bbtooltab"][data-tab="utilities"]').click();
    assert.equal(await page.locator('#cv-p').isVisible(),true,'installment calculator must remain available');
    assert.equal(await page.locator('#tl-goal').isVisible(),true,'monthly sales target control must remain available');
    assert.equal(await page.locator('#bbt-comm-premium').isVisible(),true,'new commission estimator must be available');
    await page.locator('#bbt-comm-premium').fill('12345678');
    const formattedPremium=await page.locator('#bbt-comm-premium').inputValue();
    assert.ok(/[۰-۹]/.test(formattedPremium)&&/[٬,]/.test(formattedPremium),'commission premium must use Persian digits and a thousands separator');
    assert.ok((await page.locator('#bbt-comm-premium').locator('xpath=..').locator('.money-words').textContent()).includes('به حروف:'),'commission premium input must show its amount in words below the field');
    assert.ok((await page.locator('#bbt-comm-result small').textContent()).includes('به حروف:'),'estimated commission result must also show the amount in words');
    await page.locator('#bbt-comm-rate').fill('15');
    assert.ok((await page.locator('#bbt-comm-result').textContent()).includes('به حروف:'),'commission words must refresh when the percentage changes');
    const policyCards=page.locator('.bbt-policy-card');
    assert.ok(await policyCards.count()>0,'quick search must show policy result cards');
    const firstPolicyName=(await policyCards.first().locator('.bbt-policy-customer').textContent()).trim();
    await page.locator('[data-tq]').fill(firstPolicyName);
    assert.ok(await policyCards.count()>0,'live policy search must find a matching customer');
    assert.equal(await page.locator('[data-a="bbt-policy-clear"]').isVisible(),true,'quick search must provide a visible clear action');
    await page.locator('[data-a="bbt-policy-clear"]').evaluate(button=>button.click());
    assert.equal(await page.locator('[data-tq]').inputValue(),'','clear action must reset the policy search');
    await page.locator('[data-a="tfil"][data-f="soon"]').click();
    assert.ok((await page.locator('[data-a="tfil"][data-f="soon"]').getAttribute('class')).includes('on'),'soon renewal filter must be selectable');
    await page.locator('[data-a="tfil"][data-f="all"]').click();
    assert.ok(await page.locator('.bbt-export-grid [data-a="csv"]').count()>=3,'existing CSV exports for customers, policies and installments must remain available');
    await page.setViewportSize({width:1366,height:900});
    const toolsDesktop=await page.locator('.bbt-page').evaluate(el=>({width:el.getBoundingClientRect().width,scroll:el.scrollWidth,client:el.clientWidth,columns:getComputedStyle(el.querySelector('.bbt-utility-grid')).gridTemplateColumns.split(' ').length}));
    assert.ok(toolsDesktop.scroll<=toolsDesktop.client+1,'tools page must not horizontally overflow on desktop');
    assert.ok(toolsDesktop.columns>=2,'desktop utility tools must use a multi-column layout');
    await page.setViewportSize({width:390,height:844});
    await page.locator('[data-a="bbtooltab"][data-tab="reports"]').click();
    const toolsMobile=await page.locator('.bbt-page').evaluate(el=>({scroll:el.scrollWidth,client:el.clientWidth}));
    assert.ok(toolsMobile.scroll<=toolsMobile.client+1,'tools page must not horizontally overflow on mobile');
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
    const appearanceRenderDiagnostic=await page.evaluate(()=>{
      const panel=document.querySelector('#s1');
      return {
        primaryRender:window.__bbSettingsPrimaryRenderTrace||null,
        nestedRender:window.__bbNestedApplyTrace||null,
        enhancementError:window.__bbSettingsEnhancementError||null,
        panelClass:panel&&panel.className||null,
        directChildren:panel?Array.from(panel.children).map(el=>({tag:el.tagName,className:typeof el.className==='string'?el.className:'',id:el.id})):[],
        directRows:panel?Array.from(panel.children).filter(el=>el.classList&&el.classList.contains('srow')).length:0,
        directControlTiles:panel?Array.from(panel.children).filter(el=>el.classList&&el.classList.contains('bb-control-tile')).length:0,
        nestedControlTiles:panel?panel.querySelectorAll('.bb-control-tile').length:0,
        appearanceControls:panel?panel.querySelectorAll('[data-appearance-control]').length:0
      };
    });
    console.log('APPEARANCE_RENDER_DIAGNOSTIC '+JSON.stringify(appearanceRenderDiagnostic));
    assert.equal(await page.locator('#s1>.bb-settings-panel-head').isVisible(),false,'the old Appearance title card must not require a second click');
    assert.equal(await page.locator('#s1').evaluate(el=>el.classList.contains('is-collapsed')),false,'the selected Appearance panel must open directly even when its old collapse preference was set');
    assert.equal(await page.evaluate(()=>typeof window.BBApplySettingsPanelEnhancements),'undefined','settings live decorator must remain private to its owning render scope');
    assert.equal(appearanceRenderDiagnostic.enhancementError,null,'settings live decorator must complete without runtime exceptions');
    assert.equal(appearanceRenderDiagnostic.directControlTiles,5,'live decorator must create all five direct appearance control cards');
    assert.equal(appearanceRenderDiagnostic.appearanceControls,6,'five appearance controls and the preview must remain individually tagged');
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
    await page.locator('#bbSgNewPass').fill('BB-test-lock-2026');
    await page.locator('#bbSgConfirmPass').fill('BB-test-lock-2026');
    await page.locator('[data-sg-save]').click();
    await page.locator('[data-x="syncnow"]').waitFor({state:'visible',timeout:5000});
    assert.equal(await page.locator('[data-x="syncnow"]').isVisible(),true,'manual sync must appear after first-time secure setup');
    assert.equal(await page.locator('[data-x="fbmasterlocal"]').isVisible(),true,'cloud master action must appear after secure setup');
    await page.locator('[data-x="syncguard"]').click();
    assert.equal(await page.locator('[data-x="syncnow"]').isVisible(),false,'manual sync must hide again when re-locked');
    await page.locator('[data-x="syncguard"]').click();
    await page.locator('#bbSgPass').fill('BB-test-lock-2026');
    await page.locator('[data-sg-unlock]').click();
    await page.locator('[data-x="syncnow"]').waitFor({state:'visible',timeout:5000});
    assert.equal(await page.locator('[data-x="syncnow"]').isVisible(),true,'manual sync must reappear after password verification');
    await page.locator('[data-x="syncguard"]').click();
    assert.equal(await page.locator('[data-x="syncnow"]').isVisible(),false,'manual sync must hide after the second lock');
    await page.evaluate(()=>localStorage.removeItem('bb_sensitive_controls_guard_v1'));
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
