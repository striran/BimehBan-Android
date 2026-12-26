'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const docs = path.join(__dirname, '..', 'docs');
const index = fs.readFileSync(path.join(docs, 'index.html'), 'utf8');
const serviceWorker = fs.readFileSync(path.join(docs, 'service-worker.js'), 'utf8');
const bootstrap = fs.readFileSync(path.join(docs, 'sync-v3-bootstrap.js'), 'utf8');

test('About panel uses the current user-facing app release version', () => {
  assert.match(index, /var BB_APP_VERSION='14\.0\.63'/);
  assert.ok(index.includes('نسخه فعلی بیمه‌بان پرو: \'+fa(BB_APP_VERSION)'));
  assert.ok(index.includes('bb-about-runtime-grid'));
  assert.ok(index.includes('bb-about-cache-value'));
  assert.ok(index.includes('bb-about-sync-value'));
});

test('About panel reads the actual active offline cache instead of a hardcoded label', () => {
  assert.match(index, /window\.caches\.keys\(\)/);
  assert.match(index, /bimehban-pro-enterprise-v\\d\+-/);
  assert.match(serviceWorker, /bimehban-pro-enterprise-v138-customer-cards-mobile-portrait-runtime-meta/);
});

test('sync engine exposes the same build identifier used by diagnostics', () => {
  assert.match(bootstrap, /var VERSION='sync-v3-2026\.12\.24-r61'/);
  assert.match(bootstrap, /appVersion:VERSION/);
  assert.match(bootstrap, /return \{VERSION:VERSION,/);
  assert.ok(index.includes('window.BBSyncV3Bootstrap.VERSION'));
});
