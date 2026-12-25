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
  assert.ok(sw.includes('bimehban-pro-enterprise-v110-reminder-folder-cascade-fix'),'service worker cache must be bumped for the new reminder workspace');
});


test('final reminder surface explicitly styles all customer summary text in dark mode and keeps the details list readable',()=>{
  const style=bodyOf('<style id="bb-final-ui-polish-v94-css">','</style>');
  for(const token of ['html[data-theme="dark"] #app .bb-reminders-page .bb-rem-customer-group .bb-rgroup-person>b','html[data-theme="dark"] #app .bb-reminders-page .bb-rem-customer-group .bb-rphone','html[data-theme="dark"] #app .bb-reminders-page .bb-rem-item .bb-rem-copy','bb-rem-group-late','bb-rem-group-next']) assert.ok(style.includes(token),'dark reminder presentation missing '+token);
});

test('reminder customer cards use a true folder layout and final CSS wins over legacy reminder layers',()=>{
  const page=bodyOf('function pReminders() {','function cmpCard(');
  assert.ok(page.includes('data-tone=')&&page.includes("(late ? 'urgent' : (pending.length ? 'active' : 'complete'))"),'each customer folder must receive a visual-only status tone');
  assert.ok(page.includes('bb-rgroup-identity')&&page.includes('bb-rgroup-meta'),'folder summary must have intentional identity and metadata regions');
  const style=bodyOf('<style id="bb-reminder-folder-cascade-v110-css">','</style>');
  for(const token of ['details.bb-rem-customer-group::before','details.bb-rem-customer-group::after','content:"پرونده"','grid-template-areas:"identity meta toggle"!important','data-tone="urgent"','data-tone="active"','data-tone="complete"','@media(max-width:767px)','@media(max-width:380px)','prefers-reduced-motion:reduce'])assert.ok(style.includes(token),'v110 final folder treatment missing '+token);
  assert.ok(html.indexOf('bb-reminder-folder-cascade-v110-css')>html.indexOf('bb-customer-glass-v105-css'),'reminder folder override must be placed after all older embedded styles');
  assert.ok(!html.includes('bb-reminder-folder-cards-v109-css'),'superseded v109 head style must be removed to avoid duplicate rules');
});
