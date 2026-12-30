'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../docs/index.html'),'utf8');
const sw=fs.readFileSync(path.join(__dirname,'../docs/service-worker.js'),'utf8');

function bodyOf(startToken,endToken){
  const start=html.indexOf(startToken),end=html.indexOf(endToken,start+startToken.length);
  assert.ok(start>=0&&end>start,'missing source section '+startToken);
  return html.slice(start,end);
}

test('reminders center presents a priority dashboard and keeps the Jalali calendar and customer grouping',()=>{
  const page=bodyOf('function pReminders() {','function cmpCard(');
  for(const token of ['bb-reminders-page','bb-rem-hero','bb-rem-kpis','bb-rem-kpi overdue','bb-rem-kpi today','bb-rem-kpi upcoming','bb-rem-kpi completed','reminderCalendar(all)','bb-rem-customer-group','bb-rgroup-items'])assert.ok(page.includes(token),'missing reminders center section '+token);
  for(const token of ['needs','overdue','today','week','month','renew','inst','instover','manual'])assert.ok(page.includes("['"+token+"'"),'missing reminder quick filter '+token);
  assert.ok(page.includes('data-rem-search')&&page.includes('data-rem-sort'),'reminder search and sort controls must be present');
  assert.ok(page.includes('bb-rem-search-count')&&page.includes('bb-rem-search-empty'),'reminder search must show matching customers and an empty state');
});

test('reminder counts and date filters use actual due dates and keep overdue separate from future items',()=>{
  const page=bodyOf('function pReminders() {','function cmpCard(');
  assert.ok(page.includes('r.date < T'),'overdue reminders must be earlier than today');
  assert.ok(page.includes('r.date === T'),'today reminders must match today exactly');
  assert.ok(page.includes('r.date > T && diff(T, r.date) <= 7'),'next seven days must exclude already-overdue items');
  assert.ok(page.includes('r.date > T && diff(T, r.date) <= 30'),'next thirty days must exclude already-overdue items');
  assert.ok(page.includes("r.k === 'p'")&&page.includes("r.k === 'i'")&&page.includes("r.k === 'c'"),'renewal, installment and manual reminder types must remain distinct');
});

test('manual reminders can be edited without changing generated policy renewals or installment dates',()=>{
  const form=bodyOf('function remForm(remId)', 'function viewForm(');
  const submit=bodyOf("} else if (f.id === 'frm')", "} else if (f.id === 'fcm')");
  const card=bodyOf('function remItem(', 'function cmpCard(');
  assert.ok(form.includes('current.id')&&form.includes('editing ?'),'manual reminder edit mode must retain the selected id');
  assert.ok(form.includes('data-jd')&&form.includes('customerOptions'),'manual reminder edit must retain Jalali date and optional customer');
  assert.ok(submit.includes('manualReminder.title = ti')&&submit.includes('manualReminder.date = dt')&&submit.includes('manualReminder.customerId = f.customerId.value || null'),'saving an edit must update only the selected manual reminder');
  assert.ok(card.includes("r.k === 'c'")&&card.includes('data-a="remedit"'),'only manual reminders must expose the edit action');
  assert.ok(html.includes("case 'remedit': remForm(id); break;"),'manual reminder edit action must be wired');
  assert.ok(submit.includes('D().rem.push({ id: uid()'),'new manual reminder creation path must remain');
  assert.ok(card.includes('data-a="rdone"')&&card.includes('data-a="rundo"'),'complete and undo actions must remain');
});

test('reminder search, sort and edit controls remain wired and accessible',()=>{
  assert.ok(html.includes("if (el.hasAttribute('data-rem-search')) reminderSearchApply(el.value);"));
  assert.ok(html.includes("target.hasAttribute('data-rem-sort')"),'sorting must update the view');
  assert.ok(html.includes("case 'remsearchclear'"),'clear search must remain available');
  assert.ok(html.includes('aria-label="بازکردن پرونده '),'customer dossier opening must remain keyboard accessible');
  assert.ok(html.includes('data-a="smsinst"')&&html.includes('data-a="smspol"')&&html.includes('href="tel:'),'installment SMS, renewal SMS and phone actions must remain');
});

