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

test('the mobile dock provides all ten destinations in a native horizontal swipe rail',()=>{
  const pages=bodyOf('var PGS = [','var SHORT =');
  const ids=['dashboard','customers','reminders','installments','claims','tools','campaigns','docs','types','settings'];
  ids.forEach(id=>assert.ok(pages.includes("id: '"+id+"'"),'main destination missing: '+id));
  assert.ok(html.includes('function bbOrderedPages()'),'navigation must honor the saved page order');
  assert.ok(html.includes("$('#bn').innerHTML = bbOrderedPages().map"),'the mobile dock must use the saved order');
  const navigation=bodyOf('function navs() {','function fab()');
  assert.ok(navigation.includes('var orderedNav = bbOrderedPages();')&&navigation.includes("$('#snav').innerHTML")&&navigation.includes('orderedNav.map(function (p)'),
    'desktop sidebar must use the saved order through the computed ordered page list');
  assert.ok(navigation.includes("$('#bn').innerHTML = bbOrderedPages().map"),
    'mobile dock must keep using the same persisted order');
  assert.ok(html.includes('scroll-snap-type:x mandatory')&&html.includes('overflow-x:auto'),'dock must support native horizontal swiping');
  const head=bodyOf('<head>','</head>');
  assert.ok(html.indexOf('bb-mobile-dock-critical-v90')<html.indexOf('bb-personalization-v1-css'),'critical swipe-dock rules must be available before later legacy CSS');
  const critical=head.slice(head.indexOf('bb-mobile-dock-critical-v90'),head.indexOf('</style>',head.indexOf('bb-mobile-dock-critical-v90')));
  assert.ok(critical.includes('grid-template-rows:none!important')&&critical.includes('display:flex!important'),'first paint must not briefly show the retired two-row dock');
  assert.ok(html.includes('touch-action:pan-x')&&html.includes('min-width:64px'),'dock must provide touch-friendly horizontal gestures and targets');
  assert.ok(html.includes('aria-current="')&&html.includes('scrollIntoView({block:\'nearest\',inline:\'nearest\''),'active route must be accessible and scrolled into view');
  assert.ok(/claims:\s*pClaims/.test(html),'claims destination must route to the claims workspace');
});

test('navigation and dashboard ordering are saved as local presentation settings only',()=>{
  const defaults=bodyOf('function defS()', 'function emptyD()');
  for(const key of ['navOrder','dashOrder','radius','density','depth','glow','sideWidth','chartPalette','sounds','motion','contrast'])assert.ok(defaults.includes(key+':'),'missing local setting '+key);
  assert.ok(html.includes("bbOrderEditor('navOrder'")&&html.includes("bbOrderEditor('dashOrder'"),'both sortable editors must be present');
  assert.ok(html.includes('data-a="order-move"')&&html.includes('data-order-handle'),'ordering must support accessible controls and touch dragging');
  assert.ok(html.includes("case 'order-reset'")&&html.includes("case 'order-move'"),'order change and reset actions must be wired');
  const sync=bodyOf('var XCOLS = [','var XS =');
  assert.ok(!sync.includes("'settings'"),'appearance settings must not enter the Firebase business-data sync collections');
  assert.ok(html.includes('function save()')&&html.includes("localStorage.setItem(KEY, snapshot)"),'local presentation preferences must persist on the current device');
});

test('dashboard major sections can be reordered from settings and from the dashboard itself',()=>{
  const dash=bodyOf('function bbExecutiveDashboard(mobile)', 'function pDashboard()');
  const ids=['kpis','performance','finance','income','awards','campaigns','operations','health','management','quick'];
  ids.forEach(id=>assert.ok(dash.includes('data-dash-section="'+id+'"'),'dashboard section must be reorderable: '+id));
  assert.ok(html.includes('function bbApplyDashboardLayout(root)'),'saved dashboard order must be applied on render');
  assert.ok(html.includes('function bbBindOrderEditors(root)'),'settings reorder lists must support pointer drag');
  assert.ok(html.includes("case 'dashlayout':"),'dashboard must provide a direct layout-edit mode');
  assert.ok(html.includes('data-a="dashlayout"'),'dashboard layout toggle must be visible from its own page');
});

test('appearance controls apply corner radius, density, depth, glow, sidebar, chart palette, sound, motion and contrast',()=>{
  for(const key of ['radius','density','depth','glow','sideWidth','chartPalette','motion','contrast'])assert.ok(html.includes("key:'"+key+"'"),'appearance setting control missing: '+key);
  assert.ok(html.includes('data-k="sounds"'),'sound setting control missing');
  assert.ok(html.includes("case 'appearance':"),'appearance control actions must be wired');
  assert.ok(html.includes('h.style.setProperty(\'--ui-radius\''),'corner radius must affect the document styles');
  assert.ok(html.includes('h.style.setProperty(\'--side\''),'sidebar width must affect the desktop layout');
  assert.ok(html.includes('DC = bbPalette('),'chart palette selection must update chart colors');
  assert.ok(html.includes('function bbPlayUiSound(kind)')&&html.includes('window.AudioContext||window.webkitAudioContext')&&html.includes('soundEvents')&&html.includes("o.type='sine'"),'optional event-specific sound must be synthesized locally without requiring an audio file');
});

test('dark document preview and reminder customer cards use the active dark theme',()=>{
  assert.ok(html.includes('html[data-theme="dark"] #app .bb-doc-preview-card #docPrev .paper{background:var(--sf)'),'on-screen document preview must follow dark mode');
  assert.ok(html.includes('html[data-theme="dark"] #app .bb-doc-preview-card #docPrev .dtbl td'),'document table must have dark-theme text and surfaces');
  assert.ok(html.includes('html[data-theme="dark"] #app .bb-rem-customer-group>summary'),'reminder customer group headers must follow dark mode');
  assert.ok(html.includes('html[data-theme="dark"] #app .bb-rem-item{background:var(--sf2)'),'reminder item cards must follow dark mode');
  assert.ok(html.includes('bb-rem-group-late')&&html.includes('bb-rem-group-next'),'reminder cards must retain overdue and next-action indicators');
  assert.ok(sw.includes('bimehban-pro-enterprise-v140-customer-360-dossier'),'service worker cache must be bumped for this workspace release');
});
