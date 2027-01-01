'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../docs/index.html'),'utf8');
const sw=fs.readFileSync(path.join(__dirname,'../docs/service-worker.js'),'utf8');

function customerModule(){
  const marker=html.indexOf('var oldFiltered=filtered;');
  const start=html.lastIndexOf('(function',marker);
  const end=html.indexOf('\n})();\n\n})();',marker);
  assert.ok(marker>=0&&start>=0&&end>start,'the new customer workspace module must be present');
  return html.slice(start,end+6);
}

test('customer workspace keeps a dedicated premium management surface and all primary filters',()=>{
  for(const token of ['bb-customer-workspace','bb-customer-hero','bb-customer-kpis','bb-customer-control-card','bb-customer-results-head','PF.customers=pCustomers'])
    assert.ok(html.includes(token),'missing customer workspace component '+token);
  for(const token of ['data-in="q"','data-ch="type"','data-ch="status"','data-ch="sort"','data-a="layout"','data-a="btoggle"','data-a="newcust"','id="blegend"','id="vrow"','id="cline"','id="cres"'])
    assert.ok(html.includes(token),'customer page control must remain '+token);
  assert.ok(html.includes('function bbCustomerAvatar(customer)'),'customer avatars must be derived from the displayed customer name');
  assert.ok(html.includes('function bbCustomerMetrics(customer)'),'customer metrics must be calculated from the selected customer and policies');
});

test('customer card and row entry does not create transform stacking contexts',()=>{
  const module=customerModule();
  const cardStart=module.indexOf('cCard=function(customer,index)');
  const rowStart=module.indexOf('cRow=function(customer,index)',cardStart);
  const pageStart=module.indexOf('pCustomers=function()',rowStart);
  assert.ok(cardStart>=0&&rowStart>cardStart&&pageStart>rowStart,'customer card and row renderers must exist');
  assert.ok(!module.slice(cardStart,rowStart).includes('data-st'),'customer cards must not use the global transform entrance animation');
  assert.ok(!module.slice(rowStart,pageStart).includes('data-st'),'customer rows must not use the global transform entrance animation');
  assert.ok(module.includes('#app.anim .bb-customer-card[data-st],#app.anim .bb-customer-row[data-st]{animation:none!important}'),
    'the scoped defensive override must remain for any legacy card fragments');
});

test('customer cards and rows retain contact, document, policy, edit, delete and full-record actions',()=>{
  const module=customerModule();
  for(const token of ['bb-customer-card','bb-customer-row','data-a="smscust"','data-a="docsc"','data-a="addpol"','data-a="editcust"','data-a="delcust"','data-a="open"'])
    assert.ok(module.includes(token),'missing customer action or view '+token);
  for(const token of ['bb-customer-card-stats','bb-customer-stat-premium','bb-customer-stat-commission','مبلغ کل بیمه','کارمزد نمایندگی','bbCustomerInsurerLine','policy.insurer','customer.city','bb-customer-row-finance'])
    assert.ok(module.includes(token),'customer overview is missing '+token);
  assert.ok(module.includes('bb-customer-menu-popover'),'customer card actions must remain in a compact menu');
});

test('customer creation and editing preserve the three-step form and the original field contract',()=>{
  for(const token of ['id="fc" class="bb-customer-form"','data-cust-step-panel="1"','data-cust-step-panel="2"','data-cust-step-panel="3"',
    'bb-customer-form-stepper','data-a="bbcust-next"','data-a="bbcust-prev"','data-bb-customer-save',
    'id="c-name"','id="c-phone"','id="c-brand"','id="c-city"','id="c-address"','id="c-plate"','id="c-follow"',
    'id="c-nat"','id="c-note"','id="cfRows"','name="addp"'])
    assert.ok(html.includes(token),'missing preserved customer form field or wizard control '+token);
  assert.ok(html.includes("guardForm('fc',function(){return ui.cfld;})"),'customer form must retain unsaved-change protection');
  assert.ok(html.includes('function bbCustomerValidateStep(form,step)'),'customer wizard must validate the current step before moving forward');
});

