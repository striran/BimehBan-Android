'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '../docs/index.html'), 'utf8');

test('all date entry fields use the Jalali text format, not browser-native date controls', () => {
  assert.doesNotMatch(html, /<input\\b[^>]*\\btype=["']date["'][^>]*>/i);
  const fields = html.match(/<input\\b[^>]*\\bdata-jd\\b[^>]*>/g) || [];
  assert.ok(fields.length >= 13, 'expected all app date-entry fields to use the shared Jalali control');
  for (const field of fields) {
    assert.match(field, /placeholder="مثلاً ۱۴۰۵\\/۰۱\\/۱۵"/);
    assert.match(field, /inputmode="numeric"/);
    assert.match(field, /maxlength="10"/);
  }
});

test('claims use the shared Jalali picker and continue storing ISO dates', () => {
  assert.match(html, /id="x-claim-date"[^>]*name="date"[^>]*data-jd/);
  assert.match(html, /data-a="pkopen" data-for="x-claim-date"/);
  assert.match(html, /dateRaw = String\\(g\\('date'\\)\\.value \\|\\| ''\\)\\.trim\\(\\), dateIso = dateRaw \\? pj\\(dateRaw\\) : today\\(\\)/);
  assert.match(html, /kind: g\\('kind'\\)\\.value, date: dateIso/);
  assert.match(html, /#pkr\\{position:fixed;inset:0;z-index:9100;pointer-events:none\\}/);
});

test('both report builders convert Jalali filters to ISO and restore saved ISO dates', () => {
  for (const id of ['bb-from', 'bb-to', 'bbf-from', 'bbf-to']) {
    assert.match(html, new RegExp('id="' + id + '"[^>]*data-jd|data-jd[^>]*id="' + id + '"'));
    assert.match(html, new RegExp('data-for="' + id + '"'));
  }
  assert.match(html, /from=pj\\(\\(document\\.getElementById\\('bb-from'\\)[\\s\\S]*?to=pj\\(\\(document\\.getElementById\\('bb-to'\\)/);
  assert.match(html, /from:pj\\(bbfVal\\('bbf-from'\\)\\)\\|\\|''/);
  assert.match(html, /n\\.value=\\(k==='from'\\|\\|k==='to'\\)\\?\\(p\\[k\\]\\?fj\\(p\\[k\\]\\):''\\):\\(p\\[k\\]\\|\\|''\\)/);
});
