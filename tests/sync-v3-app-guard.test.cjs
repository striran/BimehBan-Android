'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../docs/sync-v3-app.js'),'utf8');

test('remote UI fingerprint ignores synchronization metadata but preserves visible and large-media changes',()=>{
  const start=source.indexOf('function uiRefreshFingerprint(value)');
  const end=source.indexOf('function scheduleRemoteUiRefresh()',start);
  assert.ok(start>=0&&end>start,'remote UI fingerprint helpers must exist');
  const helperSource=source.slice(start,end);
  const helpers=vm.runInNewContext('(function(){'+helperSource+';return {uiRefreshFingerprint,remoteUiStateChanged};})()');
  const before={
    customers:[{id:'c1',name:'مشتری آزمایشی',_u:1,syncUpdatedAt:'2026-12-27T01:00:00Z',_syncRevision:4}],
    files:[{id:'f1',name:'مدرک',img:'A'.repeat(5000)}]
  };
  const metadataOnly={
    customers:[{id:'c1',name:'مشتری آزمایشی',_u:9,syncUpdatedAt:'2026-12-27T02:00:00Z',_syncRevision:99}],
    files:[{id:'f1',name:'مدرک',img:'A'.repeat(5000)}]
  };
  assert.equal(helpers.uiRefreshFingerprint(before),helpers.uiRefreshFingerprint(metadataOnly));
  assert.equal(helpers.remoteUiStateChanged(before,{},metadataOnly,{}),false,
    'journal clocks and sync-only revisions must not trigger a screen redraw');
  const visibleChange=JSON.parse(JSON.stringify(metadataOnly));
  visibleChange.customers[0].name='نام تغییر کرده';
  assert.equal(helpers.remoteUiStateChanged(before,{},visibleChange,{}),true,
    'real customer data changes must still refresh the visible app');
  const mediaChange=JSON.parse(JSON.stringify(before));
  mediaChange.files[0].img='A'.repeat(4999)+'B';
  assert.equal(helpers.remoteUiStateChanged(before,{},mediaChange,{}),true,
    'changed large attachment data must still be detected without serializing its full payload');
});

