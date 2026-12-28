'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const html=fs.readFileSync(path.join(__dirname,'../docs/index.html'),'utf8');
const sw=fs.readFileSync(path.join(__dirname,'../docs/service-worker.js'),'utf8');
function section(startToken,endToken){
  const start=html.indexOf(startToken),end=html.indexOf(endToken,start+startToken.length);
  assert.ok(start>=0&&end>start,'missing source section '+startToken);
  return html.slice(start,end);
}

test('mobile performance overrides are isolated to phones and retain the original card design',()=>{
  const start=html.indexOf('<style id="bb-mobile-performance-r17">');
  const end=html.indexOf('</style>',start);
  assert.ok(start>=0&&end>start,'r17 mobile performance stylesheet must exist');
  const css=html.slice(start,end);
  assert.match(css,/@media\(max-width:767px\)/,'all visual overrides must be phone-only');
  for(const token of [
    '.grain{display:none!important}',
    '.bgfx .blob{animation:none!important;filter:blur(58px)!important',
    'backdrop-filter:blur(7px) saturate(1.45)!important',
    'backdrop-filter:blur(11px) saturate(1.7)!important',
    '#dwr .bb-customer-drawer .dstat>.dsc',
    '#dwr .bb-policy-card',
    '#app .bb-customer-card'
  ])assert.ok(css.includes(token),'missing scoped phone optimization '+token);
  for(const visualToken of ['background:','border:','border-radius:','box-shadow:','color:']){
    assert.ok(!new RegExp('(?:^|[;{}])\\s*'+visualToken.replace(':','\\s*:')).test(css),
      'r17 must not redefine the original '+visualToken+' design tokens');
  }
  assert.ok(html.indexOf('</head>')>end,'performance stylesheet must load before the app UI renders');
});

