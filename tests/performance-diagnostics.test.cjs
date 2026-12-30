'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../docs/performance-diagnostics.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '../docs/index.html'), 'utf8');
const sw = fs.readFileSync(path.join(__dirname, '../docs/service-worker.js'), 'utf8');
const receiver = fs.readFileSync(path.join(__dirname, '../supabase/functions/receive-performance-report/index.ts'), 'utf8');

test('diagnostics module is loaded after the app and sync modules without changing sync URLs', () => {
  assert.ok(html.includes('<script src="./performance-diagnostics.js?v=diag-13"></script>'));
  assert.ok(html.indexOf('sync-v3-event-log.js') < html.indexOf('performance-diagnostics.js'));
  for (const asset of ['./sync-v3-core.js','./sync-v3-transport.js','./sync-v3-session.js']) {
    assert.ok(sw.includes("'" + asset + "'"), 'existing sync asset preserved: ' + asset);
  }
  assert.ok(sw.includes('./performance-diagnostics.js?v=diag-13'));
  assert.ok(sw.includes('dossier-r300'), 'service worker cache must be bumped for the updated diagnostic client');
});

test('every versioned local script is precached with its exact query-string cache key', () => {
  const scriptUrls = Array.from(html.matchAll(/<script\s+src=["']([^"']+)["']/g), match => match[1]);
  const versionedLocalScripts = scriptUrls.filter(src => src.startsWith('./') && src.includes('?v='));
  assert.ok(versionedLocalScripts.length > 0, 'versioned local scripts must be present in the app shell');
  for (const asset of versionedLocalScripts) {
    assert.ok(sw.includes("'" + asset + "'"), 'service worker must precache exact versioned URL: ' + asset);
  }
  assert.ok(sw.includes("'./sync-v3-engine.js?v=sync-v3-r61'"), 'r61 engine URL must be cached with its query string');
  assert.ok(sw.includes("'./sync-v3-bootstrap.js?v=sync-v3-r61'"), 'r61 bootstrap URL must be cached with its query string');
});