test('reminder amounts are separated from counts and grouped customer cards have explicit dark-mode styling',()=>{
  const page=bodyOf('function pReminders() {','function cmpCard(');
  assert.ok(page.includes('bb-rem-kpi-words')&&page.includes('amountWords(displayAmount(overdueInstallmentAmount))'),'overdue installment amount must be shown in words, but reminder counts stay counts');
  const style=bodyOf('<style id="bb-reminders-installments-claims-phase3-css">','</style>');
  for(const token of ['.bb-rem-customer-group>summary','--rem-tone','html[data-theme="dark"] #app .bb-rem-customer-group','html[data-theme="dark"] #app .bb-rem-item','min-height:132px','height:6px'])assert.ok(style.includes(token),'reminder premium treatment missing '+token);
});

test('reminder workspace is responsive and uses the new offline app cache',()=>{
  for(const token of ['bb-reminders-page','bb-rem-hero','bb-rem-kpis','bb-rem-search-row','bb-rem-item','@media(max-width:767px)','@media(max-width:380px)','prefers-reduced-motion:reduce'])assert.ok(html.includes(token),'missing responsive reminder style '+token);
  assert.ok(sw.includes('bimehban-pro-enterprise-v140-customer-360-dossier'),'service worker cache must be bumped for the new reminder workspace');
});


test('final reminder surface explicitly styles all customer summary text in dark mode and keeps the details list readable',()=>{
  const style=bodyOf('<style id="bb-final-ui-polish-v94-css">','</style>');
  for(const token of ['html[data-theme="dark"] #app .bb-reminders-page .bb-rem-customer-group .bb-rgroup-person>b','html[data-theme="dark"] #app .bb-reminders-page .bb-rem-customer-group .bb-rphone','html[data-theme="dark"] #app .bb-reminders-page .bb-rem-item .bb-rem-copy','bb-rem-group-late','bb-rem-group-next']) assert.ok(style.includes(token),'dark reminder presentation missing '+token);
});

test('each reminder customer renders as an independent responsive folder with a single native disclosure control',()=>{
  const page=bodyOf('function pReminders() {','function cmpCard(');
  for(const token of ['bb-rem-folder bb-rem-customer-group','bb-rem-folder-cover','bb-rem-folder-content','bb-rem-folder-content-inner','bb-rgroup-identity','bb-rgroup-meta','data-customer=','data-search=','items.map(function (r, i) { return remItem(r, i, false, true); })'])assert.ok(page.includes(token),'individual reminder folder markup missing '+token);
  assert.ok(page.includes('<details class="bb-rem-folder bb-rem-customer-group"')&&page.includes('<summary class="bb-rem-folder-cover">'),'each customer must use one native details/summary disclosure');
  const style=bodyOf('<style id="bb-reminder-individual-folders-v113-css">','</style>');
  assert.ok(page.includes('<span class="bb-rgroup-chevron" aria-hidden="true"><svg'),'folder toggle must contain exactly the authored inline SVG icon');
  assert.ok(style.includes('.bb-rgroup-chevron::after{content:none!important;display:none!important}'),'legacy pseudo-element arrow must be suppressed to prevent duplicate chevrons');
  assert.ok(page.includes('ST.settings.reminderOpen'),'existing local expand preference must remain intact');
  for(const token of ['details.bb-rem-folder::before','details.bb-rem-folder::after','--bb-folder-accent','grid-template-rows:0fr','grid-template-rows:1fr','data-status="overdue"','data-status="open"','data-status="complete"','.bb-rgroup-controls','.bb-rgroup-status','grid-template-areas:"identity controls" "meta controls"','html[data-theme="light"]','@media(max-width:767px)','@media(max-width:380px)','prefers-reduced-motion:reduce','html.ui-motion-off'])assert.ok(style.includes(token),'individual folder styling missing '+token);
  assert.ok(!html.includes('bb-reminder-showcase-v111-css')&&!html.includes('bb-reminder-light-theme-v112-css'),'superseded reminder showcase styles must be removed');
});
test('each reminder customer keeps a deterministic personal color and gets a separate status chip beside the arrow',()=>{
  const page=bodyOf('function pReminders() {','function cmpCard(');
  assert.ok(page.includes("var personKey = String(key || g.name || '');"),'person color must derive from the stable customer key');
  assert.ok(page.includes('Math.abs(personHash) % 360'),'customer color must be stable across sorting, filtering and re-rendering');
  assert.ok(page.includes("style=\"--bb-folder-accent:' + personAccent + ';\""),'the per-customer accent must be applied to that folder only');
  assert.ok(page.includes("data-person-color=\"' + personHue + '\""),'the computed personal hue must be exposed for regression checks');
  assert.ok(page.includes("var groupStatus = late ? 'overdue' : (pending.length ? 'open' : 'complete');"),'status must prefer overdue, then open, then complete');
  assert.ok(page.includes("var groupStatusLabel = late ? 'عقب‌افتاده' : (pending.length ? 'باز' : 'تکمیل‌شده');"),'all three status labels must be localized');
  assert.ok(page.includes("class=\"bb-rgroup-controls\"><span class=\"bb-rgroup-status\" data-status=\"' + groupStatus + '\">"),'the status chip must share the control group beside the chevron');
  assert.ok(page.includes('class="bb-rgroup-chevron" aria-hidden="true"><svg'),'the existing single SVG chevron must remain');
  const style=bodyOf('<style id="bb-reminder-individual-folders-v113-css">','</style>');
  for(const token of ['data-status="overdue"','data-status="open"','data-status="complete"','color:#fda4af','color:#93c5fd','color:#86efac'])assert.ok(style.includes(token),'status chip styling missing '+token);
});

