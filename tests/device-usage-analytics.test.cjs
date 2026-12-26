'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

const html=fs.readFileSync(path.join(__dirname,'../docs/index.html'),'utf8');
const sw=fs.readFileSync(path.join(__dirname,'../docs/service-worker.js'),'utf8');

function section(start,end){
  const a=html.indexOf(start),b=html.indexOf(end,a+start.length);
  assert.ok(a>=0&&b>a,'missing source section '+start);
  return html.slice(a,b);
}

test('device usage reports reuse the existing stable sync device id and stay outside business data',()=>{
  const report=section('/* ---- Central per-device usage reporting','function bbTrafficEnsureCss()');
  assert.ok(report.includes("getDeviceId(localStorage, window.crypto)"));
  assert.ok(report.includes("'bb_sync_v3_device'"));
  assert.ok(report.includes("'bimehban/shared/v3Ready/devices/' + id + '/usage'"));
  assert.ok(!report.includes('bbV3SyncRequest')&&!report.includes('fbSync(true)')&&!report.includes('D().policies')&&!report.includes('ST.data'));
});

test('per-device usage uploads only changed daily buckets and does not recursively count its own requests',()=>{
  const report=section('/* ---- Central per-device usage reporting','function bbTrafficEnsureCss()');
  for(const token of ['pendingDays','offset = 35','method: method || \'GET\'','lastSentAt','15 * 60 * 1000','PATCH']) {
    assert.ok(report.includes(token),'missing incremental usage behavior '+token);
  }
  assert.ok(report.includes('deliberately excluded'),'the usage reporter must not inflate its own traffic counters');
  assert.ok(report.includes("if (ui.page === 'dashboard') bbTrafficCentralRefresh(false);"),'dashboard usage should refresh periodically without polling on every other page');
  assert.ok(report.includes("xs(BB_TRAFFIC_CENTRAL_SYNC_KEY, updated)"),'upload watermark must be saved only after a successful Firebase write');
});

test('usage dashboard provides individual device tabs, aggregate comparison, range selectors and charts',()=>{
  const panel=section('function bbTrafficSection() {','function pDashMobile()');
  for(const token of ['data-a="trafficdevice"','data-a="trafficcentralrefresh"','مجموع دستگاه‌ها','مقایسه مصرف دستگاه‌ها','bb-traffic-donut','var donutBackground = totals.total ?','bb-traffic-share-track','bb-traffic-device-compare','data-a="trafficrange"','bbTrafficTotalsFromDays']) {
    assert.ok(panel.includes(token),'missing device usage dashboard feature '+token);
  }
  const css=section('function bbTrafficEnsureCss() {','function bbTrafficSection() {');
  for(const token of ['bb-traffic-device-tabs','bb-traffic-device-compare','bb-traffic-donut','@media(max-width:620px)','@media(max-width:380px)']) {
    assert.ok(css.includes(token),'missing responsive premium chart styling '+token);
  }
  assert.ok(html.includes('گزارش مصرف اینترنت دستگاه‌ها'));
});

test('central usage reporting is independent from the existing incremental sync implementation',()=>{
  const syncApp=fs.readFileSync(path.join(__dirname,'../docs/sync-v3-app.js'),'utf8');
  const syncTransport=fs.readFileSync(path.join(__dirname,'../docs/sync-v3-transport.js'),'utf8');
  assert.ok(syncApp.includes("'/bimehban/shared'")&&syncApp.includes("base+'/v3'"));
  assert.ok(syncTransport.includes('onTraffic')&&syncTransport.includes('traffic(\'up\''));
  assert.ok(!section('/* ---- Central per-device usage reporting','function bbTrafficEnsureCss()').includes('BBSyncV3Session'));
});

test('the PWA cache is versioned for the new usage analytics panel',()=>{
  assert.ok(sw.includes('bimehban-pro-enterprise-v138-customer-cards-mobile-portrait-runtime-meta'));
  assert.ok(!sw.includes('bimehban-pro-enterprise-v120-command-center-hero-balance'));
});