test('remote snapshots redraw only when visible data/settings change and debounce bursts',()=>{
  const setStateStart=source.indexOf('setState:function(state){');
  const setStateEnd=source.indexOf('migrate:function()',setStateStart);
  assert.ok(setStateStart>=0&&setStateEnd>setStateStart,'remote state setter must exist');
  const setter=source.slice(setStateStart,setStateEnd);
  assert.ok(setter.indexOf('uiBeforeRemoteDataSignature=uiRefreshFingerprint(ST.data')<setter.indexOf('ST.data=Object.assign'),
    'the previous visible data signature must be captured before the remote snapshot replaces local state');
  assert.ok(setter.indexOf('uiBeforeRemoteSettingsSignature=uiRefreshFingerprint(ST.settings')<setter.indexOf('ST.settings=Object.assign'),
    'the previous setting signature must be captured before remote setting merge');
  const applyStart=source.indexOf('applyUi:function(){');
  const applyEnd=source.indexOf('\n        }',applyStart);
  const apply=source.slice(applyStart,applyEnd);
  assert.ok(apply.includes('if(!dataChanged&&!settingsChanged)return;'),
    'unchanged remote snapshots must exit before any UI work');
  assert.ok(apply.includes('if(settingsChanged)apply();'),
    'global appearance must only be re-applied when settings actually changed');
  assert.ok(apply.includes('scheduleRemoteUiRefresh();'),
    'visible remote changes must use the shared debounced refresh');
  assert.doesNotMatch(apply,/apply\(\);\s*if\(document\.getElementById\('xset'\)\)return;\s*if\(typeof root\.bbSyncRefreshCustomerUi/,
    'remote apply must not immediately replace the whole SPA on every journal event');
  const schedStart=source.indexOf('function scheduleRemoteUiRefresh()');
  const schedEnd=source.indexOf('if(root.__BB_TEST_MODE__===true)',schedStart);
  const scheduler=source.slice(schedStart,schedEnd);
  assert.ok(scheduler.includes('root.clearTimeout(V3.uiRefreshTimer)'),'a new peer event must cancel the pending redraw timer');
  assert.ok(scheduler.includes('},250);'),'peer updates must be coalesced into one 250ms refresh window');
});

test('remote UI fingerprint ignores sync metadata while preserving visible and large-media changes',()=>{
  const start=source.indexOf('function uiRefreshFingerprint(value)');
  const end=source.indexOf('function scheduleRemoteUiRefresh()',start);
  assert.ok(start>=0&&end>start,'remote UI fingerprint helpers must exist');
  const helperSource=source.slice(start,end);
  const helpers=vm.runInNewContext('(function(){'+helperSource+';return {uiRefreshFingerprint,remoteUiStateChanged};})()');
  const before={
    customers:[{id:'c1',name:'مشتری آزمایشی',_u:1,syncUpdatedAt:'2026-12-27T01:00:00Z',_syncRevision:4}],
    files:[{id:'f1',name:'مدرک',img:'A'.repeat(5000)}]
  };
  const metadataOnly={
    customers:[{id:'c1',name:'مشتری آزمایشی',_u:9,syncUpdatedAt:'2026-12-27T02:00:00Z',_syncRevision:99}],
    files:[{id:'f1',name:'مدرک',img:'A'.repeat(5000)}]
  };
  assert.equal(helpers.uiRefreshFingerprint(before),helpers.uiRefreshFingerprint(metadataOnly));
  assert.equal(helpers.remoteUiStateChanged(before,{},metadataOnly,{}),false,
    'journal clocks and sync-only revisions must not trigger a screen redraw');
  const visibleChange=JSON.parse(JSON.stringify(metadataOnly));
  visibleChange.customers[0].name='نام تغییر کرده';
  assert.equal(helpers.remoteUiStateChanged(before,{},visibleChange,{}),true,
    'real customer data changes must still refresh the visible app');
  const mediaChange=JSON.parse(JSON.stringify(before));
  mediaChange.files[0].img='A'.repeat(4999)+'B';
  assert.equal(helpers.remoteUiStateChanged(before,{},mediaChange,{}),true,
    'changed large attachment data must still be detected without serializing its full payload');
});

test('remote snapshots redraw only when visible data/settings change and debounce bursts',()=>{
  const setStateStart=source.indexOf('setState:function(state){');
  const setStateEnd=source.indexOf('migrate:function()',setStateStart);
  assert.ok(setStateStart>=0&&setStateEnd>setStateStart,'remote state setter must exist');
  const setter=source.slice(setStateStart,setStateEnd);
  assert.ok(setter.indexOf('uiBeforeRemoteDataSignature=uiRefreshFingerprint(ST.data')<setter.indexOf('ST.data=Object.assign'),
    'the previous visible data signature must be captured before the remote snapshot replaces local state');
  assert.ok(setter.indexOf('uiBeforeRemoteSettingsSignature=uiRefreshFingerprint(ST.settings')<setter.indexOf('ST.settings=Object.assign'),
    'the previous setting signature must be captured before remote setting merge');
  const applyStart=source.indexOf('applyUi:function(){');
  const applyEnd=source.indexOf('\n        }',applyStart);
  const apply=source.slice(applyStart,applyEnd);
  assert.ok(apply.includes('if(!dataChanged&&!settingsChanged)return;'),
    'unchanged remote snapshots must exit before any UI work');
  assert.ok(apply.includes('if(settingsChanged)apply();'),
    'global appearance must only be re-applied when settings actually changed');
  assert.ok(apply.includes('scheduleRemoteUiRefresh();'),
    'visible remote changes must use the shared debounced refresh');
  assert.doesNotMatch(apply,/apply\(\);\s*if\(document\.getElementById\('xset'\)\)return;\s*if\(typeof root\.bbSyncRefreshCustomerUi/,
    'remote apply must not immediately replace the whole SPA on every journal event');
  const schedStart=source.indexOf('function scheduleRemoteUiRefresh()');
  const schedEnd=source.indexOf('if(root.__BB_TEST_MODE__===true)',schedStart);
  const scheduler=source.slice(schedStart,schedEnd);
  assert.ok(scheduler.includes('root.clearTimeout(V3.uiRefreshTimer)'),'a new peer event must cancel the pending redraw timer');
  assert.ok(scheduler.includes('},250);'),'peer updates must be coalesced into one 250ms refresh window');
});

test('Firebase reconnect never starts v3 migration merely because legacy sync is paused',()=>{
  assert.match(source,/if\(FB\.v3Active\)return activate\(\)\.then\(function\(\)\{return result;\}\);/);
  assert.doesNotMatch(source,/if\(FB\.v3Active\s*\|\|\s*FB\.v3Paused\)return activate\(/);
});

test('a paused device can refresh its rollout version without resuming legacy sync',()=>{
  const register=source.slice(source.indexOf('async function register()'),source.indexOf('async function pause()'));
  assert.match(register,/if\(FB\.v3Active\)return fail/);
  assert.doesNotMatch(register,/FB\.v3Paused/);
  assert.match(register,/b\.registerReady\('sync-v3-2026\.12\.24-r61'\)/);
});

test('v3 local saves verify persistence and never queue an unpersisted edit',()=>{
  const block=source.match(/save=function\(\)\{([\s\S]*?)\n  \};root\.save=save;/);
  assert.ok(block,'v3 save wrapper must exist');
  assert.match(block[1],/root\.bbV3TrackLegacyChanges\(\)/);
  assert.doesNotMatch(block[1],/\bxtrack\(/);
  assert.match(block[1],/catch\(e\)[\s\S]*?return false;/);
  assert.match(block[1],/if\(_save\(\)===false\)[\s\S]*?return false;/);
  assert.ok(block[1].indexOf('_save()')<block[1].indexOf('trackLocal()'));
});
test('offline local changes keep a dirty marker and are verified before metadata can be used to replace them',()=>{
  assert.match(source,/var LOCAL_DIRTY_KEY='bb_sync_v3_local_dirty'/);
  const track=source.slice(source.indexOf('function trackLocal('),source.indexOf('function showDiagnosticReport'));
  assert.match(track,/verifyTrackedLocalData\(ST\.data,result\.meta\)/);
  assert.ok(track.indexOf('verifyTrackedLocalData(ST.data,result.meta)')<track.indexOf('await persistMeta(result.meta)'));
  assert.ok(track.indexOf('V3.outbox.reconcile(pending)')<track.indexOf("localStorage.removeItem(LOCAL_DIRTY_KEY)"));
  const saveStart=source.indexOf('save=function(){');
  const saveEnd=source.indexOf('};root.save=save;',saveStart);
  const save=source.slice(saveStart,saveEnd);
  assert.ok(saveStart>=0&&saveEnd>saveStart,'v3 save wrapper must exist');
  assert.match(save,/localStorage\.setItem\(LOCAL_DIRTY_KEY,'1'\)/);
});

test('local V3 metadata is persisted before every pending outbox enqueue',()=>{
  const block=source.slice(source.indexOf('function trackLocal('),source.indexOf('function showDiagnosticReport'));
  assert.ok(block.includes('persistMeta(result.meta);'));
  assert.ok(block.indexOf('persistMeta(result.meta);')<block.indexOf('V3.outbox.reconcile(pending)'));
  assert.ok(block.includes('trackLocalQueue.then(run,run)'));
  assert.ok(block.includes('pendingOperations'));
});
test('session setup requeues pending metadata before handing the session to bootstrap',()=>{
  const start=source.indexOf('BBSyncV3Engine.pendingOperations(ctx.meta,ctx.deviceId)');
  const end=source.indexOf('return V3.session;',start);
  assert.ok(start>=0&&end>start);
  assert.ok(start<end,'pending work must be requeued before session startup');
});
test('reconnect reuses the shared guarded flush path instead of starting a second send',()=>{
  const block=source.slice(source.indexOf('async function flushAfterReconnect'),source.indexOf("root.addEventListener('online'",source.indexOf('async function flushAfterReconnect')));
  assert.ok(block.includes('await flushNow()'));
  const flushStart=source.indexOf('function flushNow()');
  const flushEnd=source.indexOf('root.bbV3FlushNow=flushNow;',flushStart);
  const flush=source.slice(flushStart,flushEnd);
  assert.ok(flush.indexOf('await trackLocal(true)')>=0);
  assert.ok(flush.indexOf('await trackLocal(true)')<flush.indexOf('V3.session.flush()'));
});

test('remote app rendering does not track local state before new metadata is committed',()=>{
  const sessionStart=source.indexOf('V3.session=BBSyncV3Session.createSession({');
  assert.ok(sessionStart>=0,'v3 session setup must exist');
  const section=source.slice(sessionStart,source.indexOf('return V3.session;',sessionStart));
  assert.match(section,/beforeRemoteApply:async function\(\)\{[\s\S]*?await trackLocal\(true\)[\s\S]*?observed=trackLocalQueue[\s\S]*?observed===trackLocalQueue/,'remote journal entries must wait for all queued local tracking');
  const apply=section.match(/applyRemoteState:async function\(state\)\{([\s\S]*?)\n\s*\},/);
  assert.ok(apply,'session remote apply callback must exist');
  assert.doesNotMatch(apply[1],/trackLocal\(/,'tracking must wait until the updated metadata has been saved');
  assert.match(section,/afterApply:async function\(\)\{if\(FB\.v3Active\)\{try\{await trackLocal\(\);\}/);
});


test('large sync metadata is committed to IndexedDB rather than consuming localStorage quota',()=>{
  assert.match(source,/BBSyncV3Storage\.createMetaStore/);
  assert.match(source,/async function persistMeta\(meta\)[\s\S]*?await V3\.metaStore\.set\(meta,'meta'\)/);
  assert.match(source,/async function ensureMetaStore\(\)[\s\S]*?localStorage\.removeItem\('bb_sync_v3_meta'\)/);
  assert.doesNotMatch(source,/localStorage\.setItem\('bb_sync_v3_meta'/);
  const bootstrap=fs.readFileSync(path.join(__dirname,'../docs/sync-v3-bootstrap.js'),'utf8');
  assert.match(bootstrap,/async function startSession\(meta,status\)[\s\S]*?await options\.setMeta\(meta\)/);
  assert.match(bootstrap,/observedClock=Object\.keys\(clocks\)\.reduce[\s\S]*?core\.createClock\(id\(\),Math\.max\(savedClock,observedClock\)\)/);
});

test('conflicts are rendered with safe text nodes and require an explicit local-or-remote choice',()=>{
  assert.match(source,/function renderConflicts\(/);
  assert.match(source,/host\.textContent=''/);
  assert.match(source,/button\.textContent=choice\[1\]/);
  assert.match(source,/data-bbv3-resolve/);
  assert.match(source,/BBSyncV3Engine\.resolveConflict\(meta,key,choice/);
  assert.match(source,/V3\.clock\.observe\(resolved\.envelope\)/);
  assert.doesNotMatch(source,/host\.innerHTML/);
});

test('legacy save wrapper returns the real persistence result to V3 safety checks',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../docs/index.html'),'utf8');
  assert.ok(html.includes('var _fbSaveWrapped = save;\nsave = function () { fbTrackSettings(); fbTrackMaps(); return _fbSaveWrapped(); };'));
});
test('master publish and cloud adoption are guarded, validated, and backed up before replacement',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../docs/index.html'),'utf8');
  const publish=html.slice(html.indexOf('function fbPublishLocalMaster'),html.indexOf('function fbInitialConnectSync'));
  const adopt=html.slice(html.indexOf('function fbAdoptCloud'),html.indexOf('function fbReplaceCloudFromFile'));
  assert.ok(publish.includes('FB.v3Active || FB.v3Paused'));
  assert.ok(publish.includes('BBSyncV3Master.prepare'));
  assert.ok(publish.indexOf('fbDownloadJson(bundle')<publish.indexOf("fbDbFetch('PUT'"),'backup bundle must be triggered before master cloud write');
  assert.ok(publish.includes('BBSyncV3Master.replaceCloud('));
  assert.ok(publish.includes('write:function(document,etag){return fbDbFetch(\'PUT\',token,document,etag);}'));
  assert.ok(adopt.includes('BBSyncV3Master.validate'));
  assert.ok(adopt.indexOf('fbDownloadJson(localBackup')<adopt.indexOf('fbApplyPayloadToDevice'));
});
test('master action is visible and dispatches to the guarded local-master workflow',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../docs/index.html'),'utf8');
  assert.ok(html.includes('data-x="fbmasterlocal"'));
  assert.ok(html.includes("case 'fbmasterlocal': fbPublishLocalMaster(); break;"));
});

test('cloud-to-device replacement verifies local persistence and restores old data on failure',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../docs/index.html'),'utf8');
  const apply=html.slice(html.indexOf('function fbApplyPayloadToDevice'),html.indexOf('function fbAdoptCloud'));
  assert.ok(apply.includes("if (_save() === false) throw new Error("));
  assert.ok(apply.indexOf('var oldData = clone(ST.data)')<apply.indexOf('ST.data = Object.assign'));
  assert.ok(apply.indexOf('ST.data = oldData; ST.settings = oldSettings;')>apply.indexOf('catch (err)'));
  assert.ok(apply.includes('try { _save(); } catch (_) {}'));
});
test('both master replacement entry points pass the migration validator to the ETag-safe writer',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../docs/index.html'),'utf8');
  const file=html.slice(html.indexOf('function fbReplaceCloudData'),html.indexOf('function fbPublishLocalMaster'));
  const local=html.slice(html.indexOf('function fbPublishLocalMaster'),html.indexOf('function fbInitialConnectSync'));
  assert.ok(file.includes('prepared:prepared,migration:BBSyncV3Migration'));
  assert.ok(file.includes('BBSyncV3Master.replaceCloud('));
  assert.ok(local.includes('prepared:prepared,migration:BBSyncV3Migration'));
  assert.ok(file.includes('await confirmD('));
  assert.ok(local.includes('await confirmD('));
});

test('file-based cloud replacement rejects incomplete backups before asking to overwrite Firebase',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../docs/index.html'),'utf8');
  const read=html.slice(html.indexOf('function fbReplaceCloudFromFile'),html.indexOf('function fbReplaceCloudData'));
  assert.ok(read.includes("backup.app !== 'bimehban'"));
  assert.ok(read.includes("XCOLS.forEach(function (name)"));
  assert.ok(read.includes("if (!Array.isArray(data[name]))"));
  assert.ok(read.indexOf("XCOLS.forEach(function (name)")<read.indexOf("confirmD({"));
  assert.ok(read.includes('data.order'));
  assert.ok(read.includes('data.tomb'));
});


test('master normalization fills only missing legacy schema fields before validation',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../docs/index.html'),'utf8');
  const normalize=html.slice(html.indexOf('function fbNormalizeMasterSnapshot'),html.indexOf('function fbApplyPayloadToDevice'));
  assert.ok(normalize.includes('Object.assign(emptyD(), clone(source.data))'));
  assert.match(normalize,/if \(normalizedData\[name\] == null\) normalizedData\[name\] = \[\];/);
  assert.match(normalize,/if \(normalizedData\[name\] == null\) normalizedData\[name\] = \{\};/);
  assert.ok(normalize.includes('migrate();'));
});

test('legacy automatic sync refuses incomplete cloud snapshots before any merge or write',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../docs/index.html'),'utf8');
  const sync=html.slice(html.indexOf('function fbSync(force)'),html.indexOf('function fbDisconnect'));
  assert.ok(sync.indexOf('fbNormalizeCloudPayload(remote.payload)')>=0);
  assert.ok(sync.indexOf('BBSyncV3Master.validate(normalizedRemotePayload, BBSyncV3Migration)')<sync.indexOf('fbMergePayload(normalizedRemotePayload)'));
  assert.ok(sync.indexOf('BBSyncV3Master.validate(normalizedRemotePayload, BBSyncV3Migration)')<sync.indexOf("fbDbFetch('PUT', token, doc, etag)"));
  assert.ok(sync.includes("reason: 'invalid-cloud-master-structure'"));
});


test('cloud normalization restores Firebase-omitted empty arrays and maps without replacing real data',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../docs/index.html'),'utf8');
  const helper=html.slice(html.indexOf('function fbNormalizeCloudPayload'),html.indexOf('function fbApplyPayloadToDevice'));
  assert.ok(helper.includes('Object.assign(emptyD(), clone(source.data))'));
  assert.ok(helper.includes("if (normalized.data[name] == null) normalized.data[name] = [];"));
  assert.ok(helper.includes("if (normalized.data[name] == null) normalized.data[name] = {};"));
  assert.ok(helper.includes('return normalized;'));
  const adopt=html.slice(html.indexOf('function fbAdoptCloud()'),html.indexOf('function fbReplaceCloudFromFile'));
  assert.ok(adopt.indexOf('fbNormalizeCloudPayload(got.data.payload)')<adopt.indexOf('BBSyncV3Master.validate(normalizedCloudPayload'));
  assert.ok(adopt.includes('fbApplyPayloadToDevice(normalizedCloudPayload'));
  const sync=html.slice(html.indexOf('function fbSync(force)'),html.indexOf('function fbDisconnect'));
  assert.ok(sync.indexOf('fbNormalizeCloudPayload(remote.payload)')<sync.indexOf('BBSyncV3Master.validate(normalizedRemotePayload'));
  assert.ok(sync.indexOf('BBSyncV3Master.validate(normalizedRemotePayload')<sync.indexOf('fbMergePayload(normalizedRemotePayload)'));
});

test('cloud normalization refuses malformed non-empty collections and preserves available records',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../docs/index.html'),'utf8');
  const helper=html.slice(html.indexOf('function fbNormalizeCloudPayload'),html.indexOf('function fbApplyPayloadToDevice'));
  assert.match(helper,/if \(normalized\.data\[name\] == null\) normalized\.data\[name\] = \[\];[\s\S]*?if \(!Array\.isArray\(normalized\.data\[name\]\)\)/);
  assert.match(helper,/if \(!normalized\.data\[name\] \|\| typeof normalized\.data\[name\] !== 'object' \|\| Array\.isArray\(normalized\.data\[name\]\)\)/);
});


test('cloud normalizer restores omitted empty Firebase fields in memory and preserves non-empty data',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../docs/index.html'),'utf8');
  const start=html.indexOf('function fbNormalizeCloudPayload');
  const end=html.indexOf('function fbApplyPayloadToDevice',start);
  assert.ok(start>=0&&end>start,'cloud normalizer must exist');
  const source=html.slice(start,end).trim();
  const clone=value=>value==null?value:JSON.parse(JSON.stringify(value));
  const emptyD=()=>({customers:[],policies:[],types:[],rem:[],views:[],order:[],logos:{},tint:{},campaigns:[],claims:[],files:[],tomb:{}});
  const normalize=vm.runInNewContext('('+source+')',{clone,emptyD});
  const input={schema:2,settings:{theme:'dark'},data:{customers:[{id:'c1'}],policies:[{id:'p1'}],types:[],campaigns:[{id:'cmp1'}],claims:[],files:[],order:['c1'],tomb:{}}};
  const output=normalize(input);
  assert.deepEqual(Array.from(output.data.rem),[]);
  assert.deepEqual(Array.from(output.data.views),[]);
  assert.deepEqual(Object.keys(output.data.logos),[]);
  assert.deepEqual(Object.keys(output.data.tint),[]);
  assert.equal(output.data.customers[0].id,'c1');
  assert.equal(output.data.policies[0].id,'p1');
  assert.deepEqual(output.data.campaigns,[{id:'cmp1'}]);
  assert.equal(input.data.rem,undefined,'source cloud payload must not be mutated');
  assert.throws(()=>normalize({settings:{},data:{customers:'not-an-array'}}),/customers/);
});


