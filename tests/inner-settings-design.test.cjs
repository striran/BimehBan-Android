'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '../docs/index.html'), 'utf8');
const sw = fs.readFileSync(path.join(__dirname, '../docs/service-worker.js'), 'utf8');

test('all five settings categories retain their dedicated navigation and content renderer', () => {
  for (const id of ['companies', 'appearance', 'messages', 'profile', 'backup']) {
    assert.ok(html.includes("id:'" + id + "'"), 'missing settings category: ' + id);
  }
  assert.ok(html.includes('data-a="bbsettingscat"'));
  assert.ok(html.includes('data-category='));
  assert.ok(html.includes('bb-settings-workspace'));
});

test('settings inner panels are visually refreshed without replacing existing controls or actions', () => {
  assert.ok(html.includes("bbDeepSettingsBase=pSettings"));
  assert.ok(html.includes("bb-settings-panel-head"));
  assert.ok(html.includes("bb-control-tile"));
  assert.ok(html.includes("bb-brand-tile"));
  assert.ok(html.includes("bb-inner-settings-polish"));
  assert.ok(html.includes("bb-settings-original .bb-settings-panel"));
  assert.ok(html.includes("data-settings-card"));
  assert.ok(html.includes("settingsCollapsed"));
  assert.ok(html.includes("prefers-reduced-motion"));
});

test('the inner settings refresh is responsive and updates the app shell cache', () => {
  assert.ok(html.includes('@media(max-width:767px)'));
  assert.ok(html.includes('@media(min-width:1100px)'));
  assert.ok(sw.includes('bimehban-pro-enterprise-v69-nested-settings-cards'));
});

test('settings categories open into tone-matched nested section cards without duplicating existing controls', () => {
  assert.ok(html.includes('var bbSettingsNestedGroups={'));
  for (const id of ['companies', 'appearance', 'messages', 'profile', 'backup']) {
    assert.ok(html.includes(id + ':['), 'missing nested sections for ' + id);
  }
  for (const target of ["target:'s0'", "target:'s1'", "target:'s2'", "target:'s11'", "target:'s3'", "target:'s4'", "target:'s5'", "target:'s10'", "target:'s6'", "target:'s7x'", "target:'s7'", "target:'xset'"]) {
    assert.ok(html.includes(target), 'missing nested settings target ' + target);
  }
  assert.ok(html.includes('data-a="bbsettingssection"'));
  assert.ok(html.includes('data-a="bbsettingssectionback"'));
  assert.ok(html.includes('bb-settings-subgrid'));
  assert.ok(html.includes('bb-settings-nested-detail'));
  assert.ok(html.includes('bbNestedApply'));
  assert.ok(html.includes('bb-nested-panel'));
});

test('nested setting cards and their inner controls are responsive and support reduced motion', () => {
  assert.ok(html.includes('@media(hover:hover) and (pointer:fine)'));
  assert.ok(html.includes('var(--bb-tone)'));
  assert.ok(html.includes('@media(max-width:700px)'));
  assert.ok(html.includes('@media(max-width:420px)'));
  assert.ok(html.includes('prefers-reduced-motion:reduce'));
});
