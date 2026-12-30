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

test('installments page is a collection workspace with four live financial indicators',()=>{
  const page=bodyOf('function pInstallments() {','/* ---------- قالب‌های داشبورد ---------- */');
  for(const token of ['bb-installments-page','bb-inst-hero','bb-inst-kpis','bb-inst-kpi balance','bb-inst-kpi overdue','bb-inst-kpi upcoming','bb-inst-kpi received','totals.open','totals.overdue','totals.today','totals.next7','totals.paid']) {
    assert.ok(page.includes(token),'missing installments workspace element '+token);
  }
  assert.ok(page.includes('bb-inst-progress')&&page.includes('bb-inst-policy-summary'),'policy payment progress and financial totals must be visible');
  assert.ok(page.includes('<details class="bb-inst-customer-card"')&&page.includes('<summary class="bb-inst-customer-head">'),'customer cards must start as collapsible accordions');
  assert.ok(page.includes('bb-inst-summary-stats')&&page.includes('bb-inst-customer-expand'),'customer identity and balances must stay visible while installment rows are collapsed');
});

test('installment filters separate overdue, due today, upcoming, unpaid and paid items using actual Jalali dates',()=>{
  const page=bodyOf('function pInstallments() {','/* ---------- قالب‌های داشبورد ---------- */');
  for(const token of ["st === 'overdue'","st === 'today'","st === 'soon'","st === 'paid'","f === 'open'","f === 'over'","f === 'today'","f === 'soon'","f === 'done'"]) {
    assert.ok(page.includes(token),'missing installment date/status rule '+token);
  }
  assert.ok(page.includes("i.due < T")&&page.includes("i.due === T")&&page.includes("diff(T, i.due) <= 7"),'date boundaries must use due dates and the next seven days');
});

test('installments search covers customer and policy metadata and sorting is functional',()=>{
  const page=bodyOf('function installmentSearchApply(', '/* ---------- قالب‌های داشبورد ---------- */');
  assert.ok(page.includes('data-inst-search')&&page.includes('norm(value ||'), 'search must normalize the query and search metadata');
  assert.ok(page.includes('data-inst-sort')&&page.includes('ui.instSort'),'sort selection must persist across a page render');
  assert.ok(html.includes("if (el.hasAttribute('data-inst-search')) installmentSearchApply(el.value);"));
  assert.ok(html.includes("target.hasAttribute('data-inst-sort')"),'sort selector change must be wired');
  assert.ok(html.includes("case 'instsearchclear'"),'clear search action must be wired');
  for(const token of ["sort === 'due'","sort === 'amount'","sort === 'customer'"]) assert.ok(page.includes(token),'missing sort mode '+token);
});

test('payment and SMS actions continue to use existing installment workflows without changing policy records in the page renderer',()=>{
  const page=bodyOf('function pInstallments() {','/* ---------- قالب‌های داشبورد ---------- */');
  assert.ok(page.includes('data-a="instpay"')&&page.includes('data-a="smsinst"'),'payment and installment SMS actions must remain');
  assert.ok(html.includes("case 'instpay': setDone('i', el.getAttribute('data-iid'), el.getAttribute('data-pid'), true); break;"));
  assert.ok(html.includes("case 'smsinst': { var p2 = pol(el.getAttribute('data-pid')); if (p2) openSms(p2.customerId, p2.id, el.getAttribute('data-iid')); break; }"));
  for(const forbidden of ['commit(','localStorage','localStorage.setItem','D().policies.push','delete p.','save()']) {
    assert.ok(!page.includes(forbidden),'installments view must remain read-only and not mutate source records: '+forbidden);
  }
  assert.ok(page.includes('p.installments.filter')&&page.includes('D().policies.filter'),'installment values must come from the existing policy/installment records');
});

