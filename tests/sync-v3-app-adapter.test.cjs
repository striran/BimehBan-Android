'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const adapterLib=require('../docs/sync-v3-app-adapter.js');
function fixture(){
  return {settings:{theme:'dark',currency:'toman',customSetting:{x:1}},data:{
    customers:[{id:'c1',name:'مشتری',fields:[{id:'f1',label:'کد',value:'A'}],interactions:[]}],
    policies:[{id:'p1',customerId:'c1',installments:[{id:'i1',amount:1200,paid:false}]}],
    types:[{id:'t1',name:'ثالث',docs:['کارت']}],rem:[{id:'r1',customerId:'c1',date:'2026-12-21'}],
    views:[{id:'v1',name:'فیلتر'}],order:['c1'],logos:{azki:'data:image/png;base64,AA=='},tint:{azki:'#123456'},
    campaigns:[{id:'ca1',goal:5}],claims:[{id:'cl1',customerId:'c1'}],files:[{id:'fi1',name:'مدرک',img:'data:image/png;base64,AA=='}],tomb:{'customers:old':123}
  }};
}
function makeAdapter(initial,fail){
  let state=JSON.parse(JSON.stringify(initial)),calls=[],contexts=[];
  const adapter=adapterLib.createAppAdapter({
    getState:()=>state,
    setState:(s,changeContext)=>{state=s;calls.push('set');contexts.push({hook:'set',changeContext:changeContext||null});},
    migrate:()=>calls.push('migrate'),
    rebuildTracking:()=>calls.push('rebuild'),
    rawSave:()=>calls.push('save'),
    applyUi:changeContext=>{calls.push('ui');contexts.push({hook:'ui',changeContext:changeContext||null});if(fail&&calls.filter(x=>x==='ui').length===1)throw new Error('render failure');}
  });
  return {adapter,get:()=>state,calls,contexts};
}
test('local snapshot preserves all real app collections, maps, settings, nested fields and file data',()=>{
  const initial=fixture(),h=makeAdapter(initial),snapshot=h.adapter.getLocalState();
  assert.deepEqual(snapshot,initial);snapshot.data.customers[0].name='changed';
  assert.equal(h.get().data.customers[0].name,'مشتری');
});
test('remote apply replaces complete state and runs migration, tracking, save and UI in order',()=>{
  const h=makeAdapter(fixture()),next=fixture();next.data.customers[0].name='به‌روز';
  const result=h.adapter.applyRemoteState(next);
  assert.equal(result.ok,true);assert.deepEqual(h.get(),next);
  assert.deepEqual(h.calls,['set','migrate','rebuild','save','ui']);
});
test('remote changed-path context reaches UI application and is preserved during rollback',()=>{
  const context={path:'records/customers/c1',source:'peer-journal'};
  const h=makeAdapter(fixture()),next=fixture();
  next.data.customers[0].name='نام تازه';
  h.adapter.applyRemoteState(next,context);
  assert.deepEqual(h.contexts,[
    {hook:'set',changeContext:context},
    {hook:'ui',changeContext:context}
  ]);
  const rollback=makeAdapter(fixture(),true),bad=fixture();
  bad.data.customers[0].name='مقدار نامعتبر';
  assert.throws(()=>rollback.adapter.applyRemoteState(bad,context),/render failure/);
  assert.deepEqual(rollback.get(),fixture());
  assert.deepEqual(rollback.contexts,[
    {hook:'set',changeContext:context},
    {hook:'ui',changeContext:context},
    {hook:'set',changeContext:context},
    {hook:'ui',changeContext:context}
  ]);
});

