'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
let scanner;
const root = path.resolve(__dirname, '..');

test.before(async () => {
  scanner = await import('../scripts/ai-center-audit-scan.mjs');
});

test('audit manifest includes code paths across the repository but excludes backups and data files', () => {
  assert.equal(scanner.isSourcePath('docs/sync-v3-core.js'), true);
  assert.equal(scanner.isSourcePath('supabase/functions/ai-center-agent/index.ts'), true);
  assert.equal(scanner.isSourcePath('app/src/main/java/ir/bimehban/pro/MainActivity.java'), true);
  assert.equal(scanner.isSourcePath('.github/workflows/ai-center-audit.yml'), true);
  assert.equal(scanner.isSourcePath('docs/backups/old-index.html'), false);
  assert.equal(scanner.isSourcePath('backups/private/old.js'), false);
  assert.equal(scanner.isSourcePath('docs/customer-data.json'), false);
  assert.equal(scanner.isSourcePath('app/build/outputs/app.apk'), false);
  assert.equal(scanner.isSourcePath('../outside.js'), false);
});

test('secret and personal-value redaction removes values before semantic review', () => {
  const fakeKey = ['sk-', 'x'.repeat(28)].join('');
  const source = 'OPENAI_API_KEY="' + fakeKey + '"; OWNER_UID="abcdefghijklmnopqrstuvwx"; phone="09123456789"; mail="person@example.com";';
  const safe = scanner.redactSecrets(source);
  assert.equal(safe.includes(fakeKey), false);
  assert.equal(safe.includes('09123456789'), false);
  assert.equal(safe.includes('person@example.com'), false);
  assert.equal(safe.includes('abcdefghijklmnopqrstuvwx'), false);
  assert.match(safe, /حذف شد/);
});

test('static scan reports risky code patterns and architecture signals without treating counts as errors', () => {
  const dynamicCode = ['ev', 'al('].join('') + 'userInput); new Function("return 1"); document.write("x");';
  const result = scanner.scanText('docs/example.js', dynamicCode);
  assert.equal(result.findings.some((item) => item.issue.includes('eval')), true);
  assert.equal(result.findings.some((item) => item.issue.includes('تابع اجرایی')), true);
  assert.equal(result.findings.some((item) => item.issue.includes('document.write')), true);
  assert.equal(result.signals.networkCalls, 0);
  assert.equal(result.signals.chartAndCalculationReferences, 0);
});

test('intentional test fixtures do not create production security findings', () => {
  const fixtures = [
    'new Function("return 1")',
    'document.write("test fixture")',
    'AIzaSyMockFirebasePublicWebKeyForBrowserTests0000'
  ].join('; ');
  const result = scanner.scanText('tests/security-fixtures.test.cjs', fixtures);
  assert.equal(result.findings.length, 0);
  assert.ok(result.signals.networkCalls >= 0);
});

test('document.write in production source is a low-priority review finding', () => {
  const result = scanner.scanText('docs/print-preview.js', 'document.write("<p>safe preview</p>");');
  const finding = result.findings.find((item) => item.issue.includes('document.write'));
  assert.ok(finding);
  assert.equal(finding.severity, 'low');
});

test('static HTML scan detects duplicate fixed IDs', () => {
  const html = '<main><div id="same"></div><section id="same"></section></main>';
  const result = scanner.scanText('docs/example.html', html);
  assert.equal(result.findings.some((item) => item.issue.includes('شناسهٔ تکراری')), true);
});

test('repository scan covers protected sync sources read-only and records a bounded inventory', () => {
  const result = scanner.scanRepository(root, '5aa3ba1f1c080f23bd07f4b2b3be7a1ea4d8e8e0');
  assert.equal(result.mode, 'read_only');
  assert.equal(result.schemaVersion, 1);
  assert.ok(result.filesScanned > 50);
  assert.ok(result.files.some((item) => item.path === 'docs/sync-v3-core.js'));
  assert.ok(result.files.some((item) => item.path === 'docs/index.html'), 'the main application source must be scanned');
  assert.ok(result.files.some((item) => item.path === 'supabase/functions/ai-center-agent/index.ts'));
  assert.ok(result.files.some((item) => item.path === 'app/src/main/java/ir/bimehban/pro/MainActivity.java'));
  assert.ok(result.files.some((item) => item.path === '.github/workflows/ai-center-audit.yml'));
  assert.equal(result.files.some((item) => item.path.includes('/backups/')), false);
  assert.equal(result.reviewContext.length <= 36000, true);
  assert.equal(result.signals.mutationObservers >= 0, true);
  assert.ok(result.files.some((item) => item.path === 'tests/mobile-performance.test.cjs'));
  assert.ok(result.reviewContext.includes('ردیابی عمیق مسیرهای رندر'));
  assert.ok(result.reviewContext.includes('شواهد آزمون و قراردادهای رگرسیون'));
  assert.ok(result.reviewContext.includes('ارجاع‌های متنی در سراسر مخزن'));
  assert.ok(result.files.some((item) => item.path === 'tests/mobile-performance.test.cjs'));
  assert.ok(result.reviewContext.includes('ردیابی عمیق مسیرهای رندر'));
  assert.ok(result.reviewContext.includes('شواهد آزمون و قراردادهای رگرسیون'));
  assert.ok(result.reviewContext.includes('ارجاع‌های متنی در سراسر مخزن'));
});


test('semantic review context samples performance, responsive layout, calculation and security code separately', () => {
  const fixture = [
    'const header = "audit fixture";',
    'const observer = new MutationObserver(() => {});',
    'const anotherLine = 1;',
    'const thirdLine = 2;',
    '@media (max-width: 600px) { .panel { display: grid; grid-template-columns: 1fr; } }',
    'const nextLine = 3;',
    'const thirdLayoutLine = 4;',
    'const commission = premiums.reduce((total, item) => total + item.premium, 0);',
    'const nextCalcLine = 5;',
    'const thirdCalcLine = 6;',
    'const token = request.headers.get("Authorization");',
    'const nextSecurityLine = 7;'
  ].join('\n');
  const context = scanner.makeReviewContext([
    { path:'docs/sample.js', category:'web_app', lines:12, content:fixture }
  ], [], {
    mutationObservers:1, intervals:0, timeouts:0, frameCallbacks:0,
    eventListeners:0, innerHtmlWrites:0, networkCalls:0, chartAndCalculationReferences:2
  }, '5aa3ba1f1c080f23bd07f4b2b3be7a1ea4d8e8e0');
  assert.ok(context.includes('عملکرد، اسکرول و چرخه رندر'));
  assert.ok(context.includes('رابط، چیدمان و واکنش‌گرایی'));
  assert.ok(context.includes('نمودار، آمار و محاسبات'));
  assert.ok(context.includes('امنیت، ورودی و حفاظت داده'));
  assert.ok(context.includes('خلاصه شمارنده‌ها (تعداد رخداد، نه ارزیابی کیفیت)'));
  assert.ok(context.length <= 36000);
});