test('phone-only effects are disabled on mobile while desktop keeps the original glass and motion',()=>{
  const css=html.slice(html.indexOf('<style id="bb-mobile-performance-r17">'),html.indexOf('</style>',html.indexOf('<style id="bb-mobile-performance-r17">')));
  assert.ok(css.startsWith('<style id="bb-mobile-performance-r17">'));
  assert.ok(css.includes('@media(max-width:767px)'));
  assert.ok(!css.includes('@media(min-width'),'the patch must not add a desktop override');
  assert.match(html,/\.b1\{[^}]*animation:dr1/,'the desktop animated glow source must remain unchanged');
  assert.match(html,/\.grain\{position:fixed;inset:0;z-index:998/,'the desktop grain layer must remain available');
});

test('shared customer and policy indexes preserve strict IDs, the first duplicate match and policy order',()=>{
  const start=html.indexOf('function bbIndexKey(value)');
  const end=html.indexOf('function bbDataIndexes()',start);
  assert.ok(start>=0&&end>start,'shared data index builder must exist');
  const source=html.slice(start,end);
  const api=vm.runInNewContext('(function(){'+source+';return {bbIndexKey,bbBuildDataIndexes};})()');
  const data={
    customers:[{id:'c1',name:'اول'},{id:'c1',name:'تکراری'},{id:1,name:'عدد'}],
    policies:[
      {id:'p1',customerId:'c1',number:'اول'},
      {id:'p2',customerId:'c2',number:'دوم'},
      {id:'p3',customerId:'c1',number:'سوم'},
      {id:'p1',customerId:'c2',number:'تکراری'}
    ],
    types:[{id:'t1',name:'اول'},{id:'t1',name:'تکراری'}]
  };
  const index=api.bbBuildDataIndexes(data);
  assert.equal(index.customersById[api.bbIndexKey('c1')].name,'اول',
    'customer lookup must preserve the prior filter()[0] behavior for duplicate identifiers');
  assert.equal(index.customersById[api.bbIndexKey(1)].name,'عدد',
    'numeric and string identifiers must remain distinct');
  assert.equal(index.policiesById[api.bbIndexKey('p1')].number,'اول',
    'policy lookup must preserve the first matching identifier');
  assert.equal(index.typesById[api.bbIndexKey('t1')].name,'اول');
  assert.deepEqual(Array.from(index.policiesByCustomer[api.bbIndexKey('c1')],x=>x.id),['p1','p3'],
    'per-customer policy results must keep source ordering and strict customer ownership');
  assert.deepEqual(Array.from(index.policiesByCustomer[api.bbIndexKey('c2')],x=>x.id),['p2','p1']);
});

test('render-scoped indexes and aggregate stats are invalidated on save and rebuilt on route render',()=>{
  const save=section('function save() {','function commit()');
  assert.ok(save.includes('bbInvalidateRenderCaches()'),'saving updated records must invalidate customer/policy indexes and totals');
  const invalidate=section('function bbInvalidateRenderCaches()', 'function bbSavedStateSizeKB()');
  assert.ok(invalidate.includes('bbDataIndexCache=null')&&invalidate.includes('bbStatsCache=null'));
  const render=section('function render() {','function apply() {');
  assert.ok(render.includes('bbInvalidateRenderCaches();'),'route/page rendering must refresh the temporary indexes');
  const stats=section('function stats() {','function dl(date) {');
  assert.ok(stats.includes('if(bbStatsCache)return bbStatsCache;')&&stats.includes('bbStatsCache={')&&stats.includes('return bbStatsCache;'),
    'navigation and dashboard must reuse one statistics calculation per render');
  for(const fn of ['function cust(id)','function typ(id)','function pol(id)','function polsOf(cid)']){
    assert.ok(html.includes(fn),'shared indexed lookup must remain available: '+fn);
  }
  assert.ok(html.includes('function polsOf(cid) { var rows=bbDataIndexes().policiesByCustomer[bbIndexKey(cid)];return rows?rows.slice():[];'),
    'polsOf must return an independent array so callers cannot mutate the cached index');
});

test('stored state size is measured during save, not serialized again for every navigation render',()=>{
  const save=section('function save() {','function commit()');
  const navs=section('function navs() {','function fab()');
  const settings=section('function pSettings() {','function phoneLayout()');
  assert.ok(save.includes('var snapshot=JSON.stringify(ST)')&&save.includes('bbStateFootprintCache='),
    'the exact durable snapshot size must be cached when saving');
  assert.ok(navs.includes('bbSavedStateSizeKB()')&&!navs.includes('JSON.stringify(ST)'),
    'navigation must not serialize all customer and attachment records while rendering');
  assert.ok(settings.includes('bbSavedStateSizeKB()')&&!settings.includes('JSON.stringify(ST)'),
    'Settings summary must reuse the saved snapshot size');
  assert.ok(html.includes('if(JSON.stringify(ST).length>4200000)'),
    'the real file-import size safety limit must continue checking the live unsaved data');
});

test('the phone scroll handler only toggles the sticky state when it crosses the threshold',()=>{
  const start=html.indexOf('var topHeader=document.getElementById(\'top\')');
  const end=html.indexOf("window.addEventListener('resize'",start);
  assert.ok(start>=0&&end>start,'sticky scroll listener must exist');
  const handler=html.slice(start,end);
  assert.ok(handler.includes('nextScrolled!==topIsScrolled'));
  assert.ok(handler.includes('topHeader.classList.toggle(\'sc\',nextScrolled)'));
  assert.ok(!handler.includes("topHeader.className = window.pageYOffset"),
    'every scroll tick must not reassign the sticky header class string');
  assert.ok(handler.includes('{ passive: true }'));
});



test('settings landing page does not build the hidden legacy settings workspace',()=>{
  const renderer=section('var bbSettingsBaseRenderer=pSettings;','function bbRevealActiveSettingsCategory()');
  const homeReturn=renderer.indexOf('if(!c)return');
  const legacyBuild=renderer.indexOf('var old=bbSettingsBaseRenderer();');
  assert.ok(homeReturn>=0&&legacyBuild>homeReturn,
    'the complete settings renderer must run only after a real category is selected');
  const homeBranch=renderer.slice(homeReturn,legacyBuild);
  assert.ok(!homeBranch.includes('bbSettingsBaseRenderer()'),
    'the hidden legacy settings HTML must not be generated for the landing page');
  assert.ok(homeBranch.includes('<div id="bb-security-center" class="bb-security-center" data-st></div>'),
    'the lightweight sync/settings host must remain present for existing runtime hooks');
});

test('settings panel decoration runs on the live DOM without detached HTML parse/serialize',()=>{
  const decorator=section('function bbApplySettingsPanelEnhancements(root)', 'var bbDeepStyle=document.createElement');
  assert.ok(decorator.includes("root.querySelector('.bb-settings-view[data-category]')"));
  assert.ok(!html.includes('window.BBApplySettingsPanelEnhancements=bbApplySettingsPanelEnhancements;'), 'the live DOM decorator must remain private to its owning render closure');
  assert.ok(decorator.includes("view.getAttribute('data-category')==='home'"), 
    'the hidden legacy settings panels on the landing page must skip unnecessary decoration');
  assert.ok(decorator.includes("view.querySelectorAll('.card.sec')"));
  assert.ok(decorator.includes("tile.className='bb-control-tile'"));
  assert.ok(!decorator.includes('innerHTML'), 'the decorator must not parse or serialize HTML strings');
  assert.ok(decorator.includes("var tile=document.createElement('div')"), 'the existing visual control wrappers must still be created on the live DOM');
  const wrapper=section('var bbDeepSettingsBase=pSettings;', 'function bbApplySettingsPanelEnhancements(root)');
  assert.ok(wrapper.includes('pSettings=function(){ return bbDeepSettingsBase(); };'));
  assert.ok(!wrapper.includes('host.innerHTML')&&!wrapper.includes('return host.innerHTML'),
    'pSettings must return its original markup without a temporary detached DOM round-trip');
  const render=section('function render() {','function apply() {');
  const insertion=render.indexOf('root.innerHTML = PF[ui.page]();');
  assert.ok(insertion>=0,'the main renderer must keep one app HTML insertion');
  assert.ok(!render.includes('bbApplySettingsPanelEnhancements')&&!render.includes('bbNestedApply()'),
    'settings-only helpers must not be called from the outer renderer scope');
  const postRender=section('var bbNestedPreviousRender=render;', 'document.addEventListener(\'click\',function(e){');
  const decoration=postRender.indexOf('bbApplySettingsPanelEnhancements(document.getElementById(\'app\'))');
  const nested=postRender.indexOf('bbNestedApply();');
  assert.ok(decoration>=0&&nested>decoration,
    'the settings DOM must be decorated before the nested layout is applied in the owning scope');
  assert.equal((postRender.match(/bbNestedApply\(\);/g)||[]).length,1,
    'nested settings DOM must be processed once per render');
  const categoryToken="var category=e.target&&e.target.closest?e.target.closest('[data-a=\"bbsettingscat\"]'):null;";
  const categoryAt=html.indexOf(categoryToken);
  const clickStart=categoryAt>=0?html.lastIndexOf("document.addEventListener('click',function(e){",categoryAt):-1;
  const clickEnd=clickStart>=0?html.indexOf('var bbNestedSettingsCss=document.createElement',clickStart):-1;
  const categoryHandler=clickStart>=0&&clickEnd>clickStart?html.slice(clickStart,clickEnd):'';
  assert.ok(categoryHandler,'the settings category click listener must remain present');
  assert.ok(!categoryHandler.includes('bbNestedApply();'),
    'category and subcategory click handlers must rely on the single post-render DOM pass');
});

test('confirmed superseded customer renderers and the duplicate report-panel render pass are removed',()=>{
  assert.ok(!html.includes('function custForm(id) {'),'the pre-wizard customer form must not remain as a second template');
  assert.ok(!html.includes('function pCustomers() {'),'the old customer list renderer must not remain beside the premium workspace');
  assert.ok(html.includes('custForm=function(id){')&&html.includes('pCustomers=function(){'),
    'the active stepped customer form and premium workspace renderers must still be assigned');
  assert.ok(html.includes('var bbToolsBaseRenderer=pTools;')&&html.includes('var base=bbToolsBaseRenderer();'),
    'the tools page must render from the base workspace without invoking the discarded intermediate report renderer');
  assert.ok(!html.includes('var oldTools=pTools;')&&!html.includes('var oldReportTools=pTools;'),
    'superseded report builder wrappers must not execute while opening Tools');
  assert.ok(html.includes('bbfRun();')&&html.includes('function bbfRun()'),
    'the modern report workspace must remain available');
});

test('PWA shell is bumped to r23 for the shared AI center without changing sync-engine assets',()=>{
  assert.ok(sw.includes('bimehban-pro-enterprise-v140-customer-360-dossier-r27'),'a fresh app shell cache must be installed');
  for(const asset of [
    "'./sync-v3-core.js'","'./sync-v3-transport.js'","'./sync-v3-engine.js'",
    "'./sync-v3-session.js'","'./sync-v3-bootstrap.js'",
    "'./sync-v3-app.js?v=sync-v3-r61-ui2-customer-workspace-r5'"
  ])assert.ok(sw.includes(asset),'the existing sync engine asset must be preserved: '+asset);
  assert.ok(!sw.includes('sync-v3-engine.js?v=r17')&&!sw.includes('sync-v3-session.js?v=r17'),
    'the performance release must not replace or version-bump sync engine modules');
});

test('campaign, reminders, and analytics calculations are memoized only within one route render',()=>{
  const invalidator=section('function bbInvalidateRenderCaches()', 'function bbSavedStateSizeKB()');
  assert.ok(invalidator.includes('bbRenderDerivedCache.campaigns=new WeakMap()'));
  assert.ok(invalidator.includes('bbRenderDerivedCache.reminders=null'));
  assert.ok(invalidator.includes('bbRenderDerivedCache.analytics=null'));
  const campaign=section('function cmpCalc(c) {','function cmpBadge(k) {');
  assert.ok(campaign.includes('cache.campaigns.get(c)')&&campaign.includes('cache.campaigns.set(c,result)'));
  const reminders=section('function rems() {','function stats() {');
  assert.ok(reminders.includes('cache.reminders')&&reminders.includes('cache.reminders=out'));
  const analytics=section('function analytics() {','var DC =');
  assert.ok(analytics.includes('cache.analytics')&&analytics.includes('cache.analytics=result'));
  const render=section('function render() {','function apply() {');
  assert.ok(render.indexOf('bbRenderDerivedCache={')<render.indexOf('bbInvalidateRenderCaches();'),
    'each route render must own a fresh derived cache');
  assert.ok(render.includes('try {')&&render.includes('finally {')&&render.includes('bbRenderDerivedCache=previousDerivedCache;'),
    'the temporary cache must always be restored and never survive the render');
});