test('invalid or partial remote payload is rejected before any local mutation',()=>{
  const h=makeAdapter(fixture()),bad=fixture();delete bad.data.files;
  assert.throws(()=>h.adapter.applyRemoteState(bad),/Remote collection is invalid: files/);
  assert.deepEqual(h.calls,[]);assert.deepEqual(h.get(),fixture());
});
test('failed UI application restores the previous local state',()=>{
  const before=fixture(),next=fixture();next.data.customers[0].name='bad';
  const h=makeAdapter(before,true);
  assert.throws(()=>h.adapter.applyRemoteState(next),/render failure/);
  assert.deepEqual(h.get(),before);
  assert.deepEqual(h.calls,['set','migrate','rebuild','save','ui','set','migrate','rebuild','save','ui']);
});
test('duplicate record ids are rejected without changing local state',()=>{
  const h=makeAdapter(fixture()),bad=fixture();bad.data.customers.push({id:'c1',name:'duplicate'});
  assert.throws(()=>h.adapter.validateIncoming(bad),/missing or duplicated/);
  assert.deepEqual(h.calls,[]);
});

test('legacy-to-v3-to-app materialization preserves the complete production state shape',()=>{
  const migration=require('../docs/sync-v3-migration.js');
  const engine=require('../docs/sync-v3-engine.js');
  const core=require('../docs/sync-v3-core.js');
  const legacy=fixture();
  const payload={schema:2,data:legacy.data,settings:legacy.settings,settingsMeta:{},mapMeta:{logos:{},tint:{}}};
  const v3=migration.toV3(payload);
  const meta=engine.seedMeta(v3);
  const materialized=engine.materializeData(meta,core);
  assert.deepEqual(materialized.data,legacy.data);
  assert.deepEqual(materialized.settings,engine.sharedSettings(legacy.settings));
  const restored=migration.fromV3(v3);
  assert.deepEqual(restored.data,legacy.data);
  assert.deepEqual(restored.settings,legacy.settings);
});

