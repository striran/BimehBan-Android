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
test('customer list cards show premium, agency commission, city and actual insurers without removing card actions',()=>{
  for(const token of ['bb-customer-stat-premium','bb-customer-stat-commission','مبلغ کل بیمه','کارمزد نمایندگی','bbCustomerInsurerLine','p.insurer','c.city','bb-customer-row-finance','bb-customer-insurer-chip']) assert.ok(html.includes(token),'customer card is missing key overview field '+token);
  for(const action of ['data-a="smscust"','data-a="docsc"','data-a="addpol"','data-a="editcust"','data-a="delcust"','data-a="open"']) assert.ok(html.includes(action),'existing card action must remain '+action);
  assert.ok(html.includes('bb-customer-hero'),'customer page hero/header must remain present');
});
test('customer creation and editing use a three-step form while preserving existing customer field ids and form key',()=>{
  for(const token of ['id="fc" class="bb-customer-form"','data-cust-step-panel="1"','data-cust-step-panel="2"','data-cust-step-panel="3"','bb-customer-form-stepper','data-a="bbcust-next"','data-a="bbcust-prev"','data-bb-customer-save','id="c-name"','id="c-phone"','id="c-brand"','id="c-city"','id="c-address"','id="c-plate"','id="c-follow"','id="c-nat"','id="c-note"','id="cfRows"','name="addp"'])assert.ok(html.includes(token),'missing preserved customer form field or wizard control '+token);
  assert.ok(html.includes("guardForm('fc',function(){return ui.cfld;})"),'customer form must retain unsaved-change protection');
});
test('customer dossier presents a premium customer identity, overview and desktop workspace without changing the saved data pipeline',()=>{
  for(const token of ['bb-customer-dossier-header','bb-customer-dossier-person','bb-customer-dossier-summary','bb-customer-dossier-nav-wrap','bb-customer-pane-heading','bb-customer-drawer-tabs','bb-customer-profile-actions','bb-customer-communication-actions','bb-customer-document-shortcut','data-a="bbcust-pane"', "setAttribute('data-bb-pane','profile')","setAttribute('data-bb-pane','policies')","setAttribute('data-bb-pane','communications')","setAttribute('data-bb-pane','documents')","setAttribute('data-bb-pane','finance')","setAttribute('data-bb-pane','activity')",'crmPanel(c)','customerArchive(c)'])assert.ok(html.includes(token),'missing customer dossier section '+token);
  assert.ok(html.includes('if(dact)dact.remove()'),'legacy standalone action strip must be removed');
  assert.ok(html.includes('documentsPane.appendChild(attachments)'),'customer photo attachments must live in Documents');
  assert.ok(!html.includes('if(dact)db.appendChild(dact)'),'standalone action strip must not be above the summary');
  assert.ok(html.includes('width:min(1220px,calc(100vw - 36px))'),'desktop dossier must use a centered premium workspace');
  for(const token of ['window.syncCustomerFollow(nc)','D().customers.push(nc)','D().order.unshift(nc.id)','commit() === false','c.fields = fields'])assert.ok(html.includes(token),'existing customer save or rollback path must remain '+token);
  assert.ok(html.includes('p.insurer')&&html.includes('c.address')&&html.includes('c.plate'),'quick search must cover the extended customer and policy fields');
});

test('customer policy cards organize cover validity, policy details, financials, installments and existing actions',()=>{
  const start=html.indexOf('function drawDrawer()');
  const end=html.indexOf('/* ---------- CRM Pro + customer archive ---------- */',start);
  assert.ok(start>=0&&end>start,'customer policy renderer must remain available');
  const renderer=html.slice(start,end);
  for(const token of ['bb-policy-card','bb-policy-validity','bb-policy-progress','bb-policy-info-grid','bb-policy-number','bb-policy-financial-grid','bb-policy-payment','bb-policy-installment-summary','bb-policy-reminder','bb-policy-actions','currencyUnit()'])assert.ok(renderer.includes(token),'missing professional policy card section '+token);
  for(const action of ['preinvoice','docsm','smspol','renew','editpol','delpol'])assert.ok(renderer.includes('data-a="'+action+'"'),'existing policy action must remain '+action);
  assert.ok(renderer.includes('instListHtml(p)')&&renderer.includes('shownFields(p)'),'installments and custom policy fields must remain visible');
});
test('mobile customer form footer keeps all complete labels and responsive layout without changing wizard action hooks',()=>{
  for(const label of ['انصراف','مرحله قبل','ادامه مرحله','ذخیره مشتری'])assert.ok(html.includes(label),'missing complete customer form button label '+label);
  for(const cls of ['bb-customer-cancel','bb-customer-prev','bb-customer-next','bb-customer-save'])assert.ok(html.includes(cls),'missing customer footer style hook '+cls);
  assert.ok(html.includes('grid-template-columns:repeat(2,minmax(0,1fr))'),'mobile footer must use a readable two-column layout');
  assert.ok(html.includes('#fc[data-bb-step="2"] .bb-customer-form-footer [data-a="bbcust-next"]'),'the next-step action must occupy a full row when all three buttons are visible');
  assert.ok(html.includes('overflow:visible;text-overflow:clip'),'button labels must not be clipped');
  for(const hook of ['data-a="mclose"','data-a="bbcust-prev"','data-a="bbcust-next"','data-bb-customer-save'])assert.ok(html.includes(hook),'existing form footer action must remain '+hook);
});

