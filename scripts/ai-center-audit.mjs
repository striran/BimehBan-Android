'use strict';
import { scanRepository } from "./ai-center-audit-scan.mjs";
import { spawnSync } from "node:child_process";

const FUNCTION_URL = 'https://bnlpryssgzftxulvjqvq.supabase.co/functions/v1/ai-center-agent';
const OIDC_AUDIENCE = 'bimehban-ai-center-agent';
const MAX_BODY_BYTES = 140000;

async function getOidcToken() {
  const requestUrl = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
  const requestToken = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!requestUrl || !requestToken) throw new Error('GitHub Actions OIDC is not available');
  const url = new URL(requestUrl);
  url.searchParams.set('audience', OIDC_AUDIENCE);
  const response = await fetch(url, {
    headers: { Authorization: 'Bearer ' + requestToken },
    cache: 'no-store',
    signal: AbortSignal.timeout(15000)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || typeof payload.value !== 'string') throw new Error('Could not obtain GitHub Actions identity token');
  return payload.value;
}

function runFinancialVerification() {
  const result = spawnSync(process.execPath, [
    "--test", "--test-reporter=tap", "tests/financial-calculations.test.cjs"
  ], {
    cwd: process.cwd(),
    encoding: "utf8",
    timeout: 45000,
    maxBuffer: 2 * 1024 * 1024
  });
  const output = [result.stdout, result.stderr].filter(Boolean).join("\n");
  const readCount = (label) => {
    const match = output.match(new RegExp("^# " + label + " (\\d+)$", "m"));
    return match ? Number(match[1]) : 0;
  };
  const tests = readCount("tests");
  const passed = readCount("pass");
  const failed = result.error || result.status !== 0 ? Math.max(1, readCount("fail")) : readCount("fail");
  const failedTests = Array.from(output.matchAll(/^not ok \d+ - (.+)$/gm), (match) => match[1]).slice(0, 10);
  return {
    status: !result.error && result.status === 0 && failed === 0 ? "passed" : "failed",
    tests: tests,
    passed: passed,
    failed: failed,
    failedTests: failedTests
  };
}

function addFinancialVerification(scan, verification) {
  scan.signals.financialTestsTotal = verification.tests;
  scan.signals.financialTestsPassed = verification.passed;
  scan.signals.financialTestsFailed = verification.failed;
  const block = [
    "=== آزمون محاسبات مالی با داده‌های کاملاً ساختگی ===",
    "Status: " + verification.status,
    "Tests: " + verification.tests + " · Passed: " + verification.passed + " · Failed: " + verification.failed,
    "Scope: installment split and reconciliation; monthly premium and commission aggregation; collection and overdue totals; net finance and fixed/variable costs; campaign progress; portfolio category totals; installment workspace totals; commission calculator; dashboard trend chart coordinates.",
    verification.failedTests.length ? "Failed tests: " + verification.failedTests.join(" | ") : "No failed test names.",
    "Only synthetic fixtures were used. No live customer, policy, payment, financial, or sync data was read or changed."
  ].join("\n");
  const contextLimit = scan.auditDepth === "deep" ? 24_000 : 18_000;
  scan.reviewContext = scan.reviewContext.slice(0, Math.max(0, contextLimit - block.length - 2)) + "\n\n" + block;
  return scan;
}

function preparePayload(scan) {
  let payload = { action: 'audit', scan: scan };
  let encoded = JSON.stringify(payload);
  if (new TextEncoder().encode(encoded).length <= MAX_BODY_BYTES) return encoded;

  scan.reviewContext = scan.reviewContext.slice(0, 56000);
  scan.staticFindings = scan.staticFindings.slice(0, 12);
  payload = { action: 'audit', scan: scan };
  encoded = JSON.stringify(payload);
  if (new TextEncoder().encode(encoded).length > MAX_BODY_BYTES) {
    throw new Error('Audit manifest exceeds the secure request size limit');
  }
  return encoded;
}

async function main() {
  const commitSha = process.env.GITHUB_SHA || 'local';
  const scan = scanRepository(process.cwd(), commitSha);
  if (!scan.filesScanned) throw new Error('No tracked source files were found for audit');
  scan.auditDepth = process.env.AI_CENTER_AUDIT_DEPTH === 'deep' ? 'deep' : 'standard';
  const financialVerification = runFinancialVerification();
  addFinancialVerification(scan, financialVerification);
  console.log('Audit depth: ' + scan.auditDepth);
  console.log('Synthetic financial verification: ' + financialVerification.status + ' · ' + financialVerification.passed + '/' + financialVerification.tests + ' passed');

  const token = await getOidcToken();
  const response = await fetch(FUNCTION_URL, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: preparePayload(scan),
    cache: 'no-store',
    signal: AbortSignal.timeout(60000)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.ok) {
    throw new Error('AI Center audit failed: ' + (payload.error || response.status));
  }
  console.log('Read-only repository audit completed. Commit: ' + scan.commitSha +
    '; files: ' + scan.filesScanned + '; findings: ' + payload.findings +
    '; report request: ' + payload.requestId);
}

main().catch(error => {
  console.error('AI Center scheduled audit failed:', error instanceof Error ? error.message : 'unknown error');
  process.exitCode = 1;
});
