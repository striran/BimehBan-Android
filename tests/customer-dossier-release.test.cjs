'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../docs/index.html'),'utf8');
const sw=fs.readFileSync(path.join(__dirname,'../docs/service-worker.js'),'utf8');

function customerEnhancer(){
  const start=html.indexOf('function bbEnhanceCustomerDrawer()');
  const end=html.indexOf('drawDrawer=function(){originalDrawDrawer();bbEnhanceCustomerDrawer();}',start);
  assert.ok(start>=0&&end>start,'customer dossier enhancer must exist');
  return html.slice(start,end);
}

test('customer dossier removes the three legacy header metrics and keeps each amount in its relevant tab',()=>{
  const renderer=customerEnhancer();
  assert.ok(renderer.includes('if(dstat)dstat.remove()'),'the old three-metric header must be removed');
  assert.ok(renderer.includes('if(balanceNote)balanceNote.remove()'),'the duplicate balance note must not consume header space');
  assert.ok(!renderer.includes('summary.appendChild(dstat)'),'the old metric strip must not be reconstructed');
  assert.ok(!renderer.includes('db.appendChild(summary)'),'no old summary may be inserted above the dossier tabs');
  assert.ok(renderer.includes('policyPane.appendChild(policyOverview)'),'policy count must be inside Policies');
  assert.ok(renderer.includes('financePane.appendChild(financeCards)'),'financial figures must be inside Finance');
  for(const metric of ['money(totalPremium)','money(totalCommission)','money(Math.max(0,totalInstallments-paidInstallments))','money(paidInstallments)']){
    assert.ok(renderer.includes(metric),'Finance must retain '+metric);
  }
  assert.equal((renderer.match(/data-bb-pane',\s*'(?:profile|policies|communications|documents|finance|activity)'/g)||[]).length,6,'all six independent dossier panes must remain');
});

test('customer dossier mobile layout uses an isolated full-screen low-motion template',()=>{
  assert.ok(html.includes("style.id='bb-customer-dossier-mobile-r13'"),'dedicated r13 mobile stylesheet must be injected');
  assert.ok(!html.includes('bbConsolidateCustomerDossierStyles();'),'runtime CSSOM extraction and rewrite must not execute');
  for(const token of [
    'inset:0!important','width:100vw!important','height:100vh!important',
    'grid-template-columns:repeat(3,minmax(0,1fr))!important',
    'grid-template-rows:repeat(2,minmax(52px,auto))!important',
    'overflow-y:auto!important','overscroll-behavior-y:contain!important',
    '.bb-customer-pane.is-active:not([hidden]){display:block!important',
    'transition:none!important','animation:none!important','@media(max-width:767px)'
  ])assert.ok(html.includes(token),'isolated mobile dossier layout must include '+token);
});

test('mobile dossier uses static styles and does not perform runtime CSSOM rewriting',()=>{
  assert.ok(html.includes('bb-customer-dossier-mobile-r13'),'the dedicated mobile style layer must exist');
  assert.ok(!html.includes('bbConsolidateCustomerDossierStyles();'),'the CSSOM extractor must not be invoked during app startup');
  assert.ok(html.includes("style.textContent="),'mobile stylesheet must be inserted as fixed source text');
  assert.ok(html.includes("window.addEventListener('pointerup'"),'touch input must be handled before document click delegation');
  assert.ok(html.includes("window.addEventListener('touchend'"),'older Android touchend input must be supported');
  assert.ok(html.includes('.bb-customer-pane[data-bb-pane=\\\"policies\\\"] .dpols'),'mobile policies pane must explicitly target its legacy policy grid');
  assert.ok(html.includes('grid-template-columns:minmax(0,1fr)!important'),'mobile policy grid must use one full-width column');
  assert.ok(html.includes('bb-customer-drawer *:before'),'mobile drawer must disable inherited animations and transitions on nested UI elements');
});

test('customer activity history builds reminders from this customer only, without expanding global reminders',()=>{
  const renderer=customerEnhancer();
  const start=renderer.indexOf('var historyItems=[];');
  const end=renderer.indexOf("var nav=document.createElement('nav')",start);
  assert.ok(start>=0&&end>start,'customer activity history builder must exist');
  const history=renderer.slice(start,end);
  assert.ok(history.includes('customerPolicies.forEach(function(policy)'), 'policy renewal and installment history must be derived from this customer\'s policies');
  assert.ok(history.includes("(D().rem||[]).forEach(function(reminder)"),'manual reminders must remain supported');
  assert.ok(history.includes('if(reminder.customerId===customer.id)'), 'manual reminders must be scoped to the selected customer');
  assert.ok(!history.includes("rems().filter(function(item){return item.c&&item.c.id===customer.id;})"),'opening one dossier must not call the old global reminder expansion for this customer');
});

test('Documents badge counts both customer archive files and legacy photo attachments',()=>{
  const renderer=customerEnhancer();
  assert.ok(renderer.includes("var fileCount=(D().files||[]).filter(function(file){return file.customerId===customer.id;}).length+xfiles(customer.id,'').length"),
    'Documents badge must include CRM files and photo attachments from the legacy attachment store');
  assert.ok(renderer.includes('documentsPane.appendChild(attachments)'),'existing photo attachments must remain inside Documents');
  assert.ok(renderer.includes('documentsPane.appendChild(crm[1])'),'customer archive files must remain inside Documents');
});

test('mobile navigation accessibility state matches the expanded full-width section bar',()=>{
  const renderer=customerEnhancer();
  assert.ok(renderer.includes("collapseControl.setAttribute('aria-expanded','true')"),
    'mobile full-width section bar must be announced as expanded to assistive technology');
  assert.ok(renderer.includes("collapseControl.title='فهرست بخش‌های پرونده'"),
    'mobile navigation must retain a descriptive section-list label');
  assert.ok(!renderer.includes("dossierLayout.classList.add('nav-collapsed')"),
    'mobile navigation must not force the desktop icon-only collapsed rail');
  assert.ok(html.includes("navCollapse.setAttribute('aria-expanded',collapsed?'false':'true')"),
    'desktop collapse control must keep aria-expanded synchronized when toggled');
});

test('dossier refresh is incremental and does not rebuild the hidden customer list while open',()=>{
  const start=html.indexOf('function bbRefreshCustomerUiNow()');
  const end=html.indexOf('window.bbSyncRefreshCustomerUi=function()',start);
  assert.ok(start>=0&&end>start,'customer refresh bridge must exist');
  const refresh=html.slice(start,end);
  assert.ok(refresh.includes('if(!ui.drawer)bbRefreshCustomerListNow()'),
    'the covered customer list must not be rebuilt while its dossier is open');
  assert.ok(refresh.includes('if(signature!==bbCustomerDrawerSyncSignature)'),
    'the dossier DOM must only be rebuilt when visible customer data changes');
  assert.ok(refresh.includes('var activeName=activePane&&activePane.getAttribute'),
    'the selected dossier tab must survive a customer data refresh');
  assert.ok(refresh.includes('nextMain.scrollTop=scrollTop'),
    'the selected tab scroll position must survive a customer data refresh');
  assert.ok(refresh.includes("button.setAttribute('aria-selected',active?'true':'false')"),
    'the selected tab accessibility state must survive a customer data refresh');
  assert.ok(refresh.includes('pane.hidden=!active')&&refresh.includes("pane.setAttribute('aria-hidden',active?'false':'true')"),
    'the selected pane visibility and accessibility state must survive a customer data refresh');
});

test('mobile dossier tabs share one pane activation helper for click, pointerup and touchend',()=>{
  const helperStart=html.indexOf('function bbActivateCustomerPane(tab,resetScroll)');
  const helperEnd=html.indexOf('function bbFindDossierTabFromInput(e)',helperStart);
  assert.ok(helperStart>=0&&helperEnd>helperStart,'a single customer pane activation helper must exist');
  const helper=html.slice(helperStart,helperEnd);
  for(const token of [
    "main=db.querySelector('.bb-customer-dossier-main')",
    "button.setAttribute('aria-selected',active?'true':'false')",
    "pane.hidden=!active",
    "pane.style.setProperty('display',active?'block':'none','important')",
    "pane.setAttribute('aria-hidden',active?'false':'true')"
  ])assert.ok(helper.includes(token),'shared pane activation must include '+token);
  assert.ok(html.includes("window.addEventListener('pointerup'"),'touch pointer release must activate tabs');
  assert.ok(html.includes("window.addEventListener('touchend'"),'touchend fallback must activate tabs');
  const start=html.indexOf("document.addEventListener('click',function(e){\n    var tab=");
  const end=html.indexOf("var step= e.target",start);
  assert.ok(start>=0&&end>start,'document capture handler must continue supporting normal click');
  const handler=html.slice(start,end);
  assert.ok(handler.includes('bbActivateCustomerPane(tab,true)'),'click handler must delegate to the shared pane helper');
  assert.ok(!html.includes("nav.addEventListener('click',function(event)"),'do not register a descendant handler pre-empted by document capture');
  assert.ok(html.includes("window.addEventListener('pointerup',function(e){"),'touch listener must be registered at window capture phase');
});

test('mobile dossier redraw signature ignores non-visual sync metadata for customers and policies',()=>{
  const start=html.indexOf('function bbCustomerDrawerSignature()');
  const end=html.indexOf('function bbRefreshCustomerListNow()',start);
  assert.ok(start>=0&&end>start,'customer dossier signature must exist');
  const signature=html.slice(start,end);
  assert.ok(signature.includes('id:selected.id,scalars:scalarFields'),'visible customer fields must drive dossier refresh');
  assert.ok(signature.includes('bbIsCustomerSyncMetadataKey(key)'),'customer and policy fingerprints must filter non-visual sync metadata');
  assert.equal((signature.match(/bbIsCustomerSyncMetadataKey\(key\)/g)||[]).length,2,
    'both the customer and policy scalar fingerprints must use the same metadata filter');
  const filterStart=html.indexOf('function bbIsCustomerSyncMetadataKey(key)');
  const filterEnd=html.indexOf('function bbCustomerDrawerSignature()',filterStart);
  const filter=html.slice(filterStart,filterEnd);
  for(const key of ['sync','revision','updatedat','modifiedat','lastsync','deviceid','etag','hash']){
    assert.ok(filter.toLowerCase().includes(key),'sync metadata filter must ignore '+key);
  }
  assert.ok(html.includes('if(window.__BB_TEST_MODE__===true)')&&html.includes('window.__BB_TEST_BUMP_CUSTOMER_SYNC_METADATA__'),
    'the sync metadata regression hook must be gated behind explicit test mode');
});

test('mobile drawer remains hidden until legacy close transition removes its old markup',()=>{
  const start=html.indexOf('closeDrawer=function(){',html.indexOf('var bbOpenDrawerOriginal=openDrawer'));
  const end=html.indexOf('var bbCustomerUiRefreshQueued=false;',start);
  assert.ok(start>=0&&end>start,'customer drawer close wrapper must exist');
  const close=html.slice(start,end);
  assert.ok(close.includes('},430);'),'old drawer markup must remain hidden beyond the legacy 400ms cleanup');
  assert.ok(!close.includes('requestAnimationFrame'),'a single animation frame must not reveal the old menu during close');
});

test('customer dossier cache is refreshed without changing sync engine assets',()=>{
  assert.ok(sw.includes("bimehban-pro-enterprise-v140-global-render-stability-r15"),
    'PWA must install a fresh app-shell cache for the cleaned dossier release');
  assert.ok(sw.includes("'./sync-v3-core.js'")&&sw.includes("'./sync-v3-engine.js'")&&sw.includes("'./sync-v3-app.js?v=sync-v3-r61-ui2-customer-workspace-r4'"),
    'the existing sync engine app-shell assets must remain unchanged');
});


test('customer search is locked to its own row and the filter fields remain on separate rows',()=>{
  const start=html.indexOf('<style id="bb-customer-glass-v105-css">');
  const end=html.indexOf('</style>',start);
  assert.ok(start>=0&&end>start,'the customer list global stylesheet must exist');
  const css=html.slice(start,end);
  for(const token of [
    'Customer search layout fix: the live DOM keeps the first field as .sbox',
    '.bb-customer-control-card>.bb-customer-toolbar>.sbox:first-child',
    'grid-column:1/-1!important;grid-row:1!important',
    '.bb-customer-select-filter:nth-child(2)',
    '.bb-customer-select-filter:nth-child(3)',
    '.bb-customer-select-filter:nth-child(4)',
    '.bb-customer-view-actions',
    '@media(max-width:767px)'
  ])assert.ok(css.includes(token),'the customer search/filter layout must include '+token);
});

test('customer dossier navigation and policy details use bordered premium cards',()=>{
  const marker=html.indexOf('Customer workspace visual repair v1');
  const end=html.indexOf('document.head.appendChild(bbCustomerWorkspaceUnified)',marker);
  assert.ok(marker>=0&&end>marker,'the customer visual repair stylesheet must be present');
  const css=html.slice(marker,end);
  for(const token of [
    '.bb-customer-dossier-side','border:1px solid color-mix',
    '.bb-customer-drawer-tabs button','border-radius:15px',
    '.bb-policy-card-header','.bb-policy-detail',
    'min-height:67px','border-radius:13px',
    '.bb-policy-payment','.bb-policy-installment-summary>span'
  ])assert.ok(css.includes(token),'premium dossier styling must include '+token);
  assert.ok(css.includes('.bb-customer-drawer-tabs button.active'),'active dossier navigation must stay visually distinct');
});


test('visual repair r5 keeps the customer search in a dedicated row and restores card boundaries',()=>{
  const marker=html.indexOf('Customer visual repair r5: search grid, card navigation and policy surfaces.');
  const end=html.indexOf('var master=document.createElement(\'style\')',marker);
  assert.ok(marker>=0&&end>marker,'the final-order visual repair stylesheet must be appended after legacy dossier styles');
  const css=html.slice(marker,end);
  for(const token of [
    '.bb-customer-control-card .bb-customer-toolbar > .bb-customer-search',
    'grid-column:1/-1!important;grid-row:1!important',
    '.bb-customer-select-filter',
    '.bb-customer-dossier-layout > .bb-customer-dossier-side',
    '.bb-customer-drawer-tabs button > svg',
    '.bb-policy-card:before',
    '.bb-policy-detail',
    'border:1px solid rgba(var(--g1),.33)!important',
    '.bb-policy-money.commission'
  ])assert.ok(css.includes(token),'r5 visual repair must include '+token);
});


test('customer dossier r7 mobile layout fills the phone width and moves section navigation above content',()=>{
  const marker=html.indexOf('Customer dossier mobile full-width layout r7: tabs become a two-row section bar; content owns the full viewport width.');
  const end=html.indexOf("var master=document.createElement('style')",marker);
  assert.ok(marker>=0&&end>marker,'r7 mobile-first dossier layout must be injected after every legacy drawer rule');
  const css=html.slice(marker,end);
  for(const token of [
    '#dwr.open .bb-customer-drawer','inset:0!important','width:100%!important',
    'flex-direction:column!important','grid-template-columns:repeat(3,minmax(0,1fr))!important',
    '.bb-customer-dossier-main','grid-template-columns:repeat(2,minmax(0,1fr))!important'
  ])assert.ok(css.includes(token),'r7 phone dossier must include '+token);
  assert.ok(html.includes("collapseControl.setAttribute('aria-expanded','true')"),'mobile section navigation must start expanded as a full-width tab bar, not an icon-only side rail');
  assert.ok(!html.includes("dossierLayout.classList.add('nav-collapsed');var collapseControl=navTitle.querySelector"),'mobile dossier must not force the desktop icon-only side rail');
});
