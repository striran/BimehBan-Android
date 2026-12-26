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

test('claims page is a premium workflow center with live case and financial indicators',()=>{
  const page=bodyOf('function pClaims() {','function xclaimCard(c)');
  for(const token of ['bb-claims-page','bb-claims-hero','bb-claims-kpis','bb-claims-kpi total','bb-claims-kpi active','bb-claims-kpi docs','bb-claims-kpi payout','stats.active','stats.incomplete','stats.awaitingAmount','stats.paid']) {
    assert.ok(page.includes(token),'missing claims center element '+token);
  }
  assert.ok(page.includes("['needsDocs','مدارک ناقص'")&&page.includes("['awaiting','در انتظار پرداخت'"),'derived document and awaiting-payment filters must be available');
  for(const status of ["['new','ثبت‌شده'","['review','در بررسی'","['expert','کارشناسی'","['approved','تأییدشده'","['paid','پرداخت‌شده'","['rejected','ردشده'"]) assert.ok(page.includes(status),'original claim status filter missing: '+status);
  assert.ok(page.includes("data-x=\"cf\""),'claim filters must remain wired through the original handler');
});

test('claims filters derive document completeness and outstanding approved amounts from existing records',()=>{
  const page=bodyOf('function pClaims() {','function xclaimCard(c)');
  assert.ok(page.includes('docsReceived(c) < XCHK.length'),'document completion must derive from the existing checklist');
  assert.ok(page.includes("c.status === 'approved' && balance(c) > 0"),'awaiting payment must require an approved claim with remaining estimated balance');
  assert.ok(page.includes("c.status !== 'paid' && c.status !== 'rejected'"),'active counts must exclude paid and rejected cases');
  assert.ok(page.includes("f === 'needsDocs'")&&page.includes("f === 'awaiting'"),'derived filters must be applied to the real claim list');
});

test('claim cards are collapsible and retain their original workflow, checklist, attachments and communication actions',()=>{
  const card=bodyOf('function xclaimCard(c) {','function claimSearchApply(');
  for(const token of ['<details class="bb-claim-card"','<summary class="bb-claim-summary"','bb-claim-financials','bb-claim-doc-grid','XCHK.map','xthumbs(fl)','data-xs="cst"','data-x="addimg"','data-x="claim"','data-x="delclaim"','data-a="open"','href="sms:']) {
    assert.ok(card.includes(token),'claim detail must include '+token);
  }
  assert.ok(card.includes("var balance = Math.max(0, estimated - alreadyPaid)"),'claim summary must show remaining amount without mutating source records');
  assert.ok(card.includes("var missing = XCHK.length - received"),'claim summary must indicate missing documents');
  assert.ok(card.includes("ic('cd',17)"),'claim details must include a visible expand/collapse indicator');
});

test('claim live search and sorting are wired without replacing the existing claim form or save schema',()=>{
  const search=bodyOf('function claimSearchApply(', 'function xpolOpts(');
  assert.ok(search.includes('data-claim-search')&&search.includes('norm(value ||'),'claim search must normalize and match customer/policy/claim metadata');
  assert.ok(search.includes("$('#app .bb-claim-card')"),'live search must inspect every matching claim card');
  const form=bodyOf('function xclaimForm(id)', '/* ---- app lock ---- */');
  for(const token of ['name="cid"','name="pid"','name="kind"','name="date"','name="est"','name="paid"','name="status"','name="desc"','name="chk"','data-x="claimsave"']) {
    assert.ok(form.includes(token),'original claim form field must remain: '+token);
  }
  for(const token of ["cid: g('cid').value","pid: g('pid').value","kind: g('kind').value","date: dateIso","est: parseMoney(g('est').value)","paid: parseMoney(g('paid').value)","status: g('status').value","desc: g('desc').value.trim()","chk: chk"]) {
    assert.ok(form.includes(token),'claim save must preserve its existing data model field: '+token);
  }
  assert.ok(html.includes("if (el.hasAttribute('data-claim-search')) claimSearchApply(el.value);"));
  assert.ok(html.includes("target.hasAttribute('data-claim-sort')"),'claim sorting select must be wired');
  assert.ok(html.includes("case 'claimsearchclear'"),'claim search reset action must remain available');
  assert.ok(html.includes("else if (ui.page === 'claims') xclaimForm();"),'mobile floating add action must open the claims form on the claims page');
});

