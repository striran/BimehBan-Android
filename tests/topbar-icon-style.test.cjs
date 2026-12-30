'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const docs = path.join(__dirname, '..', 'docs');
const index = fs.readFileSync(path.join(docs, 'index.html'), 'utf8');
const assistant = fs.readFileSync(path.join(docs, 'ai-health-center.js'), 'utf8');

function topbarStyle() {
  const marker = '<style id="bb-topbar-icon-refresh-r1">';
  const start = index.indexOf(marker);
  assert.notEqual(start, -1, 'topbar icon styling should be defined in a dedicated release-scoped style block');
  const end = index.indexOf('</style>', start);
  assert.notEqual(end, -1, 'topbar style block should be closed');
  return index.slice(start + marker.length, end);
}

test('pinned topbar icon actions use a unified muted teal treatment', () => {
  const css = topbarStyle();
  assert.ok(css.includes('#top .ta>.ib'));
  assert.ok(css.includes('#top .ta>#bb-ai-launcher'));
  assert.ok(css.includes('--bb-topbar-icon'));
  assert.ok(css.includes('html[data-theme="light"]'));
  assert.ok(css.includes('prefers-reduced-motion'));
});

test('topbar icons keep their original actions and the primary add button stays outside the style', () => {
  assert.ok(index.includes('id="docb" data-a="nav" data-p="docs"'));
  assert.ok(index.includes('id="mini" data-a="searchopen"'));
  assert.ok(index.includes('id="viewb" data-a="viewtoggle"'));
  assert.ok(index.includes('id="thb" data-a="themetoggle"'));
  assert.ok(index.includes('id="tbn" data-a="newcust"'));
  assert.ok(!topbarStyle().includes('#tbn'));
});

test('the smart assistant launcher remains beside the theme control and receives the shared icon style', () => {
  assert.ok(assistant.includes("launcher.id = 'bb-ai-launcher'"));
  assert.ok(assistant.includes('topActions.insertBefore(launcher, themeToggle)'));
  assert.ok(index.includes('#top .ta>#bb-ai-launcher'));
});

test('release metadata advances the PWA shell without changing sync engine r61', () => {
  assert.ok(index.includes("var BB_APP_VERSION='14.0.77'"));
  assert.ok(index.includes('service-worker.js?v=sw-r298'));
  const worker = fs.readFileSync(path.join(docs, 'service-worker.js'), 'utf8');
  assert.ok(worker.includes('bimehban-pro-enterprise-v140-customer-360-dossier-r298'));
  assert.ok(worker.includes('sync-v3-r61'));
});