test('cloud normalizer restores Firebase-omitted nested empty arrays without mutating cloud rows',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../docs/index.html'),'utf8');
  const start=html.indexOf('function fbNormalizeCloudPayload');
  const end=html.indexOf('function fbApplyPayloadToDevice',start);
  assert.ok(start>=0&&end>start,'cloud normalizer must exist');
  const source=html.slice(start,end).trim();
  const clone=value=>value==null?value:JSON.parse(JSON.stringify(value));
  const emptyD=()=>({customers:[],policies:[],types:[],rem:[],views:[],order:[],logos:{},tint:{},campaigns:[],claims:[],files:[],tomb:{}});
  const normalize=vm.runInNewContext('('+source+')',{clone,emptyD});
  const sourcePolicy={id:'p1',number:'POL-1',installments:[{id:'i1',amount:100,paid:false}]};
  const input={schema:2,settings:{theme:'dark'},data:{
    customers:[{id:'c1',name:'مشتری',fields:[]}],
    policies:[sourcePolicy,{id:'p2',number:'POL-2'}],
    types:[{id:'t1',name:'ثالث'}],
    rem:[],views:[],campaigns:[],claims:[],files:[],order:['c1'],logos:{},tint:{},tomb:{}
  }};
  const output=normalize(input);
  assert.deepEqual(Array.from(output.data.policies[1].installments),[]);
  assert.deepEqual(Array.from(output.data.policies[1].fields),[]);
  assert.deepEqual(Array.from(output.data.policies[0].installments),sourcePolicy.installments);
  assert.deepEqual(Array.from(output.data.policies[0].fields),[]);
  assert.deepEqual(Array.from(output.data.customers[0].interactions),[]);
  assert.deepEqual(Array.from(output.data.customers[0].notesLog),[]);
  assert.deepEqual(Array.from(output.data.types[0].docs),[]);
  assert.equal(input.data.policies[1].installments,undefined,'source Firebase payload must remain untouched');
  assert.equal(input.data.customers[0].interactions,undefined,'source customer row must remain untouched');
  assert.throws(()=>normalize({settings:{},data:{customers:[],policies:[{id:'p',installments:'not-an-array'}]}}),/installments/);
  assert.throws(()=>normalize({settings:{},data:{customers:[{id:'c',fields:{}}]}}),/fields/);
  assert.throws(()=>normalize({settings:{},data:{types:[{id:'t',docs:{}}]}}),/docs/);
});