test('customer dossier is rendered directly and no longer converts a legacy drawer DOM',()=>{
  const module=customerModule();
  assert.ok(module.includes('drawDrawer=function()'),'the new dossier must have its own renderer');
  assert.ok(!module.includes('originalDrawDrawer'),'new dossier must not build the legacy drawer first');
  assert.ok(!module.includes('bbEnhanceCustomerDrawer'),'post-render DOM migration must be retired');
  for(const pane of ['profile','policies','communications','documents','finance','activity']){
    assert.ok(module.includes('data-bb-pane="'+pane+'"'),'missing direct dossier pane '+pane);
    assert.ok(module.includes("bbCustomerPaneButton('"+pane+"'"),'missing dossier navigation entry '+pane);
  }
  for(const token of ['bb-customer-dossier-header','bb-customer-dossier-layout','bb-customer-dossier-side',
    'bb-customer-dossier-main','bb-customer-drawer-tabs','bb-customer-pane-heading','bb-customer-dossier-close',
    'bb-customer-dossier-minimize'])
    assert.ok(module.includes(token),'missing direct dossier region '+token);
  assert.ok(module.includes('crmPanel(customer)'),'customer communications history must remain available');
  assert.ok(module.includes('customerArchive(customer)'),'customer archive files must remain available');
  assert.ok(module.includes('xdrawerAtt()'),'legacy photo/document attachments must be preserved in the documents pane');
  assert.ok(module.includes('photoSlot.appendChild(attachments)'),'photo attachments must be mounted inside Documents');
});

test('customer policy cards retain cover validity, policy details, finance and all six existing actions',()=>{
  const module=customerModule();
  for(const token of ['function bbPolicyCard(policy,customer)','bb-policy-card-header','bb-policy-validity','bb-policy-progress',
    'bb-policy-info-grid','bb-policy-number','bb-policy-financial-grid','bb-policy-money','bb-policy-payment',
    'bb-policy-installment-summary','bb-policy-reminder','bb-policy-actions','currencyUnit()'])
    assert.ok(module.includes(token),'missing policy card section '+token);
  for(const action of ['preinvoice','docsm','smspol','renew','editpol','delpol'])
    assert.ok(module.includes('data-a="'+action+'"'),'existing policy action must remain '+action);
  assert.ok(module.includes('instListHtml(policy)')&&module.includes('shownFields(policy)'),'installments and custom policy fields must remain visible');
});

test('finance pane includes totals and customer-scoped outstanding installment actions',()=>{
  const module=customerModule();
  for(const label of ['مجموع حق بیمه','مجموع کارمزد نمایندگی','مانده اقساط','اقساط وصول‌شده'])
    assert.ok(module.includes(label),'finance pane must include '+label);
  assert.ok(module.includes('bb-customer-finance-kpis')&&module.includes('bb-customer-finance-row'),'finance pane must use dedicated summary and installment rows');
  assert.ok(module.includes('data-a="instpay"')&&module.includes('data-a="smsinst"'),'installment payment and SMS actions must remain supported');
});

