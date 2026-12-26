'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const docs = path.join(__dirname, '..', 'docs');
const manifest = JSON.parse(fs.readFileSync(path.join(docs, 'manifest.webmanifest'), 'utf8'));
const serviceWorker = fs.readFileSync(path.join(docs, 'service-worker.js'), 'utf8');
const index = fs.readFileSync(path.join(docs, 'index.html'), 'utf8');
const orientationRuntime = fs.readFileSync(path.join(docs, 'pwa-orientation.js'), 'utf8');

test('installed BimehBan PWA requests portrait-only orientation', () => {
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.orientation, 'portrait-primary');
});

test('portrait orientation manifest is included in the refreshed app shell cache', () => {
  assert.match(serviceWorker, /bimehban-pro-enterprise-v138-customer-cards-mobile-portrait-runtime-meta/);
  assert.ok(serviceWorker.includes("'./manifest.webmanifest'"));
  assert.ok(serviceWorker.includes("'./pwa-orientation.js?v=portrait-lock-v2'"));
  assert.ok(index.includes('<script src="./pwa-orientation.js?v=portrait-lock-v2"></script>'));
});

test('installed PWA retries a primary-portrait lock from a user gesture', () => {
  assert.ok(orientationRuntime.includes("orientation.lock('portrait-primary')"));
  assert.ok(orientationRuntime.includes("display-mode: standalone"));
  assert.ok(orientationRuntime.includes("addEventListener('pointerdown'"));
  assert.ok(orientationRuntime.includes("addEventListener('touchend'"));
});

test('native Android wrapper locks MainActivity to portrait', () => {
  const androidManifest = fs.readFileSync(path.join(__dirname, '..', 'app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');
  const start = androidManifest.indexOf('<activity');
  const end = androidManifest.indexOf('</activity>', start);
  assert.ok(start >= 0 && end >= 0, 'MainActivity declaration must exist');
  const activity = androidManifest.slice(start, end);
  assert.ok(activity.includes('android:screenOrientation="portrait"'));
});
