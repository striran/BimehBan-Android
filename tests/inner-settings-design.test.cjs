'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '../docs/index.html'), 'utf8');
const sw = fs.readFileSync(path.join(__dirname, '../docs/service-worker.js'), 'utf8');

test('all five settings categories retain their dedicated navigation and content renderer', () => {
  for (const id of ['companies', 'appearance', 'messages', 'profile', 'backup']) {
    assert.ok(html.includes("id:'" + id + "'"), 'missing settings category: ' + id);
  }
  assert.ok(html.includes('data-a="bbsettingscat"'));
  assert.ok(html.includes('data-category='));
  assert.ok(html.includes('bb-settings-workspace'));
});

test('settings inner panels are visually refreshed without replacing existing controls or actions', () => {
  assert.ok(html.includes("bbDeepSettingsBase=pSettings"));
  assert.ok(html.includes("bb-settings-panel-head"));
  assert.ok(html.includes("bb-control-tile"));
  assert.ok(html.includes("bb-brand-tile"));
  assert.ok(html.includes("bb-inner-settings-polish"));
  assert.ok(html.includes("bb-settings-original .bb-settings-panel"));
  assert.ok(html.includes("data-settings-card"));
  assert.ok(html.includes("settingsCollapsed"));
  assert.ok(html.includes("prefers-reduced-motion"));
});

test('the inner settings refresh is responsive and updates the app shell cache', () => {
  assert.ok(html.includes('@media(max-width:767px)'));
  assert.ok(html.includes('@media(min-width:1100px)'));
  assert.ok(sw.includes('bimehban-pro-enterprise-v138-customer-cards-mobile-portrait-runtime-meta'));
});


test('diagnostic, export, backup and modal close actions have clear visual treatments',()=>{
  assert.ok(html.includes('bb-action-close-polish'),'global action/close polish stylesheet must exist');
  for(const token of [
    'v3diagnose','bdownload','bkdl','bbflexcsv','bbflexprint',
    '.mh>.ib','.dh2>.ib.x','.xdh>.ib'
  ])assert.ok(html.includes(token),'missing visual treatment token: '+token);
});

test('original button styling is restored while prior diagnostic action polish remains', () => {
  assert.ok(!html.includes('bb-button-semantic-palette'), 'new semantic palette override must be removed');
  assert.ok(html.includes('.btn-p{background:linear-gradient(135deg,rgb(var(--g1)),rgb(var(--g2)))'), 'original primary button styling must remain');
  assert.ok(html.includes('.btn-d{background:linear-gradient(135deg,#e11d48,#f43f5e)'), 'original danger button styling must remain');
  assert.ok(html.includes('bb-action-close-polish'), 'previous diagnostic/download/close improvements must remain');
  assert.ok(sw.includes('bimehban-pro-enterprise-v138-customer-cards-mobile-portrait-runtime-meta'));
});

test('settings categories open into tone-matched nested section cards without duplicating existing controls', () => {
  assert.ok(html.includes('var bbSettingsNestedGroups={'));
  for (const id of ['companies', 'appearance', 'messages', 'profile', 'backup']) {
    assert.ok(html.includes(id + ':['), 'missing nested sections for ' + id);
  }
  for (const target of ["target:'s0'", "target:'s1'", "target:'s2'", "target:'s11'", "target:'s3'", "target:'s4'", "target:'s5'", "target:'s10'", "target:'s6'", "target:'s7x'", "target:'s7'", "target:'xset'"]) {
    assert.ok(html.includes(target), 'missing nested settings target ' + target);
  }
  assert.ok(html.includes('data-a="bbsettingssection"'));
  assert.ok(html.includes('data-a="bbsettingssectionback"'));
  assert.ok(html.includes('bb-settings-subgrid'));
  assert.ok(html.includes('bb-settings-nested-detail'));
  assert.ok(html.includes('bbNestedApply'));
  assert.ok(html.includes('bb-nested-panel'));
});

test('nested setting cards and their inner controls are responsive and support reduced motion', () => {
  assert.ok(html.includes('@media(hover:hover) and (pointer:fine)'));
  assert.ok(html.includes('var(--bb-tone)'));
  assert.ok(html.includes('@media(max-width:700px)'));
  assert.ok(html.includes('@media(max-width:420px)'));
  assert.ok(html.includes('prefers-reduced-motion:reduce'));
});

test('a selected subcategory opens its real settings controls directly without the redundant legacy header', () => {
  assert.ok(html.includes("target.classList.toggle('bb-nested-direct',isSelected)"));
  assert.ok(html.includes("target.classList.remove('is-collapsed')"));
  assert.ok(html.includes("legacyHead.removeAttribute('role')"));
  assert.ok(html.includes('bb-settings-panel.bb-nested-direct>.bb-settings-panel-head'));
  assert.ok(html.includes('display:none!important'));
  assert.ok(html.includes('bb-settings-view.bb-settings-deep-open'));
  assert.ok(html.includes('.bb-settings-live-intro'));
  assert.ok(html.includes('display:none!important'));
});

test('Appearance exposes six separately styled controls as direct cards', () => {
  for (const key of ['theme','accent','view-mode','currency','font-size','preview']) {
    assert.ok(html.includes("data-appearance-control"), 'appearance direct controls must be tagged');
    assert.ok(html.includes("'" + key + "'"), 'missing appearance control key ' + key);
  }
  assert.ok(html.includes('#s1.bb-nested-direct>.bb-preview-tile'));
  assert.ok(html.includes('#s1.bb-nested-direct{'));
  assert.ok(html.includes('bb-segment-control button.on'));
  assert.ok(html.includes('bb-color-control .sw.on'));
});

test('insurance types page uses a premium responsive card layout while preserving the original actions', () => {
  for (const token of ['bb-insurance-view','bb-insurance-hero','bb-insurance-kpis','bb-insurance-grid','bb-insurance-card','bb-insurance-metrics','bb-insurance-actions']) {
    assert.ok(html.includes(token), 'missing insurance design element: ' + token);
  }
  for (const action of ['dsel2','tfilter','tedit','tdel','tadd']) {
    assert.ok(html.includes('data-a="' + action + '"'), 'missing existing insurance action: ' + action);
  }
  assert.ok(html.includes('function pTypes()'));
  assert.ok(html.includes('D().types'));
  assert.ok(html.includes('D().policies'));
  assert.ok(html.includes('@media(max-width:760px)'));
  assert.ok(html.includes('prefers-reduced-motion:reduce'));
});

test('type create/edit modal is redesigned while retaining the existing type form hooks', () => {
  for (const token of ['bb-type-modal-redesign','bb-type-modal','bb-type-preview','bb-type-editor-grid','bb-type-custom-color','bb-type-selected-icon']) {
    assert.ok(html.includes(token), 'missing type modal design: ' + token);
  }
  for (const hook of ['id="ft"', 'id="t-n"', 'data-tn', 'id="iconQ"', 'data-in="iconq"', 'id="ig"', 'id="cs"', 'data-a="ipick"', 'data-a="cpick"', 'data-a="mclose"']) {
    assert.ok(html.includes(hook), 'existing type form hook was removed: ' + hook);
  }
  assert.ok(html.includes("layerClass: 'bb-type-modal'"));
  assert.ok(html.includes("k === 'typecolor'"));
  assert.ok(html.includes('function onSubmit(e)'));
  assert.ok(html.includes("f.id === 'ft'"));
  assert.ok(html.includes('guardForm(\'ft\''));
  assert.ok(html.includes('@media(max-width:700px)'));
  assert.ok(html.includes('prefers-reduced-motion:reduce'));
});
