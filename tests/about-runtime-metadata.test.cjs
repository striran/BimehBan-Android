'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const docs = path.join(__dirname, '..', 'docs');
const index = fs.readFileSync(path.join(docs, 'index.html'), 'utf8');
const serviceWorker = fs.readFileSync(path.join(docs, 'service-worker.js'), 'utf8');
const bootstrap = fs.readFileSync(path.join(docs, 'sync-v3-bootstrap.js'), 'utf8');

test('About panel uses the current user-facing app release version', () => {
  assert.match(index, /var BB_APP_VERSION='14\.0\.81'/);
  assert.ok(index.includes('نسخه فعلی بیمه‌بان پرو: \'+fa(BB_APP_VERSION)'));
  assert.ok(index.includes('bb-about-runtime-grid'));
  assert.ok(index.includes('bb-about-cache-value'));
  assert.ok(index.includes('bb-about-sync-value'));
});

test('About panel reads the actual active offline cache instead of a hardcoded label', () => {
  assert.match(index, /window\.caches\.keys\(\)/);
  assert.match(index, /bimehban-pro-enterprise-v\\d\+-/);
  assert.match(serviceWorker, /bimehban-pro-enterprise-v140-customer-360-dossier/);
});

test('sync engine exposes the same build identifier used by diagnostics', () => {
  assert.match(bootstrap, /var VERSION='sync-v3-2026\.12\.24-r61'/);
  assert.match(bootstrap, /appVersion:VERSION/);
  assert.match(bootstrap, /return \{VERSION:VERSION,/);
  assert.ok(index.includes('window.BBSyncV3Bootstrap.VERSION'));
});

test('About panel compares the device cache with the exact latest successful GitHub Pages deployment',()=>{
  assert.ok(index.includes('bb-about-device-build-value'));
  assert.ok(index.includes('bb-about-published-build-value'));
  assert.ok(index.includes('bb-about-release-status'));
  assert.ok(index.includes('data-a="bbaboutcheck"'));
  assert.ok(index.includes('https://api.github.com/repos/striran/BimehBan-Android/actions/runs?per_page=30'));
  assert.ok(index.includes('https://raw.githubusercontent.com/striran/BimehBan-Android/'));
  assert.ok(index.includes("run.head_sha+'/docs/'"));
  assert.ok(index.includes("run.status==='completed'&&run.conclusion==='success'"));
  assert.ok(index.includes('localCacheName===published.cacheName'));
});

test('About panel labels the semantic version separately from the real runtime build identity',()=>{
  assert.ok(index.includes('برچسب نسخه برنامه'));
  assert.ok(index.includes("window.BBSyncV3Bootstrap.VERSION"));
  assert.ok(index.includes("window.caches.keys()"));
  assert.ok(index.includes("Build #'+published.runNumber"));
  assert.ok(index.includes('شناسه ساخت و کامیت از سابقه واقعی انتشار GitHub Pages خوانده می‌شود'));
});

test('About panel verifies the cached HTML shell itself, not only a manually maintained version label',()=>{
  assert.ok(index.includes("cache.match('./index.html')"));
  assert.ok(index.includes('bbAboutFingerprint(source)'));
  assert.ok(index.includes('published.indexFingerprint'));
  assert.ok(index.includes('localIndexFingerprint===published.indexFingerprint'));
  assert.ok(index.includes("run.head_sha+'/docs/'"));
  assert.match(serviceWorker,/dossier-r303/);
});

test('About panel shows recent successful GitHub Pages builds as a real release history',()=>{
  assert.ok(index.includes('تاریخچه ۵ ساخت اخیر GitHub Pages'));
  assert.ok(index.includes('bb-about-build-history-list'));
  assert.ok(index.includes('runs.slice(0,5)'));
  assert.ok(index.includes('document.createElement(\'div\')'));
});

test('About panel keeps version digits together and reads compound offline cache revisions correctly',()=>{
  assert.ok(index.includes('.bb-about-version{flex:none;display:inline-flex;align-items:center;direction:ltr;unicode-bidi:isolate'));
  assert.ok(index.includes('.bb-about-runtime-card strong{display:block;max-width:100%;color:var(--tx);font-size:clamp(.78rem,3.2vw,1.04rem);font-weight:950;line-height:1.6;direction:ltr;unicode-bidi:isolate;white-space:nowrap;word-break:keep-all'));
  assert.ok(index.includes('var version=bbAboutCacheVersion(localCacheName)'));
  assert.ok(index.includes("localCacheVersion=bbAboutCacheVersion(localCacheName)||'نامشخص'"));
  assert.ok(index.includes('var cacheVersion=bbAboutCacheVersion(cacheName)||cacheName'));
  const helperMatch=index.match(/function bbAboutCacheVersion\\(name\\)\\{[\\s\\S]*?\\n  \\}/);
  assert.ok(helperMatch,'compound cache version helper must exist');
  const readCacheVersion=vm.runInNewContext('('+helperMatch[0]+')');
  assert.equal(readCacheVersion('bimehban-pro-enterprise-v140-customer-360-dossier-r303'),'r303');
  assert.equal(readCacheVersion('bimehban-pro-enterprise-v140-customer-360-dossier-r303-resource-monitor-center-r304'),'r304');
  assert.equal(readCacheVersion('bimehban-pro-enterprise-v140-customer-360-dossier-r303-resource-monitor-center-r305'),'r305');
});

test('About panel explains whether the local cache or cached HTML differs from the published release',()=>{
  assert.ok(index.includes("کش این دستگاه '+(localCacheVersion||'نامشخص')+' است، اما آخرین انتشار GitHub Pages از کش '"));
  assert.ok(index.includes('شناسه کش با انتشار فعلی یکسان است، اما محتوای فایل برنامه متفاوت است.'));
});

test('About update waits for the exact latest published cache and matching cached HTML before reporting success',()=>{
  assert.ok(index.includes('function bbAboutRequestServiceWorkerUpdate()'));
  assert.ok(index.includes('return bbAboutGetPublishedBuild(true).then(function(published)'));
  assert.ok(index.includes("var workerToken='sw-'+targetVersion"));
  assert.ok(index.includes("var workerUrl='./service-worker.js?v='+encodeURIComponent(workerToken)"));
  assert.ok(index.includes("navigator.serviceWorker.register(workerUrl,{scope:'./',updateViaCache:'none'})"));
  assert.ok(index.includes('registration.update()'));
  assert.ok(index.includes('beforeNames.indexOf(targetCacheName)!==-1'));
  assert.ok(index.includes('names.indexOf(targetCacheName)!==-1'));
  assert.ok(index.includes('activeScript.indexOf(workerUrl.slice(2))!==-1'));
  assert.ok(index.includes('fingerprint===published.indexFingerprint'));
  assert.ok(!index.includes('revision>=285'));
  assert.ok(index.includes('registration.installing.state===\'redundant\''));
  assert.ok(index.includes("setTimeout(inspect,500)"));
  assert.ok(index.includes('window.location.reload()'));
});
test('About panel chooses the highest cache revision when app cache names share the same app version',()=>{
  assert.ok(index.includes('function bbAboutCacheRevision(name)'));
  assert.ok(index.includes('var rx=bbAboutCacheRevision(x)'));
  assert.ok(index.includes('var ry=bbAboutCacheRevision(y)'));
  assert.ok(index.includes('return rx-ry'));
});
test('PWA explicitly checks for service worker updates on startup and when returning online or to foreground',()=>{
  assert.ok(index.includes("navigator.serviceWorker.register('./service-worker.js?v=sw-r303',{scope:'./',updateViaCache:'none'})"));
  assert.ok(index.includes('registerCurrentServiceWorker()'));
  assert.ok(index.includes('registeringServiceWorker'));
  assert.ok(index.includes("window.addEventListener('online',registerCurrentServiceWorker)"));
  assert.ok(index.includes("document.addEventListener('visibilitychange'"));
});

test('pinned topbar icon controls use one muted teal style without changing their actions', () => {
  const marker = '<style id="bb-topbar-icon-refresh-r1">';
  const start = index.indexOf(marker);
  assert.notEqual(start, -1, 'dedicated pinned topbar icon style should exist');
  const end = index.indexOf('</style>', start);
  assert.notEqual(end, -1, 'topbar style should be closed');
  const css = index.slice(start + marker.length, end);
  assert.ok(css.includes('#top .ta>.ib'));
  assert.ok(css.includes('#top .ta>#bb-ai-launcher'));
  assert.ok(css.includes('#top .ta>#bb-ai-launcher{color:var(--bb-topbar-icon)!important;'));
  assert.ok(css.includes('--bb-topbar-icon'));
  assert.ok(css.includes('html[data-theme="light"]'));
  assert.ok(css.includes('prefers-reduced-motion'));
  assert.ok(index.includes('id="docb" data-a="nav" data-p="docs"'));
  assert.ok(index.includes('id="mini" data-a="searchopen"'));
  assert.ok(index.includes('id="viewb" data-a="viewtoggle"'));
  assert.ok(index.includes('id="thb" data-a="themetoggle"'));
  assert.ok(index.includes('id="tbn" data-a="newcust"'));
  assert.ok(!css.includes('#tbn'));
  const assistant = fs.readFileSync(path.join(docs, 'ai-health-center.js'), 'utf8');
  assert.ok(assistant.includes("launcher.id = 'bb-ai-launcher'"));
  assert.ok(assistant.includes('topActions.insertBefore(launcher, themeToggle)'));
});
