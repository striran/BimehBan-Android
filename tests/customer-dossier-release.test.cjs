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
  assert.ok(marker>=0&&start>=0&&end>start,'the single-file customer UI module must be present');
  return html.slice(start,end+6);
}

test('the six dossier sections are native panels produced by one renderer',()=>{
  const module=customerModule();
  assert.ok(module.includes('drawDrawer=function()'));
  assert.ok(!module.includes('bbEnhanceCustomerDrawer'),'the former legacy DOM enhancer must be removed');
  assert.ok(!module.includes('originalDrawDrawer'),'the new drawer must not re-render and reparent legacy markup');
  for(const name of ['profile','policies','communications','documents','finance','activity']){
    assert.ok(module.includes('data-bb-pane="'+name+'"'),'missing independently rendered pane '+name);
    assert.ok(module.includes("bbCustomerPaneButton('"+name+"'"),'missing navigation item '+name);
  }
  assert.ok(module.includes('bbActivateCustomerPane(target,true)'),'tab activation must use one shared helper');
});

test('policy and finance summaries remain inside the relevant dossier panes',()=>{
  const module=customerModule();
  for(const token of ['bb-customer-policy-overview','تعداد بیمه‌نامه‌ها','bb-customer-finance-kpis',
    'money(totals.premium)','money(totals.commission)','money(totals.outstanding)','money(totals.paid)'])
    assert.ok(module.includes(token),'missing policy or finance summary '+token);
  assert.ok(!module.includes('bb-customer-dossier-summary'),'there is no old summary row above the dossier tabs');
});

test('customer-specific history includes policy events and only that customer’s manual reminders',()=>{
  const module=customerModule();
  const start=module.indexOf('function bbCustomerHistory(customer,policies)');
  const end=module.indexOf('var bbCustomerActivePane=',start);
  const history=module.slice(start,end);
  assert.ok(history.includes('policies.forEach(function(policy)'),'policy coverage dates must be part of customer history');
  assert.ok(history.includes('(D().rem||[]).forEach(function(reminder)'),'manual reminders must remain visible');
  assert.ok(history.includes('if(reminder.customerId===customer.id)'),'other customers’ reminders must not leak into this dossier');
});

test('Documents retains archive uploads and legacy photo attachments in one tab',()=>{
  const module=customerModule();
  assert.ok(module.includes('customerArchive(customer)'),'customer document archive must be rendered');
  assert.ok(module.includes('xdrawerAtt()'),'legacy image attachment provider must remain connected');
  assert.ok(module.includes('photoSlot.appendChild(attachments)'),'photo attachments must be moved inside the Documents pane');
  assert.ok(module.includes('fileCount+photoCount'),'Documents badge must count both archive files and photos');
});

test('sync refresh signature ignores operational metadata but detects visible customer and policy changes',()=>{
  const module=customerModule();
  const start=module.indexOf('function bbCustomerDrawerSignature()');
  const end=module.indexOf('function bbActivateCustomerPane',start);
  const signature=module.slice(start,end);
  assert.ok(signature.includes('scalarValues(selected)'),'customer visible fields must drive refresh');
  assert.ok(signature.includes('scalarValues(policy)'),'policy visible fields must drive refresh');
  assert.ok(signature.includes('polsOf(selected.id)'),'signature must remain scoped to selected customer policies');
  assert.ok(signature.includes('sync|revision|updatedat|modifiedat|lastsync|deviceid|etag|hash'),'sync metadata must be filtered out');
  assert.ok(module.includes('window.__BB_TEST_BUMP_CUSTOMER_REVISION__'));
  assert.ok(module.includes('window.__BB_TEST_BUMP_CUSTOMER_SYNC_METADATA__'));
});

test('sync-driven dossier refresh preserves active section and scroll without rebuilding on unchanged data',()=>{
  const module=customerModule();
  const start=module.indexOf('function bbRefreshCustomerUiNow()');
  const end=module.indexOf('var bbCustomerRefreshQueued=',start);
  const refresh=module.slice(start,end);
  assert.ok(refresh.includes('if(signature===bbCustomerDrawerSyncSignature)return'),'unchanged data must not trigger redraw');
  assert.ok(refresh.includes('var scrollTop=currentMain?currentMain.scrollTop:0'),'capture active scroll');
  assert.ok(refresh.includes('bbActivateCustomerPane(tab,false)'),'restore active section');
  assert.ok(refresh.includes('if(main)main.scrollTop=scrollTop'),'restore scroll after actual visible changes');
  assert.ok(module.includes('window.bbSyncRefreshCustomerUi=function()'),'sync bridge must remain available');
  assert.ok(module.includes('window.requestAnimationFrame'),'rapid sync updates must be coalesced');
});

test('mobile shell fills the viewport, keeps six tabs, and uses one native scroll container',()=>{
  const module=customerModule();
  assert.ok(module.includes("mobileStyle.id='bb-customer-dossier-mobile-r13'"));
  for(const token of ['position:fixed!important','inset:0!important','width:100vw!important','height:100vh!important',
    'grid-template-columns:repeat(3,minmax(0,1fr))!important',
    'overflow-y:auto!important','overscroll-behavior-y:contain!important','touch-action:pan-y!important'])
    assert.ok(module.includes(token),'mobile dossier must include '+token);
  assert.ok(module.includes('.bb-customer-pane[hidden]{display:none!important'));
  assert.ok(!module.includes('window.addEventListener(\'touchend\''),'native button clicks should not require synthetic touchend routing');
  assert.ok(!module.includes('document.styleSheets'),'mobile rendering must not rewrite CSSOM at runtime');
});