test('installment SMS preview tolerates rows where Firebase omitted an empty installments array',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../docs/index.html'),'utf8');
  const fn=html.slice(html.indexOf('function sampleCtx(inst)'),html.indexOf('function tplPreview'));
  assert.ok(fn.includes('Array.isArray(x.installments)'));
  const clone=value=>value==null?value:JSON.parse(JSON.stringify(value));
  const context={
    D:()=>({customers:[],policies:[{id:'p1'}]}),near:()=>null,cust:()=>null,
    ctxInst:()=>null,ctxRenew:()=>null,addY:()=> '2026-01-01',today:()=> '2025-01-01',
    fj:x=>x,addM:()=> '2025-02-01',agentName:()=> 'نمایندگی'
  };
  const sample=vm.runInNewContext('('+fn+')',context);
  assert.equal(sample(true).name,'مشتری گرامی');
});

test('customer creation and edit call the follow-up helper through its exported app-scope reference',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../docs/index.html'),'utf8');
  assert.match(html,/window\.syncCustomerFollow\s*=\s*function\(c\)\s*\{/);
  assert.match(html,/window\.syncCustomerFollow\(c\);/);
  assert.match(html,/window\.syncCustomerFollow\(nc\);/);
  assert.doesNotMatch(html,/(?<!window\.)syncCustomerFollow\((?:c|nc)\);/);
});

