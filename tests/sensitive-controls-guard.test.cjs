'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '../docs/index.html'), 'utf8');
const guard = fs.readFileSync(path.join(__dirname, '../docs/sensitive-controls-guard.js'), 'utf8');
const sw = fs.readFileSync(path.join(__dirname, '../docs/service-worker.js'), 'utf8');

test('sensitive controls use a dedicated local-only guard without touching sync-v3', () => {
  assert.ok(html.includes('BBSensitiveGuard={setUnlocked:'));
  assert.ok(html.includes('data-x="sgmanage"'));
  assert.ok(html.includes('ماژول قفل امنیتی بارگذاری نشده است'), 'legacy confirmation must fail closed if the guard module is unavailable');
  assert.ok(html.includes('sensitive-controls-guard.js?v=2'));
  assert.ok(guard.includes("bb_sensitive_controls_guard_v1"));
  assert.ok(guard.includes("PBKDF2"));
  assert.ok(guard.includes("SHA-256"));
  assert.ok(guard.includes("password|"));
  assert.ok(guard.includes("pattern|"));
  assert.ok(guard.includes("localStorage.setItem(KEY"));
  assert.ok(guard.includes("data-sg-disable"));
  assert.ok(guard.includes("data-sg-delete"));
  assert.ok(guard.includes("data-sg-clear"));
  assert.ok(guard.includes("blockedUntil"));
  assert.ok(!guard.includes("bb_sync_v3"));
  assert.ok(!guard.includes("firebase"));
});

test('sensitive controls support password, pattern and combined modes plus a password reminder', () => {
  for (const token of ['value="password"', 'value="pattern"', 'value="both"', 'یادآوری رمز عبور', 'نمایش یادآور رمز', 'تأیید هویت', 'مدیریت قفل امنیتی']) {
    assert.ok(guard.includes(token), 'missing sensitive-lock feature: ' + token);
  }
  assert.ok(guard.includes('data-sg-unlock'));
  assert.ok(guard.includes('data-sg-toggle'));
  assert.ok(guard.includes('data-sg-toggle') && guard.includes('نمایش رمز'));
  assert.ok(guard.includes('return (await Promise.all(jobs)).some(Boolean)'), 'combined mode must accept either valid factor');
  assert.ok(!guard.includes('return (await Promise.all(jobs)).every(Boolean)'), 'combined mode must not require both factors');
  assert.ok(guard.includes('واردکردن یکی از این دو روش کافی است'));
  assert.ok(guard.includes('رمز یا الگو (هرکدام کافی است)'));
  assert.ok(guard.includes('data-sg-save'));
  assert.ok(guard.includes('data-sg-disable'));
  assert.ok(guard.includes('data-sg-remove-password'));
});

test('sensitive controls guard is included in the offline app shell with a fresh cache version', () => {
  assert.ok(sw.includes('./sensitive-controls-guard.js?v=2'));
  assert.ok(sw.includes('dossier-r303'));
  assert.ok(html.includes('service-worker.js?v=sw-r305'));
});
