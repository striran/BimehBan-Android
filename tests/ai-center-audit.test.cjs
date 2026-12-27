'use strict';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isSourcePath, redactSecrets, scanText, scanRepository } from '../scripts/ai-center-audit-scan.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('audit manifest includes code paths across the repository but excludes backups and data files', () => {
  assert.equal(isSourcePath('docs/sync-v3-core.js'), true);
  assert.equal(isSourcePath('supabase/functions/ai-center-agent/index.ts'), true);
  assert.equal(isSourcePath('app/src/main/java/ir/bimehban/pro/MainActivity.java'), true);
  assert.equal(isSourcePath('.github/workflows/ai-center-audit.yml'), true);
  assert.equal(isSourcePath('docs/backups/old-index.html'), false);
  assert.equal(isSourcePath('backups/private/old.js'), false);
  assert.equal(isSourcePath('docs/customer-data.json'), false);
  assert.equal(isSourcePath('app/build/outputs/app.apk'), false);
  assert.equal(isSourcePath('../outside.js'), false);
});

test('secret and personal-value redaction removes values before semantic review', () => {
  const fakeKey = ['sk-', 'x'.repeat(28)].join('');
  const source = 'OPENAI_API_KEY="' + fakeKey + '"; phone="09123456789"; mail="person@example.com";';
  const safe = redactSecrets(source);
  assert.equal(safe.includes(fakeKey), false);
  assert.equal(safe.includes('09123456789'), false);
  assert.equal(safe.includes('person@example.com'), false);
  assert.match(safe, /مقدار محرمانه حذف شد/);
});

test('static scan reports risky code patterns and architecture signals without treating counts as errors', () => {
  const dynamicCode = ['ev', 'al('].join('') + 'userInput); new Function("return 1"); document.write("x");';
  const result = scanText('docs/example.js', dynamicCode);
  assert.equal(result.findings.some((item) => item.issue.includes('eval')), true);
  assert.equal(result.findings.some((item) => item.issue.includes('تابع اجرایی')), true);
  assert.equal(result.findings.some((item) => item.issue.includes('document.write')), true);
  assert.equal(result.signals.networkCalls, 0);
  assert.equal(result.signals.chartAndCalculationReferences, 0);
});

test('static HTML scan detects duplicate fixed IDs', () => {
  const html = '<main><div id="same"></div><section id="same"></section></main>';
  const result = scanText('docs/example.html', html);
  assert.equal(result.findings.some((item) => item.issue.includes('شناسهٔ تکراری')), true);
});

test('repository scan covers protected sync sources read-only and records a bounded inventory', () => {
  const result = scanRepository(root, '5aa3ba1f1c080f23bd07f4b2b3be7a1ea4d8e8e0');
  assert.equal(result.mode, 'read_only');
  assert.equal(result.schemaVersion, 1);
  assert.ok(result.filesScanned > 50);
  assert.ok(result.files.some((item) => item.path === 'docs/sync-v3-core.js'));
  assert.ok(result.files.some((item) => item.path === 'supabase/functions/ai-center-agent/index.ts'));
  assert.ok(result.files.some((item) => item.path === 'app/src/main/java/ir/bimehban/pro/MainActivity.java'));
  assert.ok(result.files.some((item) => item.path === '.github/workflows/ai-center-audit.yml'));
  assert.equal(result.files.some((item) => item.path.includes('/backups/')), false);
  assert.equal(result.reviewContext.length <= 24000, true);
  assert.equal(result.signals.mutationObservers >= 0, true);
});