test('installment KPI and customer balances are readable in words and customer initials are colorful',()=>{
  const page=bodyOf('function pInstallments() {','/* ---------- قالب‌های داشبورد ---------- */');
  for(const token of ['amountWords(displayAmount(totals.open))','amountWords(displayAmount(totals.overdue))','amountWords(displayAmount(totals.today+totals.next7))','amountWords(displayAmount(totals.paid))','bb-inst-summary-words','amountWords(displayAmount(g.remaining))','amountWords(displayAmount(g.late))','esc(initial)'])assert.ok(page.includes(token),'installment amount/identity UI missing '+token);
  const style=bodyOf('<style id="bb-reminders-installments-claims-phase3-css">','</style>');
  for(const token of ['.bb-inst-kpi:before','height:6px','.bb-inst-avatar','html[data-theme="dark"] #app .bb-inst-customer-card','.bb-inst-kpi-words','@media(max-width:380px)'])assert.ok(style.includes(token),'installment premium styling missing '+token);
});

test('installments workspace has responsive mobile styling and an updated PWA cache',()=>{
  for(const token of ['bb-installments-page','bb-inst-hero','bb-inst-kpis','bb-inst-customer-grid','bb-installments-accordion-css','bb-inst-summary-stats','bb-inst-row','@media(max-width:767px)','@media(max-width:380px)','prefers-reduced-motion:reduce']) {
    assert.ok(html.includes(token),'missing responsive installments style '+token);
  }
  assert.ok(sw.includes('bimehban-pro-enterprise-v140-customer-360-dossier-r298'),'service worker cache must be bumped for the new installments workspace');
});

test('installment customer accordions use premium identity and separated financial tiles in both themes',()=>{
  const style=bodyOf('<style id="bb-installments-customer-cards-premium-css">','</style>');
  for(const token of [
    '#app .bb-inst-customer-card::before',
    '#app .bb-inst-customer-card[open]',
    'grid-template-columns:minmax(0,1.12fr) repeat(3,minmax(78px,.72fr)) 28px!important',
    '#app .bb-inst-customer-identity',
    'width:50px!important;height:50px!important',
    '#app .bb-inst-summary-stats>span:nth-child(1)',
    '#app .bb-inst-summary-stats>span:nth-child(2)',
    '#app .bb-inst-summary-stats>span:nth-child(3)',
    'background:linear-gradient(145deg,rgba(var(--bb-inst-stat-rgb),.115),var(--sf2) 82%)',
    'html[data-theme="light"] #app .bb-inst-customer-card',
    '@media(max-width:767px)',
    'grid-template-columns:repeat(3,minmax(0,1fr))!important',
    '@media(max-width:380px)',
    'grid-template-columns:repeat(2,minmax(0,1fr))!important',
    'prefers-reduced-motion:reduce'
  ]) assert.ok(style.includes(token),'missing premium installment customer-card treatment '+token);
  assert.ok(html.includes('var BB_APP_VERSION=\'14.0.77\';'));
  assert.ok(html.includes('service-worker.js?v=sw-r298'));
  assert.ok(sw.includes('bimehban-pro-enterprise-v140-customer-360-dossier-r298'));
});

test('desktop installment customer financial summary tiles share the same height without changing the mobile layout',()=>{
  const style=bodyOf('<style id="bb-installments-customer-cards-premium-css">','</style>');
  const desktopStart=style.indexOf('@media(min-width:768px){');
  const mobileStart=style.indexOf('@media(max-width:767px){',desktopStart);
  assert.ok(desktopStart>=0&&mobileStart>desktopStart,'desktop-only height rule must precede mobile overrides');
  const desktopCss=style.slice(desktopStart,mobileStart);
  assert.ok(desktopCss.includes('#app .bb-inst-summary-stats>span{'));
  assert.ok(desktopCss.includes('align-self:stretch!important'));
  assert.ok(desktopCss.includes('height:100%!important'));
  assert.ok(desktopCss.includes('min-height:76px!important'));
  assert.ok(desktopCss.includes('box-sizing:border-box!important'));
  const mobileCss=style.slice(mobileStart);
  assert.ok(mobileCss.includes('grid-template-columns:repeat(3,minmax(0,1fr))!important'));
  assert.ok(mobileCss.includes('@media(max-width:380px)'));
  assert.ok(html.includes("var BB_APP_VERSION='14.0.77';"));
  assert.ok(html.includes("service-worker.js?v=sw-r298"));
  assert.ok(sw.includes('bimehban-pro-enterprise-v140-customer-360-dossier-r298'));
});