test('customer history and sync signatures remain scoped and ignore non-visual metadata',()=>{
  const module=customerModule();
  const historyStart=module.indexOf('function bbCustomerHistory(customer,policies)');
  const historyEnd=module.indexOf('var bbCustomerActivePane=',historyStart);
  assert.ok(historyStart>=0&&historyEnd>historyStart,'customer-specific history builder must exist');
  const history=module.slice(historyStart,historyEnd);
  assert.ok(history.includes('policies.forEach(function(policy)'),'policy dates and installments must appear in this customer history');
  assert.ok(history.includes('(D().rem||[]).forEach(function(reminder)'),'manual reminders must remain supported');
  assert.ok(history.includes('if(reminder.customerId===customer.id)'),'manual reminders must be scoped to the selected customer');
  const signatureStart=module.indexOf('function bbCustomerDrawerSignature()');
  const signatureEnd=module.indexOf('function bbActivateCustomerPane',signatureStart);
  const signature=module.slice(signatureStart,signatureEnd);
  assert.ok(signature.includes('id:selected.id,scalars:scalarValues(selected)'),'visible customer fields must drive dossier refresh');
  assert.ok(signature.includes('/(?:sync|revision|updatedat|modifiedat|lastsync|deviceid|etag|hash)/i'),'sync metadata must not trigger a visual redraw');
  assert.ok(signature.includes('polsOf(selected.id)'),'only the selected customer policies belong in the dossier signature');
  assert.ok(signature.includes('xfiles(selected.id'), 'photo attachment metadata must participate in the dossier signature');
  assert.ok(module.includes('window.__BB_TEST_BUMP_CUSTOMER_REVISION__')&&module.includes('window.__BB_TEST_BUMP_CUSTOMER_SYNC_METADATA__'),
    'diagnostic sync redraw hooks must remain available only in test mode');
});

test('customer drawer sync refresh is coalesced and preserves the active tab and scroll position',()=>{
  const module=customerModule();
  assert.ok(module.includes('window.bbSyncRefreshCustomerUi=function()'),'sync adapter bridge must stay available');
  assert.ok(module.includes('window.requestAnimationFrame'),'bursts of sync notifications must be coalesced by animation frame');
  assert.ok(module.includes('if(signature===bbCustomerDrawerSyncSignature)return'),'non-visual updates must not reconstruct the visible drawer');
  assert.ok(module.includes('var scrollTop=currentMain?currentMain.scrollTop:0'),'active dossier scroll position must be captured before a real refresh');
  assert.ok(module.includes('bbActivateCustomerPane(tab,false)'),'selected pane must be restored after a real refresh');
  assert.ok(module.includes('if(main)main.scrollTop=scrollTop'),'active pane scroll position must survive a real refresh');
});

test('mobile dossier uses one native vertical scroll region and avoids runtime CSSOM rewrites',()=>{
  const module=customerModule();
  assert.ok(module.includes("mobileStyle.id='bb-customer-dossier-mobile-r13'"),'isolated mobile dossier stylesheet must exist');
  assert.ok(!module.includes('bbConsolidateCustomerDossierStyles'),'runtime CSSOM consolidation must be removed');
  for(const token of ['inset:0!important','width:100vw!important','height:100vh!important',
    'grid-template-columns:repeat(3,minmax(0,1fr))!important','grid-template-rows:repeat(2,minmax(52px,auto))!important',
    'overflow-y:auto!important','overscroll-behavior-y:contain!important',
    '.bb-customer-pane.is-active:not([hidden]){display:block!important','transition:none!important','animation:none!important'])
    assert.ok(module.includes(token),'mobile dossier must include '+token);
  assert.ok(module.includes('touch-action:pan-y!important'),'mobile content must preserve native vertical touch scrolling');
  assert.ok(module.includes("host.classList.add('bb-drawer-minimized')"),'dossier minimization must not close the selected record');
  assert.ok(module.includes('bbCustomerFloatButton.classList.add(\'show\')'),'minimized dossier must retain a restore launcher');
});

test('customer workspace uses a single static style layer and preserves premium glass details',()=>{
  const module=customerModule();
  assert.ok(module.includes("workspaceStyle.id='bb-customer-workspace-v4'"),'new customer workspace must own a single stylesheet');
  assert.ok(module.includes('linear-gradient(145deg,var(--sf),var(--sf2))'),'customer cards must retain layered glass-like surfaces');
  assert.ok(module.includes('backdrop-filter:blur(7px)'),'customer cards must retain a restrained frosted-glass treatment');
  for(const token of ['.bb-customer-drawer-tabs button.active','linear-gradient(145deg,rgba(var(--g1),.16),var(--sf2))',
    '.bb-policy-money:before','height:4px','border-radius:13px','@media(max-width:767px)'])
    assert.ok(module.includes(token),'premium customer visual system must include '+token);
  assert.ok(!module.includes('document.styleSheets'),'customer module must not scan and mutate the runtime CSSOM');
});

