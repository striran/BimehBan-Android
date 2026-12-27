'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const html=fs.readFileSync(path.join(__dirname,'../docs/index.html'),'utf8');
const moduleSource=fs.readFileSync(path.join(__dirname,'../docs/customer-workspace.js'),'utf8');
const css=fs.readFileSync(path.join(__dirname,'../docs/customer-workspace.css'),'utf8');
const sw=fs.readFileSync(path.join(__dirname,'../docs/service-worker.js'),'utf8');

test('customer workspace is an independently loaded module and replaces legacy page styling',()=>{
  assert.ok(html.includes('customer-workspace.js?v=customer-workspace-r1'),'new workspace module must load after the application scripts');
  assert.ok(html.includes('customer-workspace.css?v=customer-workspace-r1'),'new isolated stylesheet must load before the app UI');
  assert.ok(html.includes('window.bbInstallCustomerWorkspace=function(module)'),'the main app must expose a narrow UI-only bridge');
  assert.ok(html.includes('pCustomers=function(){return module.renderPage(api);}'),'the customer route must render through the new module');
  assert.ok(!html.includes('bb-customer-workspace-redesign-css'));
  assert.ok(!html.includes('var customerCardStyle=document.getElementById'));
  assert.ok(!html.includes('bb-customer-view-mode-css'));
  assert.ok(!html.includes('bb-customer-workspace-unified-v2'));
  assert.ok(!html.includes('bb-customer-dossier-master-v3'));
  assert.ok(!html.includes('bb-customer-glass-v105-css'));
  assert.ok(!html.includes('bbConsolidateCustomerDossierStyles'));
  assert.ok(moduleSource.includes('bb-customer-dossier-mobile-r13'));
  assert.doesNotThrow(()=>new vm.Script(moduleSource,{filename:'customer-workspace.js'}));
});
test('new customer list keeps search, filters, quick views, bulk actions and the old action contract',()=>{
  for(const token of [
    'id="cq" data-in="q"','data-ch="type"','data-ch="status"','data-ch="sort"',
    'data-a="layout"','data-a="btoggle"','data-a="newcust"','id="blegend"','id="vrow"',
    'id="cline"','id="cres"','data-a="open"','data-a="bsel"'
  ])assert.ok(moduleSource.includes(token),'missing customer UI contract: '+token);
  for(const action of ['smscust','docsc','addpol','editcust','delcust']){
    assert.ok(moduleSource.includes('data-a="'+action+'"')||html.includes("case '"+action+"'"),'customer action must remain supported: '+action);
  }
  for(const action of ['qclear','creset']){
    assert.ok(moduleSource.includes('data-a="'+action+'"')||html.includes("case '"+action+"'"),'search/filter reset action must remain supported: '+action);
  }
  assert.ok(moduleSource.includes('api.filtered()'),'the existing query/filter business logic must be reused');
  assert.ok(moduleSource.includes('api.polsOf(c.id)'),'customer-policy ownership must remain unchanged');
  assert.ok(moduleSource.includes('api.cActions(c,true)'),'existing customer actions must continue to be delegated');
});
test('customer cards expose key portfolio metrics and adapt to the selected card/list view',()=>{
  for(const token of ['bb-customer-card','bb-customer-stat-premium','bb-customer-stat-commission',
    'bb-customer-row-list','bb-customer-row-money','ui.layout===','bb-customer-kpis']){
    assert.ok(moduleSource.includes(token),'missing card/list feature '+token);
  }
  assert.ok(css.includes('#app .bb-customer-card-grid'));
  assert.ok(css.includes('#app .bb-customer-card-metrics'));
  assert.ok(css.includes('#app .bb-customer-row-list'));
  const cardMarkup=moduleSource.slice(moduleSource.indexOf('function card(c){'),moduleSource.indexOf('function row(c){'));
  assert.ok(cardMarkup.indexOf('bb-customer-card-menu')>cardMarkup.indexOf('bb-customer-card-footer'),'the customer action menu must be in the card footer, away from identity text');
  assert.ok(!cardMarkup.slice(cardMarkup.indexOf('bb-customer-card-top'),cardMarkup.indexOf('bb-customer-card-status')).includes('bb-customer-card-menu'),'customer action menu must not overlap the card header');
  assert.ok(css.includes('#app .bb-customer-filter-band .vrow{position:relative;display:flex!important'),'quick views must use a non-overlapping flex layout inside the customer workspace');

});
test('customer forms and the original add/edit/policy mutation paths are retained',()=>{
  for(const token of ['custForm=function(id){','id="fc"','id="c-name"','id="c-phone"',
    'id="c-city"','id="c-address"','id="c-follow"','id="cfRows"',
    'data-a="bbcust-next"','data-a="bbcust-prev"','data-bb-customer-save']){
    assert.ok(html.includes(token),'customer create/edit wizard must retain '+token);
  }
  assert.ok(html.includes("guardForm('fc'"),'existing form validation and save protection must be preserved');
  assert.ok(html.includes('data-a="addpol"'),'customer-to-policy creation path must remain');
});
test('new visual system keeps the glass design without reinstating old global style layers',()=>{
  for(const token of ['radial-gradient','linear-gradient','backdrop-filter','box-shadow','border-radius',
    'bb-customer-dossier-main','overflow-y:auto','overscroll-behavior-y:contain',
    'grid-template-columns:repeat(3,minmax(0,1fr))','repeat(2,minmax(0,1fr))']){
    assert.ok(css.includes(token),'missing responsive/glass design property '+token);
  }
  assert.ok(css.includes('@media(max-width:767px)'));
  assert.ok(css.includes('@media(prefers-reduced-motion:reduce)'));
  assert.ok(!css.includes('backdrop-filter:blur(40px)'),'the rebuilt dossier must avoid excessive blur layers');
});
test('service worker caches only the new UI assets and keeps the existing sync engine bundle',()=>{
  assert.ok(sw.includes("const ACTIVE_CACHE_NAME = CACHE_NAME + '-customer-workspace-r1-2026-12-27'"));
  assert.ok(sw.includes('./customer-workspace.js?v=customer-workspace-r1'));
  assert.ok(sw.includes('./customer-workspace.css?v=customer-workspace-r1'));
  for(const file of ['sync-v3-core.js','sync-v3-engine.js','sync-v3-bootstrap.js','sync-v3-app.js']){
    assert.ok(sw.includes("'./"+file+"'")||sw.includes("'./"+file+"?"),'sync asset must remain pre-cached: '+file);
  }
  assert.ok(html.includes('sync-v3-engine.js?v=sync-v3-r61'));
  assert.ok(html.includes('sync-v3-bootstrap.js?v=sync-v3-r61'));
  assert.ok(html.includes('sync-v3-app.js?v=sync-v3-r61-ui2-customer-workspace-r5'));
});
