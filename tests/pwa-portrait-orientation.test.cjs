'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const docs = path.join(__dirname, '..', 'docs');
const manifest = JSON.parse(fs.readFileSync(path.join(docs, 'manifest.webmanifest'), 'utf8'));
const serviceWorker = fs.readFileSync(path.join(docs, 'service-worker.js'), 'utf8');

test('installed BimehBan PWA requests portrait-only orientation', () => {
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.orientation, 'portrait');
});

test('portrait orientation manifest is included in the refreshed app shell cache', () => {
  assert.match(serviceWorker, /bimehban-pro-enterprise-v136-mobile-portrait/);
  assert.match(serviceWorker, /['"]\.\/manifest\.webmanifest['"]/);
});

test('native Android wrapper locks MainActivity to portrait', () => {
  const androidManifest = fs.readFileSync(path.join(__dirname, '..', 'app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');
  const activity = androidManifest.match(/<activity\\b[\\s\\S]*?<\\/activity>/);
  assert.ok(activity, 'MainActivity declaration must exist');
  assert.match(activity[0], /android:screenOrientation="portrait"/);
});
