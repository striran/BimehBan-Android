'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '../docs/index.html'), 'utf8');

test('all date entry fields use the Jalali format, not browser-native date controls', () => {
  assert.equal((html.match(/type="date"/g) || []).length, 0);
  const fields = html.match(/<input[^>]*data-jd[^>]*>/g) || [];
  assert.ok(fields.length >= 12, 'expected all app date-entry fields, including reusable report date controls, to use the shared Jalali control');
  for (const field of fields) {
    assert.ok(field.includes('placeholder="مثلاً ۱۴۰۵/۰۱/۱۵"'), 'date field must show the sample format');
    assert.ok(field.includes('inputmode="numeric"'), 'date field should open a numeric keyboard');
    assert.ok(field.includes('maxlength="10"'), 'date field should be limited to the expected format length');
  }
});

test('claims use the shared Jalali picker and continue storing ISO dates', () => {
  assert.ok(html.includes('id="x-claim-date" name="date" data-jd'));
  assert.ok(html.includes('data-a="pkopen" data-for="x-claim-date"'));
  assert.ok(html.includes("dateRaw = String(g('date').value || '').trim(), dateIso = dateRaw ? pj(dateRaw) : today()"));
  assert.ok(html.includes("kind: g('kind').value, date: dateIso"));
  assert.ok(html.includes('#pkr{position:fixed;inset:0;z-index:9100;pointer-events:none}'));
});

test('professional report filters convert Jalali dates to ISO and restore saved ISO dates', () => {
  assert.ok(html.includes("function bbfDate(id,label,value)"));
  assert.ok(html.includes("data-jd id=\"'+id+'\""));
  assert.ok(html.includes("data-for=\"'+id+'\""));
  assert.ok(html.includes("from:pj(bbfVal('bbf-from'))||'',to:pj(bbfVal('bbf-to'))||''"));
  assert.ok(html.includes("Object.keys(map).forEach(function(k){var n=document.getElementById(map[k]);if(n)n.value=(k==='from'||k==='to')?(cfg[k]?fj(cfg[k]):''):(cfg[k]||'');})"));
});