test('local tracking is serialized and reconciles stale outbox entries from persisted metadata',()=>{
  const track=source.slice(source.indexOf('var trackLocalQueue='),source.indexOf('function showDiagnosticReport'));
  assert.ok(track.includes('trackLocalQueue.then(run,run)'));
  assert.ok(track.includes('await persistMeta(result.meta)'));
  assert.ok(track.includes('V3.outbox.reconcile(pending)'));
  assert.ok(track.indexOf('persistMeta(result.meta)')<track.indexOf('V3.outbox.reconcile(pending)'));
  assert.match(source,/V3\.outbox\.reconcile\(BBSyncV3Engine\.pendingOperations\(ctx\.meta,ctx\.deviceId\)\)/);
});

test('v3 saves call the legacy tracker through an explicit cross-script bridge',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../docs/index.html'),'utf8');
  assert.match(html,/window\.bbV3TrackLegacyChanges\s*=\s*function\s*\(\)\s*\{\s*xtrack\(\);\s*\}/);
  assert.match(source,/root\.bbV3TrackLegacyChanges\(\)/);
  assert.doesNotMatch(source,/try\s*\{\s*xtrack\(\);/);
});

test('customer create and edit never report success when local persistence returns false',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../docs/index.html'),'utf8');
  assert.match(html,/function commit\(\) \{ var persisted = save\(\); render\(\); return persisted !== false; \}/);
  const start=html.indexOf("if (f.id === 'fc') {");
  const end=html.indexOf("} else if (f.id === 'fp') {",start);
  assert.ok(start>=0&&end>start,'customer form submit handler must exist');
  const customer=html.slice(start,end);
  assert.equal((customer.match(/if \(commit\(\) === false\)/g)||[]).length,2,'both create and edit must check the actual persistence result');
  assert.match(customer,/ST\.data = previousCustomerState; xrebuild\(\); render\(\);/);
  assert.match(customer,/ثبت مشتری در حافظه گوشی تأیید نشد/);
});


