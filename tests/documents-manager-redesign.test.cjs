'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../docs/index.html'),'utf8');
const sw=fs.readFileSync(path.join(__dirname,'../docs/service-worker.js'),'utf8');

test('document manager uses premium grouped field editor while preserving edit bindings',()=>{
  assert.ok(html.includes('bb-doc-item-modern'),'modern document item cards must be used');
  for(const token of ['data-doc="label"','data-doc="kind"','data-doc="note"','data-docreq','data-a="dup"','data-a="ddn"','data-a="ddel"']) assert.ok(html.includes(token),'preserve document binding/action '+token);
  for(const token of ['bb-doc-input-shell','bb-doc-select-shell','bb-doc-required-switch','bb-doc-note-shell','bb-doc-switch']) assert.ok(html.includes(token),'missing premium field '+token);
});
test('document manager fields stay responsive and support active theme surfaces',()=>{
  assert.ok(html.includes('bb-docs-management-fields-premium'),'premium document stylesheet must load');
  assert.ok(html.includes('@media(max-width:767px)'),'phone layout must exist');
  assert.ok(html.includes('@media(max-width:370px)'),'narrow phone layout must exist');
  assert.ok(html.includes('background:var(--sf2)'),'fields must use active theme surfaces');
  assert.ok(sw.includes('bimehban-pro-enterprise-v140-customer-360-dossier-r294'),'PWA cache must refresh');
});

test('mobile document manager action buttons stack full width with readable centered labels',()=>{
  const styleStart=html.indexOf('<style id="bb-docs-manager-redesign">');
  const mobileStart=html.indexOf('@media(max-width:767px){',styleStart);
  const mobileEnd=html.indexOf('\n}\n</style>',mobileStart);
  assert.ok(styleStart>=0&&mobileStart>styleStart&&mobileEnd>mobileStart,'document manager phone stylesheet must be present');
  const mobileCss=html.slice(mobileStart,mobileEnd);
  assert.ok(mobileCss.includes('.bb-doc-addbar{display:grid;grid-template-columns:minmax(0,1fr);align-items:stretch;gap:8px}'));
  assert.ok(mobileCss.includes('.bb-doc-addbar .btn{width:100%;min-width:0;min-height:40px;flex:none;justify-content:center;padding-inline:12px;white-space:normal;text-align:center;line-height:1.55}'));
  assert.ok(mobileCss.includes('.bb-doc-addbar .btn svg{flex:none}'));
  assert.ok(html.includes('data-a="dmerge"')&&html.includes('افزودن موارد پیشنهادی'));
  assert.ok(html.includes('data-a="dreset"')&&html.includes('جایگزینی کامل فهرست'));
});