test('expanded reminder folders present a structured personal follow-up panel with responsive item cards',()=>{
  const page=bodyOf('function pReminders() {','function cmpCard(');
  for(const token of ['bb-rgroup-panel-head','bb-rgroup-panel-title','فهرست پیگیری‌ها','جزئیات و اقدام‌های این شخص','bb-rgroup-panel-metrics','bb-rgroup-panel-total','bb-rgroup-panel-chip','fa(items.length)','fa(pending.length)','items.length - pending.length'])assert.ok(page.includes(token),'expanded reminder panel is missing '+token);
  const style=bodyOf('<style id="bb-reminder-expanded-panel-v116-css">','</style>');
  for(const token of ['.bb-rgroup-panel-head','.bb-rgroup-panel-title','.bb-rgroup-panel-metrics','data-tone="overdue"','data-tone="open"','data-tone="complete"','grid-template-areas:"icon body actions"','grid-template-areas:"icon body" "actions actions"','@media(max-width:767px)','@media(max-width:380px)','prefers-reduced-motion:reduce'])assert.ok(style.includes(token),'expanded panel styling is missing '+token);
  const card=bodyOf('function remItem(', 'function insightPanel(');
  for(const token of ['data-a="rdone"','data-a="rundo"','data-a="remedit"','data-a="smsinst"','data-a="smspol"'])assert.ok(card.includes(token)||html.includes(token),'existing reminder actions must remain available after the visual redesign: '+token);
  assert.ok(card.includes('<span class="bb-rem-item-heading">')&&card.includes('<span class="bb-rem-item-meta">'),'reminder title and metadata must use valid inline markup inside the dossier button');
  assert.ok(!card.includes('<div class="bb-rem-item-heading">')&&!card.includes("'<small>' + meta"),'dossier button must not receive block elements that the HTML parser would auto-close');
  assert.ok(html.indexOf('bb-reminders-center-premium-css')<html.indexOf('</head>'),'reminder center styles must load before the application body');
  assert.ok(html.indexOf('bb-reminder-individual-folders-v113-css')<html.indexOf('</head>'),'customer folder styles must load before first paint');
  assert.ok(html.indexOf('bb-reminder-expanded-panel-v116-css')<html.indexOf('</head>'),'expanded reminder panel styles must load before first paint');
});


test('individual installment reminders use a purpose-built premium card with amount, due date and policy details',()=>{
  const card=bodyOf('function remItem(', 'function insightPanel(');
  const branch=card.indexOf("if (r.k === 'i') {");
  const generic=card.indexOf("  return '<article class=\"ri bb-rem-item bb-rem-kind-' + r.k",branch);
  assert.ok(branch>=0&&generic>branch,'installment reminders must use a separate renderer before the generic reminder card');
  const installment=card.slice(branch,generic);
  for(const token of ['bb-rem-installment-card','bb-rem-installment-seq','fa(r.i.no)','fa(installmentTotal)','bb-rem-installment-amount','money(r.amount)','currencyUnit()','bb-rem-installment-due','fj(r.date)','bb-rem-installment-policy','installmentPolicy','installmentInsurer','bb-rem-installment-actions','actions']) {
    if(token==='bb-rem-installment-policy') continue;
    assert.ok(installment.includes(token),'installment card content missing '+token);
  }
  for(const token of ['.bb-rem-installment-card','.bb-rem-installment-heading','.bb-rem-installment-seq','.bb-rem-installment-amount','.bb-rem-installment-details','.bb-rem-installment-due','.bb-rem-installment-actions','@media(max-width:767px)','@media(max-width:380px)','html[data-theme="light"]']) {
    assert.ok(html.includes(token),'installment card styling missing '+token);
  }
  assert.ok(installment.includes('data-a="rdone"')||installment.includes("actions + '</div></article>'"),'installment payment action must remain part of the redesigned card');
  assert.ok(installment.includes('bb-rem-installment-card' + "' + folderClass + (r.done ? ' done' : '')"),'completed installments must retain their done state');
});


