'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '../docs/index.html'), 'utf8');
const serviceWorker = fs.readFileSync(path.join(__dirname, '../docs/service-worker.js'), 'utf8');

function sourceBetween(startToken, endToken) {
  const start = html.indexOf(startToken);
  const end = html.indexOf(endToken, start + startToken.length);
  assert.ok(start >= 0 && end > start, 'missing source section: ' + startToken);
  return html.slice(start, end);
}

test('auxiliary tools show a modern compact profile row for customers without policies', () => {
  const utilities = sourceBetween('function bbtUtilities(){', 'function bbfOpts(');
  for (const token of [
    "var noPolicy=customers.filter(function(cu){return !polsOf(cu.id).length;});",
    'noPolicy.slice(0,4).map(function(cu)',
    'bbt-person-follow-row',
    'bbt-person-avatar',
    'bbt-person-info',
    'bbt-person-badge',
    "name.slice(0,1)||'؟'",
    "city=String(cu.city||'شهر ثبت نشده').trim()||'شهر ثبت نشده'",
    'bbt-person-list-meta',
    'fa(Math.min(noPolicy.length,4))',
    "bbt-person-follow-list",
    'همه مشتریان دارای حداقل یک بیمه‌نامه هستند.'
  ]) {
    assert.ok(utilities.includes(token), 'missing auxiliary-tools person-list detail: ' + token);
  }
  assert.ok(!utilities.includes('noPolicy.sort('), 'the redesign must not reorder customer records');
});

test('person rows have responsive, theme-aware styling without changing the existing utility calculations', () => {
  const polishStart = html.indexOf("bbtPolishCss.textContent=");
  const polishEnd = html.indexOf('document.head.appendChild(bbtPolishCss)', polishStart);
  assert.ok(polishStart >= 0 && polishEnd > polishStart, 'missing tools polish stylesheet');
  const css = html.slice(polishStart, polishEnd);
  for (const token of [
    '.bbt-person-follow-list',
    '.bbt-person-follow-row',
    '.bbt-person-avatar',
    '.bbt-person-info',
    '.bbt-person-badge',
    'var(--sf2)',
    'var(--ln)',
    'var(--tx)',
    '@media(max-width:650px)',
    '@media(max-width:360px)',
    '@media(prefers-reduced-motion:reduce)'
  ]) {
    assert.ok(css.includes(token), 'missing responsive/theme styling: ' + token);
  }
});

test('the utility tab routing and sync engine r61 assets remain unchanged', () => {
  assert.ok(html.includes('data-tab="utilities"'), 'the auxiliary tools tab must remain available');
  assert.ok(html.includes("tab==='overview'?bbtOverview():tab==='reports'?bbfUI():bbtUtilities()"),
    'the existing tab routing must remain intact');
  assert.ok(serviceWorker.includes("'./sync-v3-engine.js?v=sync-v3-r61'"));
  assert.ok(serviceWorker.includes("'./sync-v3-bootstrap.js?v=sync-v3-r61'"));
  assert.ok(serviceWorker.includes("'./sync-v3-app.js?v=sync-v3-r61-ui2-customer-workspace-r6'"));
});
