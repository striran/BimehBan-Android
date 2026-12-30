'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'..');
const html=fs.readFileSync(path.join(root,'docs/index.html'),'utf8');
const serviceWorker=fs.readFileSync(path.join(root,'docs/service-worker.js'),'utf8');
const center=fs.readFileSync(path.join(root,'docs/ai-health-center.js'),'utf8');
const settings=fs.readFileSync(path.join(root,'docs/ai-center-settings.js'),'utf8');

test('dedicated AI Center settings card is loaded and available offline',()=>{
  assert.ok(html.includes('ai-health-center.js?v=ui-5'),'AI Center runtime must load before its settings extension');
  assert.ok(html.includes('ai-center-settings.js?v=1'),'settings extension must load in the app');
  assert.ok(serviceWorker.includes('ai-center-settings.js?v=1'),'settings extension must be included in the offline app shell');
  assert.ok(serviceWorker.includes('dossier-r302'),'service worker cache must be bumped for the new app shell');
});

test('settings card is inserted only into the premium settings home and opens the existing AI Center',()=>{
  assert.ok(settings.includes('.bb-settings-view.bb-settings-home'));
  assert.ok(settings.includes('.bb-settings-grid'));
  assert.ok(settings.includes('data-a="bbaiopen"'));
  assert.ok(settings.includes('window.BBAIHealthCenter.open()'));
  assert.ok(settings.includes('bb-settings-category'),'card must reuse the existing premium settings card design');
  assert.ok(settings.includes('bb-ai-center-settings-card'),'card insertion must be idempotent');
  assert.ok(settings.includes('پایش عملکرد، عیب‌یابی'),'settings card must advertise integrated monitoring');
});

test('AI Center composer keeps title input styled and does not auto-open the mobile keyboard',()=>{
  assert.ok(center.includes('#bb-ai-title{display:block;box-sizing:border-box;width:100%'));
  assert.ok(center.includes('#bb-ai-title:focus{border-color:rgba(45,212,191,.65)'));
  const openStart=center.indexOf('function openPanel()');
  const openEnd=center.indexOf('function closePanel()',openStart);
  assert.ok(openStart>=0&&openEnd>openStart);
  const openPanel=center.slice(openStart,openEnd);
  assert.ok(!openPanel.includes('.focus('),'opening AI Center must not focus the request textarea');
  assert.ok(center.includes("activeTab = tab;"));
  assert.ok(!center.includes("if (activeTab === 'chat') { var input = root.querySelector('#bb-ai-input'); if (input) input.focus(); }"),
    'switching back to chat must not open the mobile keyboard automatically');
});
test('AI Center UI accurately distinguishes active analysis from unfinished code execution',()=>{
  assert.ok(center.includes('موتور تحلیل متصل است'));
  assert.ok(center.includes('اجرای خودکار اصلاحات هنوز فعال نشده است'));
  assert.ok(center.includes('getStatus:function()'),'settings card can read a non-sensitive local status snapshot');
  assert.ok(center.includes('data-bb-ai-tab="diagnostics"'),'AI Center must expose the integrated diagnostics tab');
  assert.ok(center.includes('data-bb-ai-tab="findings"'),'AI Center must expose the findings inbox tab');
  assert.ok(center.includes('id="bb-ai-title"'),'request title must be optional and editable');
  assert.ok(center.includes('id="bb-ai-folder"'),'new requests must support folder assignment');
  assert.ok(center.includes('data-bb-ai-create-folder'),'users must be able to create request folders');
  assert.ok(center.includes('BBPerfDiag.mount(mount)'),'AI Center must mount the existing diagnostics panel on demand');
  assert.ok(center.includes('refreshHistory:refreshHistory'));
  assert.ok(!center.includes('هوش مصنوعی هنوز به این بخش متصل نشده است'));
});