test('claim updates and attachments continue through the existing save, sync and undo paths',()=>{
  assert.ok(html.includes("case 'claimsave': xclaimSave(id); break;"),'claim save action must remain connected to original save routine');
  assert.ok(html.includes("case 'addimg': XS.tg = { cid: t.getAttribute('data-cid'), claim: t.getAttribute('data-claim') || ''"),'claim photo attachments must keep their original collection target');
  assert.ok(html.includes("if (t.id === 'xfi') { var f = t.files; xaddFiles(f, XS.tg || {});"),'uploaded claim images must still use the existing attachment pipeline');
  assert.ok(html.includes("case 'delclaim':")&&html.includes("undo('پرونده حذف شد', snap)"),'claim deletion must retain its confirmation and undo flow');
  assert.ok(html.includes("if (cl) { cl.status = t.value; if (cl.status === 'paid' && !cl.paid) cl.paid = cl.est; commit(); render(); }"),'status changes must continue to commit through the shared data layer');
  assert.ok(html.includes('function xclaimSave(id)')&&html.includes('D().claims.push(o)'),'existing claim creation path must remain');
});

test('claims use customer initials, written financial balances and stronger dark-mode cards',()=>{
  const card=bodyOf('function xclaimCard(c) {','function claimSearchApply(');
  assert.ok(card.includes('bb-claim-avatar')&&card.includes('cu ? (Array.from(String(cu.name'),'claim card must show the customer initial');
  assert.ok(card.includes('bb-claim-amount-words')&&card.includes('amountWords(displayAmount(balance))'),'claim balance must be displayed in words');
  const page=bodyOf('function pClaims() {','function xclaimCard(c)');
  assert.ok(page.includes('amountWords(displayAmount(stats.awaitingAmount))'),'approved claim balance KPI must show amount in words');
  const style=bodyOf('<style id="bb-reminders-installments-claims-phase3-css">','</style>');
  for(const token of ['.bb-claims-kpi:before','height:6px','.bb-claim-avatar','html[data-theme="dark"] #app .bb-claim-card','.bb-claim-amount-words','min-height:132px'])assert.ok(style.includes(token),'claim premium styling missing '+token);
});

test('all four claim KPI cards use equal grid tracks in desktop and mobile',()=>{
  const equalSizing=bodyOf('<style id="bb-claims-kpi-equal-size-v99-css">','</style>');
  for(const token of ['grid-template-columns:repeat(4,minmax(0,1fr))','grid-auto-rows:minmax(140px,1fr)','align-items:stretch','width:100%','height:100%','@media(max-width:767px)','grid-template-columns:repeat(2,minmax(0,1fr))','@media(max-width:380px)']) {
    assert.ok(equalSizing.includes(token),'claim KPI cards must have matching dimensions: '+token);
  }
});

test('claims and installments workspaces are responsive and the PWA cache is updated',()=>{
  for(const token of ['bb-claims-center-premium-css','bb-claims-kpis','bb-claims-grid','bb-claim-summary','bb-collapsible-details-visibility-css','bb-claim-doc-grid','bb-installments-accordion-css','@media(max-width:767px)','@media(max-width:380px)','prefers-reduced-motion:reduce']) {
    assert.ok(html.includes(token),'missing responsive claims or installment design style '+token);
  }
  assert.ok(sw.includes('bimehban-pro-enterprise-v138-customer-cards-mobile-portrait-runtime-meta'),'service worker cache must be bumped for the new claims center');
});