test('PWA shell pre-caches every incremental sync script in dependency order',()=>{
  const fs=require('node:fs');
  const html=fs.readFileSync(require('node:path').join(__dirname,'../docs/index.html'),'utf8');
  const sw=fs.readFileSync(require('node:path').join(__dirname,'../docs/service-worker.js'),'utf8');
  const syncApp=fs.readFileSync(require('node:path').join(__dirname,'../docs/sync-v3-app.js'),'utf8');
  const eventLogSource=fs.readFileSync(require('node:path').join(__dirname,'../docs/sync-v3-event-log.js'),'utf8');
  assert.match(syncApp,/کپی گزارش همه تعارض‌ها/,'all-conflicts copy action must be present in sync UI');
  assert.match(syncApp,/K\\|total=/,'diagnostics must report unresolved conflict classification');
  assert.match(syncApp,/note.*memo/,'free-text note fields must be redacted from conflict reports');
  const adapter=html.indexOf('<script src="./sync-v3-app-adapter.js"></script>');
  const master=html.indexOf('<script src="./sync-v3-master.js"></script>');
  const storage=html.indexOf('<script src="./sync-v3-storage.js"></script>');
  const appMatch=html.match(/<script src="\.\/sync-v3-app\.js(?:\?[^"]*)?"><\/script>/);
  const app=appMatch?appMatch.index:-1;
  assert.ok(master>0&&adapter>master&&storage>adapter&&app>storage,'master, adapter, IndexedDB storage, and app modules must load in dependency order');
  assert.match(sw,/\.\/sync-v3-app-adapter\.js/,'adapter must be cached for offline app startup');
  assert.match(sw,/\.\/sync-v3-storage\.js/,'IndexedDB metadata storage must be cached for offline app startup');
  const eventLog=html.indexOf('<script src="./sync-v3-event-log.js"></script>');
  assert.ok(eventLog>app,'persistent event logger must load after the app runtime');
  assert.match(syncApp,/data-bbv3-conflict-signature/,'unchanged conflict review panel must remain stable during status updates');
  assert.match(sw,/const CACHE_NAME = 'bimehban-pro-enterprise-v140-customer-360-dossier-r303-resource-monitor-center-r304-referral-program-r307-customer-feedback-r2-sim-gateway-r3-sync-app-r7-device-local-nav-r19-install-toolbar-r1'/,'PWA cache must refresh for the customer feedback app shell');
  assert.ok(html.includes('./referral-program.js?v=referral-r3'),'the referral dashboard script URL must be versioned');
  assert.ok(sw.includes('./referral-program.js?v=referral-r3'),'the referral dashboard script must be pre-cached with the matching version');
  const finalSettingsRenderer=html.lastIndexOf('PF.settings=pSettings;');
  const deepSettingsRenderer=html.indexOf('var bbDeepSettingsBase=pSettings');
  assert.ok(finalSettingsRenderer>deepSettingsRenderer,'final settings category renderer must be connected to the active page');
  assert.match(html,/panel\.setAttribute\('data-settings-card',panel\.id\)/,'all settings panels, including late-added ones, must receive collapse identity');
  assert.match(html,/panel\.classList\.toggle\('is-collapsed'/,'saved open/closed state must be applied to every settings panel');
  assert.ok(html.includes('#app .bb-settings-view[data-category="messages"] .bb-settings-original>#s3'),'message category must include the renewal SMS template');
  assert.ok(html.includes('#app .bb-settings-view[data-category="messages"] .bb-settings-original>#s4'),'message category must include the installment SMS template');
  assert.ok(html.includes('#app .bb-settings-view .bb-settings-original>#s3'),'renewal SMS template must be hidden outside its category');
  assert.ok(html.includes('#app .bb-settings-view .bb-settings-original>#s4'),'installment SMS template must be hidden outside its category');
  assert.ok(html.includes('#app .bb-settings-view[data-category="appearance"] .bb-settings-original>#s11'),'appearance category must include the app icon panel');
  assert.ok(html.includes('#app .bb-settings-view[data-category="backup"] .bb-settings-original>#bb-security-center'),'backup category must contain the complete backup and sync center');
  assert.ok(html.includes("'<div class=\"xsec bb-master-operations\"' + (syncControlsUnlocked ? '' : ' hidden')"),'master cloud restore panel must be hidden until its actionable controls are unlocked');
  assert.match(eventLogSource,/bb-el-first-row/,'event log must isolate the newest event in its first row');
  assert.match(eventLogSource,/data-bbevent-action', 'toggle-more'/,'event log must provide an explicit expand control');
  assert.match(eventLogSource,/more\.hidden = !expanded/,'additional event cards must be collapsed by default');
  assert.match(eventLogSource,/data-bbevent-expanded/,'event log expanded state must survive live log refreshes');
  assert.match(eventLogSource,/action === 'toggle-more'/,'event log expand control must be wired');
  assert.match(eventLogSource,/bb-el-more\[hidden\]/,'collapsed event cards must stay out of the layout');
  assert.match(eventLogSource,/grid-template-columns:minmax\(0,1fr\) minmax\(98px,112px\)/,'mobile event log must keep its newest card and expand button side by side');
  assert.match(html,/active\.scrollIntoView\(\{behavior:'auto',block:'nearest',inline:'center'\}\)/,'the active settings category must be brought into the horizontal navigation viewport');
  assert.ok(!html.includes("var nav = [['s0', 'مدیریت شرکت‌ها']"),'redundant settings shortcut buttons must stay removed');
  assert.doesNotMatch(html,/راهنمای بخش‌ها/,'redundant settings guide must stay removed');
  assert.match(html,/function backupSavePicker/,'backup save picker helper must be available');
  assert.ok(html.includes('window.showSaveFilePicker'),'backups must request a user-selected save location when supported');
  const encryptedStart=html.indexOf('function beginEncryptedBackup()');
  const encryptedPicker=html.indexOf("backupSavePicker(filename,'application/octet-stream'",encryptedStart);
  const encryptedPrompt=html.indexOf("encPrompt('export')",encryptedStart);
  assert.ok(encryptedStart>=0&&encryptedPicker>encryptedStart&&encryptedPrompt>encryptedPicker,'encrypted backup must ask for save location before prompting for password');
  assert.match(html,/data-a="encpass-toggle"/,'encrypted backup password visibility control must be present');
  assert.match(html,/case 'encpass-toggle'/,'encrypted backup password visibility control must be wired');
  const scripts=[...html.matchAll(/<script src="(\.\/sync-v3-[^"]+\.js)"><\/script>/g)].map(x=>x[1]);
  scripts.forEach(src=>assert.ok(sw.includes(src.replace('./',"'./")),'missing PWA shell entry: '+src));
});