test('deleted-customer dependencies are visible for review and excluded from valid portfolio ratios',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../docs/index.html'),'utf8');
  assert.match(html,/function orphanPolicyList\(\)/);
  const overview=html.slice(html.indexOf('function bbtOverview()'),html.indexOf('function bbtPolicySearchData'));
  assert.match(overview,/bb-orphan-policy-panel/);
  assert.match(overview,/orphanPolicyList\(\)/);
  assert.match(overview,/orphanRows\.length/);
  assert.match(html,/data-a="delpol" data-id=/);
  const port=html.slice(html.indexOf('function portData(mode)'),html.indexOf('function donut('));
  assert.match(port,/linkedPolicies = allPolicies\.filter\(function \(p\) \{ return !!cust\(p\.customerId\); \}\)/);
  assert.match(port,/orphans: orphanCount/);
  const dashboard=html.slice(html.indexOf('function bbDashPortfolio()'),html.indexOf('function bbDashBrandRows()'));
  assert.match(dashboard,/بیمه‌نامه بدون مشتری در بخش ابزار قابل بررسی است/);
});

test('closure-local manual, reconnect, visibility and timer sync never use legacy full-state sync after v3 activation',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../docs/index.html'),'utf8');
  const initial=html.slice(html.indexOf('function fbInitialConnectSync()'),html.indexOf('function fbMergePayload'));
  const legacy=html.slice(html.indexOf('function fbSync(force)'),html.indexOf('function fbDisconnect'));
  assert.ok(initial.indexOf("localStorage.getItem('bb_sync_v3_active')")<initial.indexOf('fbGetToken(false)'));
  assert.ok(initial.includes('window.bbV3Activate()'));
  assert.ok(initial.includes("localStorage.getItem('bb_sync_v3_paused')"));
  assert.ok(legacy.indexOf("localStorage.getItem('bb_sync_v3_active')")<legacy.indexOf('fbGetToken(false)'));
  assert.ok(legacy.includes('window.bbV3FlushNow()'));
  assert.ok(legacy.includes("localStorage.getItem('bb_sync_v3_paused')"));
  assert.match(html,/window\.bbV3SyncRequest\s*=\s*function\(force\)\s*\{\s*return fbSync\(!!force\);\s*\}/);
  assert.ok(html.includes("case 'syncnow': (window.bbV3SyncRequest ? window.bbV3SyncRequest(true) : fbSync(true))"),'manual Sync Now must pass through the guarded closure-local function');
});


