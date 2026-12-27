'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../docs/index.html'),'utf8');
const moduleSource=fs.readFileSync(path.join(__dirname,'../docs/customer-workspace.js'),'utf8');
const css=fs.readFileSync(path.join(__dirname,'../docs/customer-workspace.css'),'utf8');
const sw=fs.readFileSync(path.join(__dirname,'../docs/service-worker.js'),'utf8');

function sourceFunction(name,next){
  const start=moduleSource.indexOf(name),end=moduleSource.indexOf(next,start);
  assert.ok(start>=0&&end>start,'missing module function '+name);
  return moduleSource.slice(start,end);
}

test('the modular dossier retains six independent customer sections and a shared tab activation path',()=>{
  const renderer=sourceFunction('function enhanceDrawer(api){','w.BBCustomerWorkspace=');
  for(const pane of ['profile','policies','communications','documents','finance','activity']){
    assert.ok(renderer.includes("'"+pane+"'")||renderer.includes('"'+pane+'"'),'missing dossier pane '+pane);
  }
  assert.equal((renderer.match(/data-bb-pane/g)||[]).length,6,'the dossier must continue to create six panes');
  assert.ok(renderer.includes('bb-customer-dossier-layout'));
  assert.ok(renderer.includes('bb-customer-dossier-main'));
  assert.ok(html.includes('function bbActivateCustomerPane(tab,resetScroll)'));
  assert.ok(html.includes("window.addEventListener('pointerup'"));
  assert.ok(html.includes("window.addEventListener('touchend'"));
});
test('financial and policy content remains bound to the selected customer and existing policy records',()=>{
  const renderer=sourceFunction('function enhanceDrawer(api){','w.BBCustomerWorkspace=');
  for(const expression of ['money(totalPremium)','money(totalCommission)',
    'money(Math.max(0,totalInstallments-paidInstallments))','money(paidInstallments)']){
    assert.ok(renderer.includes(expression),'finance totals must remain in the dossier: '+expression);
  }
  assert.ok(renderer.includes('customerPolicies=polsOf(customer.id)'),'policies must be derived from this customer only');
  assert.ok(renderer.includes('policyPane.appendChild(policyOverview)'));
  assert.ok(renderer.includes('financePane.appendChild(financeCards)'));
});
test('documents and customer activity preserve legacy files and stay scoped to the current record',()=>{
  const renderer=sourceFunction('function enhanceDrawer(api){','w.BBCustomerWorkspace=');
  assert.ok(renderer.includes("var fileCount=(D().files||[]).filter(function(file){return file.customerId===customer.id;}).length+xfiles(customer.id,'').length"));
  assert.ok(renderer.includes('documentsPane.appendChild(attachments)'));
  assert.ok(renderer.includes('documentsPane.appendChild(crm[1])'));
  assert.ok(renderer.includes("if(reminder.customerId===customer.id)"));
  assert.ok(renderer.includes('(D().rem||[]).forEach(function(reminder)'));
});
test('drawer refresh stays incremental and preserves the selected pane and scroll position',()=>{
  const start=html.indexOf('function bbRefreshCustomerUiNow()'),end=html.indexOf('window.bbSyncRefreshCustomerUi=function()',start);
  assert.ok(start>=0&&end>start,'refresh bridge must remain in the app');
  const refresh=html.slice(start,end);
  for(const token of ['if(!ui.drawer)bbRefreshCustomerListNow()','if(signature!==bbCustomerDrawerSyncSignature)',
    'var activeName=activePane&&activePane.getAttribute','nextMain.scrollTop=scrollTop',
    "button.setAttribute('aria-selected',active?'true':'false')",'pane.hidden=!active']){
    assert.ok(refresh.includes(token),'incremental drawer update invariant missing '+token);
  }
});
test('the old CSSOM rewrite and layered dossier styles are removed from the live HTML',()=>{
  for(const token of ['bbCustomerDossierCssAudit','bb-customer-dossier-master-v3',
    'bb-customer-workspace-unified-v2','bb-customer-workspace-redesign-css',
    'bb-customer-dossier-mobile-r13']){
    assert.ok(!html.includes(token),'legacy customer UI layer should not remain in index.html: '+token);
  }
  assert.ok(moduleSource.includes('bb-customer-dossier-mobile-r13'),'new mobile stylesheet marker must remain');
  assert.ok(css.includes('#dwr.open .drw.bb-customer-drawer .bb-customer-dossier-main'));
});
test('mobile dossier is full screen, uses one vertical scroller and exposes all six tabs',()=>{
  for(const token of ['inset:0!important','width:100vw!important','height:100vh!important',
    'grid-template-columns:repeat(3,minmax(0,1fr))!important','grid-template-rows:repeat(2,minmax(45px,auto))!important',
    'overflow-y:auto!important','overscroll-behavior-y:contain!important','touch-action:pan-y!important',
    '.bb-customer-pane.is-active:not([hidden]){display:block!important']){
    assert.ok(css.includes(token),'mobile dossier rule missing '+token);
  }
  assert.ok(css.includes('@media(max-width:767px)'));
  assert.ok(moduleSource.includes("mobileStyle.id='bb-customer-dossier-mobile-r13'"));
  assert.ok(moduleSource.includes("collapseControl.setAttribute('aria-expanded','true')"));
});
test('desktop dossier remains collapsible and policy cards preserve their key visual surfaces',()=>{
  for(const token of ['grid-template-columns:236px minmax(0,1fr)',
    '.bb-customer-dossier-layout.nav-collapsed{grid-template-columns:68px minmax(0,1fr)}',
    '.bb-policy-card-header','.bb-policy-validity','.bb-policy-progress',
    '.bb-policy-info-grid','.bb-policy-financial-grid','.bb-policy-money:before',
    '.bb-policy-actions']){
    assert.ok(css.includes(token),'dossier card/desktop navigation styling missing '+token);
  }
  assert.ok(moduleSource.includes('data-a="bbcust-nav-collapse"'));
});
test('service worker update preserves the existing encrypted sync assets and caches the UI module',()=>{
  assert.ok(sw.includes('./customer-workspace.js?v=customer-workspace-r1'));
  assert.ok(sw.includes('./customer-workspace.css?v=customer-workspace-r1'));
  for(const name of ['sync-v3-core.js','sync-v3-transport.js','sync-v3-engine.js','sync-v3-session.js','sync-v3-bootstrap.js','sync-v3-storage.js']){
    assert.ok(sw.includes("'./"+name+"'"));
  }
  assert.ok(html.includes('sync-v3-engine.js?v=sync-v3-r61'));
});