test('customer workspace cache is bumped for the new app shell',()=>{
  assert.ok(sw.includes('bimehban-pro-enterprise-v140-global-render-stability-r15'));
});

test('customer workspace uses a premium glass language for cards, actions, dossier metrics, policy money and fields',()=>{
  const start=html.indexOf('<style id="bb-customer-glass-v105-css">');
  const end=html.indexOf('</style>',start);
  assert.ok(start>=0&&end>start,'customer glass visual layer must be present after the workspace render styles');
  const css=html.slice(start,end);
  for(const token of ['backdrop-filter:blur(16px)','bb-customer-card:before','bb-customer-card-actions .bb-customer-action','bb-customer-dossier-actions .btn','bb-customer-drawer .dstat>.dsc:before','bb-policy-money:before','bb-customer-form .field .inp:focus','@media(max-width:767px)','prefers-reduced-motion:reduce']){
    assert.ok(css.includes(token),'glass workspace must include '+token);
  }
  assert.ok(css.includes('linear-gradient(90deg,#fbbf24,#fb923c)'),'commission tiles must have a distinct amber accent');
});

test('customer dossier action rails blend into buttons and tint on hover or touch',()=>{
  const start=html.indexOf('<style id="bb-customer-glass-v105-css">');
  const end=html.indexOf('</style>',start);
  const css=html.slice(start,end);
  for(const token of [
    'bb-customer-dossier-actions .btn:after',
    'top:0!important;left:0!important;right:0!important;bottom:auto!important',
    'height:3px!important',
    'color-mix(in srgb,var(--action-accent) 16%',
    'bb-customer-dossier-actions .btn:hover:after',
    '@media(hover:none)',
    'bb-customer-dossier-actions .btn:active',
    'prefers-reduced-motion:reduce'
  ]) assert.ok(css.includes(token),'dossier action hover polish must include '+token);
  for(const color of ['#a78bfa','#38bdf8','#2dd4bf','#fbbf24','#fb7185']) assert.ok(css.includes(color),'each dossier action needs its own matching accent '+color);
});

test('customer-card and six policy actions share matching accent rails with hover and touch feedback',()=>{
  const start=html.lastIndexOf('/* v107: matching color rails and soft hover washes for customer-card and policy actions. */');
  const end=html.indexOf('</style>',start);
  assert.ok(start>=0&&end>start,'v107 action accent styles must be present in the customer glass layer');
  const css=html.slice(start,end);
  for(const token of [
    '#app .bb-customer-card-actions .bb-customer-action',
    '#dwr .bb-policy-actions .bb-policy-action',
    'bb-customer-action:nth-child(6)',
    'bb-policy-action:nth-child(6)',
    'bb-customer-card-actions .bb-customer-action:hover:after',
    'bb-policy-actions .bb-policy-action:hover:after',
    '@media(hover:none)',
    'bb-policy-actions .bb-policy-action:active',
    'prefers-reduced-motion:reduce'
  ]) assert.ok(css.includes(token),'matching card and policy action hover treatment must include '+token);
  for(const color of ['#38bdf8','#a78bfa','#2dd4bf','#34d399','#fbbf24','#fb7185']) assert.ok(css.includes(color),'action family must retain accent '+color);
  for(const action of ['preinvoice','docsm','smspol','renew','editpol','delpol']) assert.ok(html.includes('data-a="'+action+'"'),'all six existing policy actions must remain '+action);
});