test('resolving a customer conflict triggers dependency tracking before the next flush',()=>{
  const start=source.indexOf('async function resolveConflict(');
  const end=source.indexOf('function errorMessage(',start);
  assert.ok(start>=0&&end>start,'conflict resolution handler must exist');
  const block=source.slice(start,end);
  assert.ok(block.indexOf('await trackLocal(true)')<block.indexOf('await V3.session.flush()'));
});

test('manual incremental flush serializes activation, persists local changes, and drains only the v3 session',()=>{
  assert.match(source,/var activationPromise=null(?:,flushPromise=null)?;[\s\S]*?if\(activationPromise\)return activationPromise/);
  const start=source.indexOf('function flushNow()');
  const end=source.indexOf('root.bbV3FlushNow=flushNow;',start);
  assert.ok(start>=0&&end>start,'v3 flush bridge must be exported');
  const block=source.slice(start,end);
  assert.match(block,/if\(!navigator\.onLine\)[\s\S]*?return Promise\.resolve\(\{status:'offline'\}\)/);
  assert.ok(block.indexOf('await activate()')<block.indexOf('await trackLocal(true)'));
  assert.ok(block.indexOf('await trackLocal(true)')<block.indexOf('await V3.session.flush()'));
  assert.doesNotMatch(block,/fbSync\(|xsync\(/);
});

test('the exported sync wrappers forward active requests to the incremental session instead of dropping them',()=>{
  const start=source.indexOf('var oldSync=fbSync;');
  const end=source.indexOf('var oldConnect=fbConnect;',start);
  assert.ok(start>=0&&end>start,'exported Firebase wrappers must exist');
  const block=source.slice(start,end);
  assert.match(block,/fbSync=function\(force\)\{[\s\S]*?if\(FB\.v3Active\)[\s\S]*?root\.bbV3FlushNow\(\)[\s\S]*?if\(FB\.v3Paused\)return Promise\.resolve\(\)[\s\S]*?oldSync\.apply/);
  assert.match(block,/fbInitialConnectSync=function\(\)\{\s*if\(FB\.v3Active\)return activate\(\);\s*if\(FB\.v3Paused\)return Promise\.resolve\(\)/);
});

test('automatic online/visibility/timer sync wrapper forwards active requests to v3 flush',()=>{
  const start=source.indexOf('var oldSave=save,oldXsync=xsync;');
  const end=source.indexOf('save=function(){',start);
  assert.ok(start>=0&&end>start,'automatic sync wrapper must exist');
  const block=source.slice(start,end);
  assert.match(block,/xsync=function\(\)\{[\s\S]*?if\(FB\.v3Active\)[\s\S]*?root\.bbV3FlushNow\(\)[\s\S]*?if\(FB\.v3Paused\)[\s\S]*?oldXsync\.apply/);
  assert.match(block,/root\.xsync=xsync/);
});

test('manual and reconnect flush requests share one in-flight incremental send',()=>{
  assert.match(source,/var activationPromise=null,flushPromise=null/);
  const start=source.indexOf('function flushNow()');
  const end=source.indexOf('root.bbV3FlushNow=flushNow;',start);
  assert.ok(start>=0&&end>start);
  const block=source.slice(start,end);
  assert.match(block,/if\(flushPromise\)return flushPromise/);
  assert.match(block,/flushPromise\.then\(function\(result\)\{flushPromise=null/);
  const reconnect=source.slice(source.indexOf('async function flushAfterReconnect()'),source.indexOf("root.addEventListener('online'",source.indexOf('async function flushAfterReconnect()')));
  assert.ok(reconnect.includes('await flushNow()'),'reconnect handling should share the same guarded flush operation');
});



test('diagnostic report keeps copy visible, supports mobile clipboard fallback, and has an accessible close control',()=>{
  const start=source.indexOf('function showDiagnosticReport(');
  const end=source.indexOf('async function diagnose()',start);
  assert.ok(start>=0&&end>start,'diagnostic report renderer must exist');
  const dialog=source.slice(start,end);
  assert.match(dialog,/bbv3-report-close/);
  assert.match(dialog,/bbv3-report-copy/);
  assert.match(dialog,/headingRow\.append\(heading,close\)/);
  assert.match(dialog,/actions\.append\(copy,feedback\)/);
  assert.match(dialog,/navigator\.clipboard&&navigator\.clipboard\.writeText/);
  assert.match(dialog,/document\.execCommand\('copy'\)/);
  assert.match(dialog,/e\.key==='Escape'/);
});

test('Firebase refresh-token calls are shared across parallel peer streams and time-bounded',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../docs/index.html'),'utf8');
  const start=html.indexOf('function fbGetToken(force)');
  const end=html.indexOf('function fbDbUrl',start);
  assert.ok(start>=0&&end>start,'Firebase token helper must exist');
  const block=html.slice(start,end);
  assert.match(block,/if\s*\(FB\.tokenPromise\)\s*return FB\.tokenPromise/);
  assert.match(block,/FB\.tokenPromise\s*=\s*request\.then/);
  assert.match(block,/AbortController/);
  assert.match(block,/۲۰ ثانیه/);
  assert.match(block,/syncNetworkError\s*=\s*true/);
});


test('only explicit UI delete actions can authorize V3 tombstones; missing rows are restored first',()=>{
  assert.match(source,/var DELETE_INTENTS_KEY='bb_sync_v3_delete_intents'/);
  assert.match(source,/root\.bbV3AuthorizeRecordDeletions=authorizeRecordDeletions/);
  assert.match(source,/BBSyncV3Engine\.trackData\(ST\.data,meta,V3\.clock,ST\.settings,\{authorizedDeletes:deleteIntents\}\)/);
  assert.match(source,/var hasRestored=.*result\.cascaded&&result\.cascaded\.length/);
  assert.match(source,/if\(hasRestored\|\|hasCascaded\)[\s\S]*?root\.bbV3TrackLegacyChanges\(\)[\s\S]*?_save\(\)===false/);
  assert.match(source,/وابستگی‌های مشتری حذف‌شده نیز به‌صورت امن پاک‌سازی شدند/);
  assert.match(source,/clearProcessedDeleteIntents\(result\)/);
  const html=fs.readFileSync(path.join(__dirname,'../docs/index.html'),'utf8');
  assert.match(html,/function authorizeSyncDeletes\(items\)/);
  assert.match(html,/authorizeSyncDeletes\(deleteItems\)/);
  assert.match(html,/authorizeSyncDeletes\(claimDeleteItems\)/);
  assert.match(html,/function authorizeReplacementDeletes\(nextData\)/);
  assert.match(html,/authorizeReplacementDeletes\(d\)/);
  assert.match(html,/authorizeReplacementDeletes\(replacement\)/);
  assert.match(html,/function restore\(file\)[\s\S]*?authorizeReplacementDeletes\(d\)/);
  assert.match(html,/function wipe\(\)[\s\S]*?authorizeReplacementDeletes\(replacement\)/);
  assert.match(html,/function doSeed\(\)[\s\S]*?authorizeReplacementDeletes\(replacement\)/);
  assert.match(html,/window\.syncCustomerFollow = function\(c\)[\s\S]*?authorizeSyncDeletes\(\[\{collection:'rem',id:c\.followReminderId\}\]\)/);
  assert.match(html,/sync-v3-engine\.js\?v=sync-v3-r61/);
  assert.match(html,/sync-v3-bootstrap\.js\?v=sync-v3-r61/);
  assert.match(html,/sync-v3-app\.js\?v=sync-v3-r61-ui2/);
});