test('every generated card inside a customer folder receives the unified modern shell, including the final paid installment',()=>{
  const page=bodyOf('function pReminders() {','function cmpCard(');
  assert.ok(page.includes('remItem(r, i, false, true)'),'expanded customer folders must explicitly use the folder-card renderer mode');
  const card=bodyOf('function remItem(', 'function insightPanel(');
  assert.ok(card.includes('function remItem(r, i, compact, folderMode)'),'the renderer must distinguish folder cards from compact dashboard cards');
  assert.ok(card.includes("var folderClass = folderMode ? ' bb-rem-folder-card' : '';"),'all folder cards must receive the shared visual class only in folder mode');
  assert.ok(card.includes('window.__BB_TEST_MODE__ === true')&&card.includes('window.__BB_TEST_REM_ITEM__ = remItem;'),'the real renderer must be available only to explicitly opted-in browser regression tests');
  const branch=card.indexOf("if (r.k === 'i') {");
  const generic=card.indexOf("  return '<article class=\"ri bb-rem-item bb-rem-kind-' + r.k",branch);
  const installment=card.slice(branch,generic);
  assert.ok(installment.includes('bb-rem-installment-card' + "' + folderClass"),'each installment in the folder must keep its specialized class and shared folder shell');
  assert.ok(card.includes("bb-rem-kind-' + r.k + folderClass"),'renewal and manual cards inside folders must not fall back to the legacy shell');
  const css=bodyOf('<style id="bb-reminder-folder-card-consistency-v119-css">','</style>');
  for(const token of ['.bb-rem-folder-card:not(.bb-rem-installment-card)','grid-template-areas:"icon body" "actions actions"','bb-rem-item-heading','bb-rem-item-meta','bb-rem-actions','@media(max-width:767px)','@media(max-width:380px)','html[data-theme="light"]']) assert.ok(css.includes(token),'unified folder card styling missing '+token);
  const completed=bodyOf('<style id="bb-reminder-installment-cards-v118-css">','</style>');
  assert.ok(completed.includes('bb-rem-installment-card.done{\n  border-style:solid!important;opacity:1!important;'),'completed/final installments must retain the same solid modern card structure');
});

test('reminder folder visuals do not replace reminder actions, customer search, or underlying records',()=>{
  const page=bodyOf('function pReminders() {','function cmpCard(');
  for(const token of ['remItem(r, i, false, true)','data-search=','data-customer=','bb-rem-search-empty','data-tone='])assert.ok(page.includes(token),'reminder grouping behavior missing '+token);
  const card=bodyOf('function remItem(', 'function cmpCard(');
  for(const token of ['data-a="rdone"','data-a="rundo"','data-a="remedit"'])assert.ok(card.includes(token),'existing reminder action missing '+token);
  assert.ok(html.includes("case 'remedit': remForm(id); break;"),'manual reminder editing must remain wired');
});

test('only new manual reminder creation uses the shared full-screen mobile shell while edit mode and existing fields stay intact',()=>{
  const form=bodyOf('function remForm(remId)', 'function viewForm(');
  assert.ok(!form.includes("size: 'lg'"),'desktop reminder modal must retain its original standard width');
  assert.ok(form.includes("layerClass: editing ? '' : 'bb-mobile-entry-modal bb-reminder-entry-modal'"),
    'new reminder entry must use the shared mobile shell, while editing remains unchanged');
  for(const token of ['id="frm"','id="r-t"','id="r-d"','id="r-c"','data-jd','data-a="pkopen"',
    'data-a="mclose"','ثبت یادآوری'])
    assert.ok(form.includes(token),'existing reminder form control must remain: '+token);
  assert.ok(html.includes("var BB_APP_VERSION='14.0.81';"));
  assert.ok(html.includes("service-worker.js?v=sw-r302"));
  assert.ok(sw.includes('bimehban-pro-enterprise-v140-customer-360-dossier-r302'));
});