test('app shell cache advances for the customer workspace rebuild without changing sync assets',()=>{
  assert.ok(sw.includes('bimehban-pro-enterprise-v140-customer-360-dossier-r303'),'new customer workspace requires a fresh app shell cache');
  for(const token of ["'./sync-v3-core.js'","'./sync-v3-engine.js?v=sync-v3-r61'","'./sync-v3-app.js?v=sync-v3-r61-ui2-customer-workspace-r8-device-local-settings'"])
    assert.ok(sw.includes(token),'existing sync asset must remain unchanged '+token);
});


test('the four customer overview KPIs are larger, vertically centered and closer to square across screen sizes',()=>{
  const module=customerModule();
  for(const token of [
    'display:flex;flex-direction:column;align-items:center;justify-content:center',
    'min-height:155px;aspect-ratio:auto',
    'width:44px;height:44px',
    'font-size:1.34rem',
    'min-height:122px;aspect-ratio:auto',
    'min-height:112px;aspect-ratio:auto',
    'grid-template-columns:repeat(2,minmax(0,1fr))'
  ]) assert.ok(module.includes(token),'customer KPI sizing must include '+token);
  for(const label of ['کل مشتریان','دارای بیمه‌نامه','بدون بیمه‌نامه','پیگیری در ۳۰ روز']) assert.ok(module.includes(label),'customer KPI label must remain '+label);
});

test('mobile customer page is width-bounded and uses content-driven card rows',()=>{
  const module=customerModule();
  for(const token of [
    'Mobile Customer Page Layout R2',
    'grid-auto-rows:minmax(118px,auto)!important',
    'min-height:118px!important;height:auto!important;aspect-ratio:auto!important',
    'grid-template-columns:minmax(0,1fr)!important',
    'bb-customer-card-footer>.bb-customer-open',
    'bb-customer-control-card>.bb-customer-toolbar'
  ]) assert.ok(module.includes(token),'mobile customer page must include '+token);
  assert.ok(!module.includes('aspect-ratio:1.8/1'),'mobile KPI sizing must not rely on a forced aspect ratio');
  assert.ok(!module.includes('aspect-ratio:1.25/1'),'narrow-phone KPI sizing must not rely on a forced aspect ratio');
});

test('Customer 360 cards retain identity, contact, insurer, financial, status and quick-count information',()=>{
  const module=customerModule();
  const start=module.indexOf('cCard=function(customer,index)');
  const end=module.indexOf('cRow=function(customer,index)',start);
  assert.ok(start>=0&&end>start,'Customer 360 card renderer must be present');
  const card=module.slice(start,end);
  for(const token of [
    'bb-customer-card-360','bb-c360-contact','customer.phone','customer.city',
    'bb-c360-status','bb-c360-code','bb-c360-date','bb-c360-insurer-wrap',
    'bbCustomerInsurerLine(metrics.policies,true)',
    'money(metrics.premium)','money(metrics.commission)','currencyUnit()',
    'metrics.policies.length','metrics.openInstallments','metrics.followups',
    'bb-customer-source','cActions(customer)','bb-customer-open'
  ]) assert.ok(card.includes(token),'Customer 360 card must preserve '+token);
  for(const token of ['bb-c360-stat-icon','bb-customer-stat-premium','bb-customer-stat-commission',
    'bb-customer-card-footer','data-a="delcust"','data-a="editcust"','data-a="smscust"'])
    assert.ok(module.includes(token),'Customer 360 card is missing '+token);
  assert.ok(module.includes("String(policy.insurer||'').trim()"),'the shared insurer summary must read each policy.insurer value');
  assert.ok(html.includes('Customer 360 card refresh'),'Customer 360 responsive visual treatment must be installed');
  assert.ok(html.includes('@media(max-width:390px)'),'Customer 360 card must have a narrow-phone layout');
});
