'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '../docs/index.html'), 'utf8');
const sw = fs.readFileSync(path.join(__dirname, '../docs/service-worker.js'), 'utf8');

function bodyOf(name, next) {
  const start = html.indexOf('function ' + name + '(');
  assert.notEqual(start, -1, 'missing function ' + name);
  const end = html.indexOf('function ' + next + '(', start + 10);
  assert.notEqual(end, -1, 'missing next function ' + next);
  return html.slice(start, end);
}

test('campaign manager has full page, live filters and all four card actions', () => {
  for (const token of ['bb-campaign-page','bb-cmp-hero','bb-cmp-kpis','bb-cmp-filter-panel','data-cmp-q','data-cmp-filter="brand"','data-cmp-filter="kind"','data-cmp-filter="sort"','bb-cmp-grid']) {
    assert.ok(html.includes(token), 'missing campaign page element: ' + token);
  }
  for (const action of ['kdetail','kedit','kduplicate','kdel']) {
    assert.ok(html.includes('data-a="' + action + '"'), 'missing campaign action ' + action);
  }
  assert.ok(html.includes('function cmpSearchApply()'));
  assert.ok(bodyOf('cmpSearchApply', 'pCampaigns').includes("card.style.display = match ? '' : 'none'"),'search must explicitly hide non-matching campaign cards');
});

test('campaign create/edit is a four-stage wizard and retains the existing form field hooks', () => {
  for (const token of ['bb-cmp-wizard-head','data-cmp-step="1"','data-cmp-step="2"','data-cmp-step="3"','data-cmp-step="4"','bbCmpWizardProgress','bb-cmp-review','bb-cmp-advanced']) {
    assert.ok(html.includes(token), 'missing wizard section: ' + token);
  }
  for (const hook of ['id="fcm"','id="k-t"','id="k-b"','id="k-s"','id="k-e"','id="k-m"','id="k-g"','id="k-r"','id="k-v"','id="k-man"','id="k-n"','id="kPrev"']) {
    assert.ok(html.includes(hook), 'existing campaign field hook was removed: ' + hook);
  }
  for (const action of ['kstep-next','kstep-prev']) assert.ok(html.includes("case '" + action + "'"));
  assert.ok(html.includes('cmpForm=function(id,seed){oldCmp(id,seed);'));
});

test('campaign details lists qualifying policies using the same eligibility gates as the current calculator', () => {
  const calculator = bodyOf('cmpCalc', 'cmpBadge');
  assert.ok(calculator.includes("c.brand !== 'all' && cu.platform !== c.brand"));
  assert.ok(calculator.includes('!okIso(p.start) || p.start < c.start || p.start > c.end'));
  const detail = bodyOf('cmpDetails', 'agentName');
  assert.ok(detail.includes("c.brand !== 'all' && cu.platform !== c.brand"));
  assert.ok(detail.includes('!okIso(p.start) || p.start < c.start || p.start > c.end'));
  assert.ok(detail.includes('bb-cmp-policy-section'));
});

test('copying a campaign creates a draft and clears only the copied campaign claim/manual override', () => {
  const duplicate = bodyOf('duplicateCmp', 'cmpDetails');
  assert.ok(duplicate.includes('var seed = clone(c)'));
  assert.ok(duplicate.includes('seed.manual = null'));
  assert.ok(duplicate.includes('seed.claimed = false'));
  assert.ok(duplicate.includes('seed.claimedAt = null'));
  assert.ok(duplicate.includes('cmpForm(null, seed)'));
  assert.ok(!duplicate.includes('D().campaigns.push'));
});

test('campaign calculation and stored schema stay intact; PWA cache is updated', () => {
  const calculator = bodyOf('cmpCalc', 'cmpBadge');
  for (const token of ['D().policies.forEach','p.start < c.start || p.start > c.end','c.metric === \'premium\'','c.metric === \'commission\'','c.manual != null && c.manual !== \'\'','var goal = +c.goal || 0']) {
    assert.ok(calculator.includes(token), 'campaign calculation path changed: ' + token);
  }
  for (const token of ['title: kt','brand: f.brand.value','kind: ui.cmp.kind','start: ks','end: ke','metric: metric','goal: kg','reward: kr','rewardValue: parseMoney','manual: man','note: f.note.value']) {
    assert.ok(html.includes(token), 'campaign saved field mapping is missing: ' + token);
  }
  assert.ok(sw.includes('bimehban-pro-enterprise-v140-customer-360-dossier'));
});

test('customer, policy and campaign entry forms use the shared full-screen mobile shell without changing form behavior',()=>{
  const policy=bodyOf('polForm','iconGrid');
  assert.ok(policy.includes("layerClass: 'bb-mobile-entry-modal bb-policy-entry-modal'"));
  for(const token of ['id="fp"','id="p-c"','id="p-pr"','id="instRows"','ذخیره بیمه‌نامه'])
    assert.ok(policy.includes(token),'policy form hook must remain: '+token);
  const campaign=bodyOf('cmpForm','duplicateCmp');
  assert.ok(campaign.includes("layerClass: 'bb-cmp-modal bb-mobile-entry-modal'"));
  for(const token of ['id="fcm"','data-cmp-step="1"','data-cmp-step="4"','id="bbCmpPrev"','id="bbCmpNext"','id="bbCmpSave"'])
    assert.ok(campaign.includes(token),'campaign wizard hook must remain: '+token);
  assert.ok(html.includes("modal(html,{size:'lg',layerClass:'bb-customer-modal bb-mobile-entry-modal'});"));
  assert.ok(html.includes('id="fc" class="bb-customer-form"'));
  assert.ok(html.includes('bb-customer-form-footer'));
  assert.ok(html.includes('data-bb-customer-save'));
  const start=html.indexOf('<style id="bb-mobile-entry-modal-fullscreen-r1">'),end=html.indexOf('</style>',start);
  assert.ok(start>=0&&end>start,'shared mobile entry modal stylesheet must exist');
  const css=html.slice(start,end);
  for(const token of ['@media(max-width:767px)','height:100dvh!important','safe-area-inset-top','safe-area-inset-bottom',
    'flex:0 0 auto!important','overflow-y:auto!important','overscroll-behavior-y:contain','.mft>.btn','scroll-margin-block:14px'])
    assert.ok(css.includes(token),'mobile fullscreen behavior must include '+token);
  assert.ok(!css.includes('font-family:'),'shared modal shell must not replace the app font');
  assert.ok(!css.includes('.inp{'),'shared modal shell must not restyle input fields');
  assert.ok(html.includes("var BB_APP_VERSION='14.0.81';"));
  assert.ok(html.includes("service-worker.js?v=sw-r306"));
  assert.ok(sw.includes('bimehban-pro-enterprise-v140-customer-360-dossier-r303'));
});
