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

test('GitHub API request and response sizes are counted locally per existing device',()=>{
  const add=section('function bbGithubTrafficAdd(kind, bytes)','function bbTrafficCentralFetch(force)');
  assert.ok(html.includes(\"var BB_GITHUB_TRAFFIC_KEY = 'bb_github_traffic_v1'\"));
  assert.ok(add.includes(\"xs(BB_GITHUB_TRAFFIC_KEY, record)\"));
  assert.ok(add.includes('day[kind] = Math.max(0, +day[kind] || 0) + Math.max(0, +bytes || 0)'));
  const api=section('function bbGithubJson(url)','function bbResourcePatch(loading)');
  assert.ok(api.includes(\"bbGithubTrafficAdd('up', bbTrafficBytes(url))\"));
  assert.ok(api.includes(\"bbGithubTrafficAdd('down', bbTrafficBytes(raw))\"));
  assert.ok(api.includes(\"return r.text().then(function (raw)\"));
});

test('GitHub usage is stored separately from Firebase transfer counters and merged centrally',()=>{
  const upload=section('function bbGithubTrafficAdd(kind, bytes)','function bbTrafficCentralFetch(force)');
  assert.ok(upload.includes('var pendingGithubDays = {}'));
  assert.ok(upload.includes('payload.githubDays = githubSnapshot'));
  assert.ok(upload.includes(\"var path = 'bimehban/shared/v3Ready/devices/' + id + '/usage'\"));
  assert.ok(upload.includes('githubDays: Object.assign({}, sentGithubDays)'));
  const rows=section('function bbTrafficCentralDeviceRows()','function bbTrafficEnsureCss()');
  assert.ok(rows.includes('usage.githubDays'));
  assert.ok(rows.includes('githubDays: githubDays'));
  assert.ok(rows.includes(\"BB_GITHUB_TRAFFIC_KEY, { days: {} }\"));
  assert.ok(!upload.includes('bbV3SyncRequest')&&!upload.includes('fbSync(true)'));
});

test('GitHub current repository and artifact storage are calculated without claiming account quota',()=>{
  const loader=section('function bbPlatformMetricsLoad(force)','function bbResourcePatch(loading)');
  for(const token of ['repoData.size','active.reduce','visibleBytes: repoBytes + artifactBytes','expiredArtifactCount','repoStars','6 * 60 * 60 * 1000']) {
    assert.ok(loader.includes(token),'missing GitHub storage metric '+token);
  }
  const panel=section('function bbResourcePanel() {','function bbDashTrendChart(a, mobile)');
  for(const token of ['مجموع فضای قابل‌اندازه‌گیری همین مخزن','bb-gh-repo-size','bb-gh-artifact-size','bb-gh-plan-grid','۵۰۰ مگابایت','۱ گیگابایت','۲ گیگابایت','۵۰ گیگابایت','طرح فعلی حساب از API عمومی مخزن قابل تشخیص نیست','فضای مشترک با GitHub Packages','/graphs/traffic','github.com/settings/billing']) {
    assert.ok(panel.includes(token),'GitHub resource panel missing '+token);
  }
  assert.ok(panel.includes('bbGithubTrafficSection()'),'GitHub resource panel must include per-device API usage');
});

test('GitHub API usage panel has aggregate/device tabs, ranges and charts',()=>{
  const panel=section('function bbGithubTrafficSection() {','function bbResourcePanel() {');
  for(const token of ['githubtrafficdevice','githubtrafficrange','مجموع دستگاه‌ها','مقایسه تبادل API گیت‌هاب','bb-traffic-donut','bb-traffic-share-track','bb-traffic-history','درخواست GitHub API']) {
    assert.ok(panel.includes(token),'GitHub API analytics missing '+token);
  }
  const css=section('function bbTrafficEnsureCss() {','function bbTrafficSection() {');
  for(const token of ['bb-gh-overview','bb-gh-storage-donut','bb-gh-plan-grid','bb-gh-api-shell','@media(max-width:767px)','@media(max-width:380px)']) {
    assert.ok(css.includes(token),'GitHub panel visual styling missing '+token);
  }
});

test('GitHub telemetry stays separate from customer, policy and incremental-sync code',()=>{
  const report=section('function bbGithubTrafficAdd(kind, bytes)','function bbTrafficEnsureCss()');
  for(const forbidden of ['D().customers.push','D().policies.push','ST.data.customers','ST.data.policies','BBSyncV3Session']) {
    assert.ok(!report.includes(forbidden),'GitHub usage telemetry must not write business or sync records: '+forbidden);
  }
  const syncApp=fs.readFileSync(path.join(__dirname,'../docs/sync-v3-app.js'),'utf8');
  assert.ok(syncApp.includes(\"base+'/v3'\"));
  assert.ok(syncApp.includes(\"'/bimehban/shared'\"));
});

test('PWA cache is refreshed for the expanded GitHub resource dashboard',()=>{
  assert.ok(sw.includes('bimehban-pro-enterprise-v122-github-resource-analytics'));
  assert.ok(!sw.includes('bimehban-pro-enterprise-v121-device-usage-analytics'));
});