test('diagnostics code parses and exposes a versioned, opt-in API', () => {
  assert.doesNotThrow(() => new vm.Script(source));
  assert.match(source, /VERSION = '1.6.0'/);
  assert.match(source, /MAX_UPLOAD_CHARS\s*=\s*240000/);
  assert.match(source, /uploadBody\.length > MAX_UPLOAD_CHARS/);
  assert.match(source, /body: uploadBody/);
  assert.ok(source.includes('data-pd-version dir="ltr">نسخه ابزار '), 'tool version must be visible in the diagnostic panel');
  assert.ok(source.includes("' + VERSION + '</small>"), 'visible tool version must come from the runtime version constant');
  assert.match(source, /SESSION_MS\s*=\s*180000/);
  assert.match(source, /window\.BBPerfDiag\s*=/);
  assert.match(source, /function safeRenderCaller/);
  assert.match(source, /slowEventGroups/);
  assert.match(source, /long-animation-frame/);
  assert.match(source, /long-frame-script/);
  assert.match(source, /forcedStyleAndLayoutDuration/);
  assert.match(receiver, /\"long-frame-script\"/);
  assert.match(receiver, /topLongFrameScripts/);
  assert.match(source, /roots: roots\.join/);
  assert.match(source, /domScrollRegion/);
  assert.match(receiver, /maxDurationMs/);
  assert.match(receiver, /structuralDetailKeys/);
  assert.match(source, /recordSyncPhase: function \(phase, durationMs\)/);
  assert.match(receiver, /"sync-phase"/);
  assert.match(receiver, /slowInteractionSamples/);
  assert.match(receiver, /version: toolVersion/);
  assert.match(source, /data-pd-start/);
  assert.match(source, /data-pd-repo/);
  assert.match(source, /data-pd-stop/);
  assert.match(source, /function setUploadStatus/);
  assert.match(source, /role="status" aria-live="polite"/);
  assert.match(source, /var sendInFlight = false/);
  assert.match(source, /bbpd-sent-report:/);
  assert.ok(receiver.includes('session_id=eq.'), 'server must query the stored session before inserting a report');
  assert.match(receiver, /duplicate: isDuplicate/);
  assert.match(receiver, /existingArchiveResponse/);
});


test('oversized upload keeps high-value events and stays below the receiver byte limit', () => {
  const startedAt = '2026-12-30T08:00:00.000Z';
  const types = ['scroll','long-animation-frame','long-frame-script','slow-render','frame-stall','javascript-error','sync-phase'];
  const largeLabel = (char) => char.repeat(170);
  const events = Array.from({ length: 1800 }, (_, index) => ({
    t: index,
    at: startedAt,
    type: index === 0 ? 'session-start' : (index === 1 ? 'javascript-error' : types[index % types.length]),
    page: 'customers',
    detail: {
      caller: largeLabel('c'),
      roots: largeLabel('r'),
      region: largeLabel('g'),
      source: largeLabel('s'),
      function: largeLabel('f'),
      invoker: largeLabel('i'),
      phase: 'trackLocal.trackData',
      durationMs: 180
    }
  }));
  const raw = {
    tool: { version: '1.6.0' },
    session: { id: 'pd-bulk-test-0001', startedAt, durationMs: 180000 },
    environment: { userAgent: 'Mozilla/5.0 Chrome/138.0.0.0', platform: 'Linux' },
    metrics: {},
    summary: { droppedEvents: 0, topRenderCallers: [], topLongFrameScripts: [] },
    events,
    previousSession: null
  };
  const functionStart = source.indexOf('  function uploadSafeReport()');
  const functionEnd = source.indexOf('  function sendReport()', functionStart);
  assert.ok(functionStart >= 0 && functionEnd > functionStart, 'upload sanitizer function must be present');
  const sandbox = { report: () => raw, navigator: { userAgent: raw.environment.userAgent }, VERSION: '1.6.0', MAX_UPLOAD_CHARS: 240000 };
  vm.runInNewContext(source.slice(functionStart, functionEnd) + String.fromCharCode(10) + 'this.uploadSafeReport = uploadSafeReport;', sandbox);
  const payload = sandbox.uploadSafeReport();
  const body = JSON.stringify(payload);
  assert.ok(body.length <= 240000, 'upload JSON must stay below the 300 KB server limit with a safety margin');
  assert.ok(payload.summary.droppedEvents > 0, 'trimmed events must be accounted for');
  assert.ok(payload.events.some(event => event.type === 'session-start'), 'session marker must survive trimming');
  assert.ok(payload.events.some(event => event.type === 'javascript-error'), 'JavaScript errors must survive trimming');
  assert.ok(payload.events.some(event => event.type === 'long-frame-script'), 'long-frame attribution must survive trimming');
  assert.ok(payload.events.some(event => event.type === 'scroll'), 'scroll evidence must survive trimming');
  assert.ok(payload.events.some(event => event.type === 'sync-phase' && event.detail.phase === 'trackLocal.trackData' && event.detail.durationMs === 180), 'sync phase names and durations must survive upload sanitization');
  assert.ok(payload.events.length < events.length, 'only excess events should be trimmed');
});

test('privacy guards never serialize form field values or customer records', () => {
  assert.match(source, /valueCaptured:\s*false/);
  assert.match(source, /fieldValuesCaptured:\s*false/);
  assert.match(source, /متن خطا برای حفظ حریم خصوصی حذف شد/);
  assert.match(source, /safeResourceName/);
  assert.match(source, /customerOrPolicyDataCaptured:\s*false/);
  assert.doesNotMatch(source, /target\.value/);
  assert.doesNotMatch(source, /ST\.data/);
  assert.doesNotMatch(source, /localStorage/);
});

test('performance probes cover long tasks, slow frames, layout shifts and render duration', () => {
  for (const token of ['longtask','layout-shift','frame-stall','slow-render','resource-timing','dom-batch','unhandled-rejection','app-reported-error','keyboard-navigation','form-submit','previousSession','function diagnosis(existingSummary)','data-pd-diagnosis']) {
    assert.ok(source.includes(token), 'missing diagnostic signal: ' + token);
  }
});

test('recording is time-bounded and stops observers and animation frames', () => {
  assert.match(source, /window\.setTimeout\(stop,\s*SESSION_MS\)/);
  assert.match(source, /observer\.disconnect/);
  assert.match(source, /cancelAnimationFrame/);
});

test('customer-page render probes use the private opt-in bridge and restore scoped functions', () => {
  for (const name of ['pCustomers','custResults','refreshCust','filtered','drawDrawer']) {
    assert.ok(source.includes("'" + name + "'"), 'missing customer operation probe: ' + name);
  }
  assert.ok(html.includes('window.__BBPerfOperations ='));
  assert.ok(html.includes("wrap('xafter'"));
  assert.ok(html.includes("wrap('applyCurrencyLabels'"));
  assert.ok(html.includes("wrap('refreshMoneyWords'"));
  assert.ok(html.includes('window.__BBPerfMoneyOperations ='));
  assert.ok(html.includes("measure('decorateMoney'"));
  assert.ok(html.includes('PF.customers'));
  assert.ok(html.includes('custResults = fn'));
  assert.ok(html.includes('refreshCust = fn'));
  assert.ok(html.includes('filtered = fn'));
  assert.ok(html.includes('drawDrawer = fn'));
  assert.ok(source.includes('function startOperationProbes()'));
  assert.ok(source.includes('function stopOperationProbes()'));
  assert.ok(source.includes('window.__BBPerfOperations'));
  assert.ok(source.includes('window.__BBPerfMoneyOperations'));
  for (const name of ['xafter','applyCurrencyLabels','refreshMoneyWords','bbApplyDashboardLayout','bbBindOrderEditors','fab','bbTrafficCentralStart','decorateMoney']) {
    assert.ok(source.includes("'" + name + "'"), 'missing render phase probe: ' + name);
  }
  assert.ok(source.includes('bridge.start(recordOperation)'));
  assert.ok(source.includes('caller: \'operation:\' + name'));
  assert.ok(source.includes('operationCalls: operationEvents.length'));
  assert.ok(source.includes('slowOperations: slowOperations'));
  assert.ok(source.includes('topOperations: topOperations'));
  assert.ok(html.includes("var pageRenderers = ['dashboard','tools','customers','reminders','campaigns','installments','claims','docs','types','settings']"));
  assert.ok(html.includes("wrap('page:' + page"));
  for (const name of ['page:dashboard','page:tools','page:customers','page:reminders','page:campaigns','page:installments','page:claims','page:docs','page:types','page:settings','navs','bbInvalidateRenderCaches']) {
    assert.ok(source.includes("'" + name + "'"), 'missing diagnostic allowlist entry: ' + name);
  }
  for (const name of ['navs','bbInvalidateRenderCaches']) {
    assert.ok(html.includes("wrap('" + name + "'"), 'missing pre-render probe: ' + name);
  }
  assert.ok(source.includes('عملیات سنگین رابط کاربری'));
});

test('the diagnostic interface mounts on demand inside the AI Center and remains responsive on phones', () => {
  assert.match(source, /function mountPanel\(container\)/);
  assert.match(source, /mount:\s*mountPanel/);
  assert.match(source, /function mountPanel\(container\)/);
  assert.doesNotMatch(source, /panelObserver\.observe/);
  assert.match(source, /@media\(max-width:700px\)/);
  assert.match(source, /#bbpd-panel/);
});


test('diagnostic panel work is throttled and summaries are reused',()=>{
  assert.match(source, /var panelRefreshTimer = 0/);
  assert.match(source, /window\.setTimeout\(function \(\) \{[\s\S]*?refreshPanel\(\);[\s\S]*?\}, 750\)/);
  assert.match(source, /if \(panelRefreshTimer\) window\.clearTimeout\(panelRefreshTimer\)/);
  assert.match(source, /function diagnosis\(existingSummary\)/);
  assert.match(source, /var sum = summary\(\);[\s\S]*?summary: sum,[\s\S]*?diagnosis: diagnosis\(sum\)/);
  assert.match(source, /diagnosis\(sum\)\.slice\(0, 4\)/);
  assert.doesNotMatch(source, /var paintPending = false/);
});

test('diagnostic page attribution falls back to safe app routes and server preserves route categories',()=>{
  for(const [route,label] of [['customers','مشتریان'],['reminders','یادآوری‌ها'],['claims','خسارت'],['tools','ابزار و گزارش'],['campaigns','کمپین‌ها'],['docs','مدارک لازم'],['types','انواع بیمه']]){
    assert.ok(source.includes(route + ': ' + "'" + label + "'"),'missing route attribution '+route);
  }
  for(const category of ['installments','reminders','claims','tools-reports','campaigns','documents','insurance-types']){
    assert.ok(receiver.includes('return "' + category + '"'),'missing server page category '+category);
  }
});