test('customer app shell is versioned independently from the unchanged synchronization scripts',()=>{
  assert.ok(html.includes("var BB_APP_VERSION='14.0.82';"));
  assert.ok(html.includes("match(/-r(\\d+)$/)"));
  assert.ok(html.includes('bb-about-cache-stats'));
  assert.ok(html.includes('bbAboutReadCacheStats'));
  assert.ok(sw.includes('bimehban-pro-enterprise-v140-customer-360-dossier-r303-resource-monitor-center-r305'));
  for(const token of ["'./sync-v3-core.js'","'./sync-v3-engine.js?v=sync-v3-r61'","'./sync-v3-app.js?v=sync-v3-r61-ui2-customer-workspace-r6'"])
    assert.ok(sw.includes(token),'sync asset reference must remain '+token);
});

test('customer creation form opts into the mobile full-screen shell and retains its three-step controls',()=>{
  assert.ok(html.includes("modal(html,{size:'lg',layerClass:'bb-customer-modal bb-mobile-entry-modal'});"));
  for(const token of ['id="fc" class="bb-customer-form"','data-cust-step-panel="1"',
    'data-cust-step-panel="2"','data-cust-step-panel="3"','bb-customer-form-footer',
    'data-a="bbcust-prev"','data-a="bbcust-next"','data-bb-customer-save'])
    assert.ok(html.includes(token),'customer form workflow must remain: '+token);
  const start=html.indexOf('<style id="bb-mobile-entry-modal-fullscreen-r1">'),end=html.indexOf('</style>',start);
  assert.ok(start>=0&&end>start);
  const css=html.slice(start,end);
  assert.ok(css.includes('@media(max-width:767px)'));
  assert.ok(css.includes('max-width:none!important'));
  assert.ok(css.includes('overflow-y:auto!important'));
});


test('resource monitoring center transfers the three existing resource tools and adds four independent providers',()=>{
  assert.ok(html.includes("h += bbResourcePanel();"),'the existing resource panel must be rendered from Settings');
  assert.ok(html.includes("h += bbProviderResourcePanel();"),'the four new provider pages must be rendered from Settings');
  assert.equal((html.match(/bbResourcePanel\(\)/g)||[]).length,2,'legacy resource panel must have one definition and one Settings call only');
  for(const token of ["id:'resources'","data-a=\"bb-resource-open\"","data-a=\"bb-resource-refresh-all\"",
    "cloudflare:'Cloudflare Workers AI'","groq:'GroqCloud'","openai:'OpenAI API'","supabase:'Supabase'",
    "6 * 60 * 60 * 1000","bbResourceMonitorLoad(false)","data-a=\"bb-resource-range\"","bbRmDailyChart","desiredDays"])
    assert.ok(html.includes(token),'resource center is missing '+token);
  assert.ok(sw.includes('bimehban-pro-enterprise-v140-customer-360-dossier-r303'));
  for(const token of ["'./sync-v3-core.js'","'./sync-v3-engine.js?v=sync-v3-r61'","'./sync-v3-app.js?v=sync-v3-r61-ui2-customer-workspace-r6'"])
    assert.ok(sw.includes(token),'sync asset reference must remain '+token);
});

test('resource telemetry is private and records provider usage without prompts',()=>{
  const migration=fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261231092447_create_resource_monitor_provider_usage.sql'),'utf8');
  const processor=fs.readFileSync(path.join(__dirname,'../supabase/functions/ai-center-processor/index.ts'),'utf8');
  const agent=fs.readFileSync(path.join(__dirname,'../supabase/functions/ai-center-agent/index.ts'),'utf8');
  const monitor=fs.readFileSync(path.join(__dirname,'../supabase/functions/resource-monitor/index.ts'),'utf8');
  assert.ok(migration.includes('enable row level security'));
  assert.ok(migration.includes('p_owner_uid text'));
  assert.ok(!migration.includes('zmQxrCA4zYRpo70HfcmSrH9Gtpk2'));
  assert.ok(!processor.includes('zmQxrCA4zYRpo70HfcmSrH9Gtpk2'));
  assert.ok(migration.includes('revoke all on table public.ai_center_provider_usage from anon, authenticated'));
  assert.ok(processor.includes('queueProviderUsage'));
  assert.ok(processor.includes('ai_center_provider_usage'));
  assert.ok(agent.includes('queueProviderUsage'));
  assert.ok(agent.includes('provider: "openai"'));
  assert.ok(!processor.includes('prompt_text:')&&!processor.includes('message_content:'));
  assert.ok(monitor.includes('verifyFirebaseUser'));
  assert.ok(monitor.includes('cloudflareUsage'));
  assert.ok(monitor.includes('openaiUsage'));
  assert.ok(monitor.includes('resource_monitor_snapshot'));
  assert.ok(monitor.includes('verifyResourceMonitorAccess'));
  assert.ok(monitor.includes('supabaseManagementUsage'));
  assert.ok(html.includes('تعداد درخواست‌های رسمی API'));
});
