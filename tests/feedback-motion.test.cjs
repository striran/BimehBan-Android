'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../docs/index.html'),'utf8');
const sw=fs.readFileSync(path.join(__dirname,'../docs/service-worker.js'),'utf8');
function bodyOf(startToken,endToken){
 const start=html.indexOf(startToken),end=html.indexOf(endToken,start+startToken.length);
 assert.ok(start>=0&&end>start,'missing source '+startToken);
 return html.slice(start,end);
}
test('sound and haptic defaults are local presentation preferences and master sound remains off',()=>{
 const defaults=bodyOf('function defS() {','function emptyD()');
 for(const token of ["sounds: false","haptics: true","soundEvents: { nav: true, success: true, warning: false, error: true, info: false }","hapticEvents: { nav: true, save: false, alert: false }"])assert.ok(defaults.includes(token),'missing safe local feedback default '+token);
 const collections=html.match(/var XCOLS = \[[^\]]+\]/);
 assert.ok(collections&&collections[0].includes("'claims'")&&!collections[0].includes("settings"),'settings must not be added to sync collections');
});
test('audio respects its master switch and per-event switch and vibrates only on supported devices',()=>{
 const sound=bodyOf('function bbPlayUiSound(kind)', 'function toast(msg, o)');
 for(const token of ['ST.settings.sounds','ST.settings.soundEvents','nav:','success:','warning:','error:','info:','AudioContext','prefs[kind]===false'])assert.ok(sound.includes(token),'sound behavior missing '+token);
 const vibration=bodyOf('function bbVibrateUi(kind)', 'function toast(msg, o)');
 for(const token of ['navigator.vibrate','ST.settings.haptics===false','ST.settings.hapticEvents','nav:8','save:12','alert:[12,24,12]'])assert.ok(vibration.includes(token),'haptic behavior missing '+token);
});
test('feedback options are exposed with global and per-event controls and remain device-local',()=>{
 const panel=bodyOf('function bbAppearancePanel(s)', 'function bbApplyDashboardLayout(root)');
 for(const token of ['soundEvents=s.soundEvents','hapticEvents=s.hapticEvents','data-k="sounds"','data-k="haptics"','data-a="feedback"','data-kind="sound"','data-kind="haptic"','صدای هر رویداد','بازخورد لرزشی هر رویداد','فقط روی همین دستگاه'])assert.ok(panel.includes(token),'missing local feedback control '+token);
 const action=bodyOf('case \'feedback\': {','case \'order-move\': {');
 for(const token of ['soundEvents','hapticEvents','save();render()','soundKeys','hapticKeys'])assert.ok(action.includes(token),'feedback event must validate and save locally '+token);
});
test('bottom navigation emits subtle optional feedback and page animations respect reduced motion',()=>{
 const router=bodyOf('function onClick(e)', 'function onChange(e)');
 assert.ok(router.includes("case 'nav': bbVibrateUi('nav'); bbPlayUiSound('nav'); nav("),'bottom navigation feedback must be routed through the existing click handler');
 const style=bodyOf('<style id="bb-feedback-motion-phase4-css">','</style>');
 for(const token of ['#app.anim [data-st]','bbPageArrive','#bn>.bi:active>.bic','html.ui-motion-off','prefers-reduced-motion:reduce'])assert.ok(style.includes(token),'motion refinement missing '+token);
});
test('phase-four updates only presentation preferences and bumps the PWA cache',()=>{
 assert.ok(sw.includes('bimehban-pro-enterprise-v138-customer-cards-mobile-portrait-runtime-meta'),'service worker cache must be updated');
 assert.ok(html.includes('var XCOLS = [\'customers\', \'policies\', \'types\', \'rem\', \'views\', \'campaigns\', \'claims\', \'files\'];'),'sync collections remain unchanged');
});
