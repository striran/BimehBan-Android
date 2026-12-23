'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../docs/index.html'),'utf8');
const sw=fs.readFileSync(path.join(__dirname,'../docs/service-worker.js'),'utf8');
test('customer workspace provides a dedicated professional management surface and preserves core filters',()=>{
  for(const token of ['bb-customer-workspace','bb-customer-hero','bb-customer-kpis','bb-customer-control-card','bb-customer-results-head','PF.customers=pCustomers'])assert.ok(html.includes(token),'missing customer workspace component '+token);
  for(const token of ['data-in="q"','data-ch="type"','data-ch="status"','data-ch="sort"','data-a="layout"','data-a="btoggle"','data-a="newcust"','id="blegend"','id="vrow"','id="cline"','id="cres"'])assert.ok(html.includes(token),'existing customer page control must remain '+token);
  assert.ok(html.includes('function bbCustomerAvatar(c)'),'customer avatars must be derived from the displayed customer name');
});
test('customer cards and list view retain contact, document, policy and edit actions',()=>{
  for(const token of ['bb-customer-card','bb-customer-row','data-a="smscust"','data-a="docsc"','data-a="addpol"','data-a="editcust"','data-a="delcust"','data-a="open"'])assert.ok(html.includes(token),'missing customer action or view '+token);
  assert.ok(html.includes('bb-customer-card-stats'),'customer card must surface policy, commission and unpaid installment indicators');
});
test('customer creation and editing use a three-step form while preserving existing customer field ids and form key',()=>{
  for(const token of ['id="fc" class="bb-customer-form"','data-cust-step-panel="1"','data-cust-step-panel="2"','data-cust-step-panel="3"','bb-customer-form-stepper','data-a="bbcust-next"','data-a="bbcust-prev"','data-bb-customer-save','id="c-name"','id="c-phone"','id="c-brand"','id="c-city"','id="c-address"','id="c-plate"','id="c-follow"','id="c-nat"','id="c-note"','id="cfRows"','name="addp"'])assert.ok(html.includes(token),'missing preserved customer form field or wizard control '+token);
  assert.ok(html.includes("guardForm('fc',function(){return ui.cfld;})"),'customer form must retain unsaved-change protection');
});
test('customer dossier presents a premium customer identity, overview and desktop workspace without changing the saved data pipeline',()=>{
  for(const token of ['bb-customer-dossier-header','bb-customer-dossier-person','bb-customer-dossier-summary','bb-customer-dossier-actions','bb-customer-dossier-nav-wrap','bb-customer-pane-heading','bb-customer-drawer-tabs','data-a="bbcust-pane"',"setAttribute('data-bb-pane','profile')","setAttribute('data-bb-pane','policies')","setAttribute('data-bb-pane','activity')",'crmPanel(c)','customerArchive(c)'])assert.ok(html.includes(token),'missing customer dossier section '+token);
  assert.ok(html.includes('width:min(1220px,calc(100vw - 56px))'),'desktop dossier must use a centered premium workspace');
  for(const token of ['window.syncCustomerFollow(nc)','D().customers.push(nc)','D().order.unshift(nc.id)','commit() === false','c.fields = fields'])assert.ok(html.includes(token),'existing customer save or rollback path must remain '+token);
  assert.ok(html.includes('p.insurer')&&html.includes('c.address')&&html.includes('c.plate'),'quick search must cover the extended customer and policy fields');
});
test('customer workspace cache is bumped for the new app shell',()=>{
  assert.ok(sw.includes('bimehban-pro-enterprise-v79-premium-customer-dossier'));
});