test('policy financial cards and policy form inputs show small subject icons',()=>{
  const drawStart=html.indexOf('function drawDrawer()');
  const drawEnd=html.indexOf('/* ---------- CRM Pro + customer archive ---------- */',drawStart);
  const draw=html.slice(drawStart,drawEnd);
  for(const token of ['bb-policy-metric-icon premium','ic(\'shieldc\', 13)','bb-policy-metric-icon commission','ic(\'coins\', 13)','bb-policy-metric-icon outstanding','ic(\'wallet\', 13)']) assert.ok(draw.includes(token),'missing subject icon in policy financial card: '+token);
  const formStart=html.indexOf('function decoratePolicyInputs(root)');
  const formEnd=html.indexOf('function syncInst()',formStart);
  const helper=html.slice(formStart,formEnd);
  for(const token of ['p-c','p-t','p-n','p-co','p-s','p-e','p-pr','p-cm','p-no','g-dp','g-d','data-inst="amount"','data-inst-due','bb-policy-field-icon','aria-hidden']) assert.ok(helper.includes(token),'policy form input icon mapping must include '+token);
  const cssStart=html.indexOf('/* v108: compact subject icons for policy financial tiles and policy form inputs. */');
  const cssEnd=html.indexOf('</style>',cssStart);
  const css=html.slice(cssStart,cssEnd);
  for(const token of ['bb-policy-metric-icon.premium','bb-policy-metric-icon.commission','bb-policy-metric-icon.outstanding','bb-policy-input-wrap','bb-policy-date-field','prefers-reduced-motion:reduce']) assert.ok(css.includes(token),'policy icon styles must include '+token);
  assert.ok(html.includes('decoratePolicyInputs();'),'policy form should decorate initial and generated installment fields');
});

test('customer cards use a compact six-action popover instead of six visible action buttons',()=>{
  for(const token of ['bb-customer-actions-menu','bb-customer-menu-trigger','bb-customer-menu-popover','bb-customer-menu-dots','data-a="bbcust-menu-toggle"','data-a="bbcust-menu-call"'])assert.ok(html.includes(token),'missing compact customer action menu hook '+token);
  for(const action of ['smscust','docsc','addpol','editcust','delcust'])assert.ok(html.includes('data-a="'+action+'"'),'customer menu must preserve '+action);
  assert.ok(html.includes('#app .bb-customer-card-actions{display:none!important}'),'six action buttons must be hidden from the premium card surface');
});
test('customer dossier uses a right-side section rail and keeps six independent customer workspaces',()=>{
  for(const token of ['bb-customer-dossier-layout','bb-customer-dossier-side','bb-customer-dossier-main','bb-customer-drawer-tabs','data-pane="profile"','data-pane="policies"','data-pane="communications"','data-pane="documents"','data-pane="finance"','data-pane="activity"'])assert.ok(html.includes(token),'missing dossier workspace region '+token);
  for(const token of ['bbcust-pane','bbcust-minimize','bb-customer-dossier-minimize','bb-drawer-minimized','bb-customer-dossier-float','pointermove','removeAttribute(\'data-a\')'])assert.ok(html.includes(token),'missing dossier window behavior '+token);
  assert.ok(html.includes('minimizeButton')&&html.includes('bbFloatSuppressClick'),'minimized dossier launcher must be draggable and should not open accidentally after dragging');
});

test('customer dossier removes the legacy top summary and places metrics in their relevant tabs',()=>{
  const start=html.indexOf('function bbEnhanceCustomerDrawer()');
  const end=html.indexOf('drawDrawer=function(){originalDrawDrawer();bbEnhanceCustomerDrawer();}',start);
  assert.ok(start>=0&&end>start,'customer dossier enhancer must remain available');
  const renderer=html.slice(start,end);
  assert.ok(renderer.includes('if(dstat)dstat.remove()'),'the legacy three-card stat strip must be removed from the dossier header');
  assert.ok(renderer.includes('if(balanceNote)balanceNote.remove()'),'the duplicate old balance alert must not consume top-of-screen space');
  assert.ok(!renderer.includes('summary.appendChild(dstat)'),'legacy summary must not be reconstructed');
  assert.ok(renderer.includes('bb-customer-policy-overview'),'policy count must be shown in the Policies tab');
  assert.ok(renderer.includes('policyPane.appendChild(policyOverview)'),'policy count tile must be attached to the Policies tab');
  assert.ok(renderer.includes('bb-customer-finance-kpis'),'premium and commission metrics must be retained in Finance');
  assert.ok(renderer.includes('money(totalPremium)')&&renderer.includes('money(totalCommission)'),'Finance must show premium and agency commission totals');
  assert.ok(!renderer.includes('db.appendChild(summary)'),'no dossier summary row may be inserted above the section navigation');
  assert.ok(html.includes('bb-customer-policy-overview>.num'),'the policy count tile must have a dedicated responsive visual treatment');
  assert.ok(html.includes('@media(max-width:767px)'),'the dossier retains mobile-specific layout rules');
});

test('customer section navigation keeps dossier tabs in the capture phase',()=>{
  const start=html.indexOf('document.addEventListener(\'click\',function(e){\n    var tab');
  assert.ok(start>=0,'customer tab click handler must exist');
  const end=html.indexOf('var css=document.createElement(\'style\')',start);
  assert.ok(end>start,'customer tab click handler must be bounded');
  assert.ok(html.slice(start,end).includes('},true);'),'section navigation must intercept clicks before the legacy document action handler');
});
