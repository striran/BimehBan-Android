'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'..');
const agent=fs.readFileSync(path.join(root,'supabase/functions/ai-center-agent/index.ts'),'utf8');
const requests=fs.readFileSync(path.join(root,'supabase/functions/ai-center-requests/index.ts'),'utf8');
const processor=fs.readFileSync(path.join(root,'supabase/functions/ai-center-processor/index.ts'),'utf8');
const migration=fs.readFileSync(path.join(root,'supabase/migrations/20261227161514_create_ai_center_requests_and_history.sql'),'utf8');
const runner=fs.readFileSync(path.join(root,'scripts/ai-center-agent.mjs'),'utf8');
const workflow=fs.readFileSync(path.join(root,'.github/workflows/ai-center-agent.yml'),'utf8');
const ciWorkflow=fs.readFileSync(path.join(root,'.github/workflows/ai-center-agent-ci.yml'),'utf8');
const ciReporter=fs.readFileSync(path.join(root,'scripts/ai-center-agent-ci-report.mjs'),'utf8');
const auditWorkflow=fs.readFileSync(path.join(root,'.github/workflows/ai-center-audit.yml'),'utf8');
const auditScript=fs.readFileSync(path.join(root,'scripts/ai-center-audit.mjs'),'utf8');
const staticAuditScript=fs.readFileSync(path.join(root,'scripts/ai-center-static-audit.mjs'),'utf8');
const client=fs.readFileSync(path.join(root,'docs/ai-health-center.js'),'utf8');
const validateWorkflow=fs.readFileSync(path.join(root,'.github/workflows/validate-app.yml'),'utf8');
const agentTestWorkflow=fs.readFileSync(path.join(root,'.github/workflows/ai-center-agent-test.yml'),'utf8');
const readonlyWorkflow=fs.readFileSync(path.join(root,'.github/workflows/ai-center-agent-readonly.yml'),'utf8');
const patchApplyWorkflow=fs.readFileSync(path.join(root,'.github/workflows/ai-center-patch-apply-test.yml'),'utf8');
const patchPreviewWorkflow=fs.readFileSync(path.join(root,'.github/workflows/ai-center-patch-preview-test.yml'),'utf8');

test('agent accepts only a signed GitHub Actions OIDC identity from the main-branch agent workflow',()=>{
  for(const token of [
    'https://token.actions.githubusercontent.com',
    'bimehban-ai-center-agent',
    'striran/BimehBan-Android/.github/workflows/ai-center-agent.yml@refs/heads/main',
    'striran/BimehBan-Android/.github/workflows/ai-center-agent-ci.yml@refs/heads/main',
    'striran/BimehBan-Android/.github/workflows/ai-center-audit.yml@refs/heads/main',
    'eventName === "workflow_run"',
    'repo:striran@93731030/BimehBan-Android@1499757797:ref:refs/heads/main',
    'RSASSA-PKCS1-v1_5',
    'claims.repository === EXPECTED_REPOSITORY',
    'claims.ref === "refs/heads/main"'
  ])assert.ok(agent.includes(token),'missing OIDC trust check '+token);
  assert.ok(agent.includes('identity.workflow_ref !== EXPECTED_WORKFLOW'));
  assert.ok(agent.includes('identity.workflow_ref !== EXPECTED_CI_WORKFLOW'));
  assert.ok(agent.includes('identity.workflow_ref !== EXPECTED_AUDIT_WORKFLOW'));
  assert.ok(agent.includes('(workflowRef === EXPECTED_AUDIT_WORKFLOW && ["schedule", "workflow_dispatch"].includes(eventName))'), 'read-only audits must only accept scheduled or manually dispatched OIDC');
  assert.ok(agent.includes('(workflowRef === EXPECTED_WORKFLOW && ["schedule", "workflow_dispatch"].includes(eventName))'), 'repair agent workflow must not gain push-triggered OIDC');
  assert.ok(workflow.includes('id-token: write'),'workflow must request short-lived OIDC tokens');
  assert.ok(workflow.includes("github.ref == 'refs/heads/main'"),'agent workflow must only run from main');
});

test('only an explicitly approved request can be claimed by the code agent',()=>{
  assert.ok(requests.includes('action === "approve"'));
  assert.ok(requests.includes('status: "eq.awaiting_approval"'));
  assert.ok(requests.includes('status: "approved"'));
  assert.ok(requests.includes('request_needs_clarification'));
  assert.ok(requests.includes('clarification_required:'));
  assert.ok(processor.includes('clarification_required:'));
  assert.ok(client.includes('request_needs_clarification'));
  assert.ok(agent.includes('status: "eq.approved"'));
  assert.ok(agent.includes('setStatus(candidate.id, "approved", "in_progress")'));
});

test('agent patch generation blocks protected sync and business-data writes',()=>{
  assert.ok(agent.includes('const ALLOWED_PATHS = new Set'));
  assert.ok(agent.includes('"docs/index.html"'));
  assert.ok(agent.includes('sync-v3'));
  assert.ok(agent.includes('BBSyncV3'));
  assert.ok(agent.includes('authorizeSyncDeletes'));
  assert.ok(agent.includes('installments|campaigns|types|settings'));
  const writeStart = agent.indexOf('const ALLOWED_PATHS = new Set([');
  const writeEnd = agent.indexOf(']);', writeStart);
  const writeBlock = writeStart >= 0 && writeEnd > writeStart ? agent.slice(writeStart, writeEnd) : '';
  assert.equal((writeBlock.match(/"docs\//g) || []).length, 4, 'agent write allowlist must remain limited to the four existing UI files');
  assert.ok(!writeBlock.includes('sync-v3'));
  const runnerStart = runner.indexOf('const ALLOWED_PATHS = new Set([');
  const runnerEnd = runner.indexOf(']);', runnerStart);
  const runnerBlock = runnerStart >= 0 && runnerEnd > runnerStart ? runner.slice(runnerStart, runnerEnd) : '';
  assert.equal((runnerBlock.match(/'docs\//g) || []).length, 4, 'patch runner write allowlist must remain unchanged');
  assert.ok(runner.includes('installments|campaigns|types|settings'));
  assert.ok(agent.includes('protected_code_change_blocked'));
  assert.ok(agent.includes('firebase|fbSync|xsync|databaseURL|onDisconnect|syncCustomerFollow'));
  assert.ok(runner.includes('const PROTECTED_SYNC_PATTERNS = ['));
  assert.ok(runner.includes('PROTECTED_SYNC_PATTERNS.some(pattern => pattern.test(change.find) || pattern.test(change.replace))'));
  assert.ok(runner.includes('changedLines'), 'runner must inspect both removed and added diff lines');
  assert.ok(agent.includes('همگام.?سازی'));
  assert.ok(agent.includes('store: false'));
  assert.ok(agent.includes('https://api.openai.com/v1/responses'),'agent must use the Responses API');
});

test('all AI agent event kinds comply with the existing database constraint',()=>{
  for(const kind of ['approved','agent_note','status_changed','approval_requested']) {
    assert.ok(migration.includes("'" + kind + "'"),'database constraint must allow event kind ' + kind);
  }
});

test('runner applies only unique exact replacements, runs regression tests, and opens draft PRs only',()=>{
  assert.ok(runner.includes("import fs from 'node:fs';"), 'Node ESM runner must use ESM imports');
  assert.ok(runner.includes("import { execFileSync } from 'node:child_process';"));
  assert.ok(!runner.includes("require('node:fs')"), 'ES module runner must not call CommonJS require');
  assert.ok(runner.includes('source.split(change.find).length - 1'));
  assert.ok(runner.includes('backup/ai-agent-before-'));
  assert.ok(runner.includes('Pre-change backup branch: '));
  assert.ok(runner.indexOf("run('git', ['push', '-u', 'origin', backupBranch])") < runner.indexOf('const changedPaths = applyChanges(task.changes)'), 'backup branch must be pushed before any patch is applied');
  assert.ok(runner.includes('if (count !== 1)'));
  assert.ok(runner.includes("run('git', ['diff', '--check'])"));
  assert.ok(runner.includes("run('node', ['--check', path])"));
  assert.ok(runner.includes("run('node', ['--test', ...testFiles])"));
  assert.ok(runner.includes("task.outcome === 'diagnostic_only'"));
  assert.ok(runner.indexOf("task.outcome === 'diagnostic_only'") < runner.indexOf('const changedPaths = applyChanges(task.changes)'), 'diagnostic-only results must exit before any patch application');
  assert.ok(runner.includes('draft: true'));
  assert.ok(runner.includes('pulls'));
  assert.ok(runner.includes('ادغام یا منتشر نمی‌شود'));
  assert.ok(!runner.includes("mergePullRequest")&&!runner.includes("merge_method"));
});

test('agent workflow is scheduled, serial, and has no long-lived Supabase or OpenAI secrets',()=>{
  assert.ok(workflow.includes("cron: '*/5 * * * *'"));
  assert.ok(workflow.includes('cancel-in-progress: false'));
  assert.ok(workflow.includes('actions: write'));
  assert.ok(validateWorkflow.includes('workflow_dispatch:'));
  assert.ok(runner.includes('/actions/workflows/validate-app.yml/dispatches'));
  assert.ok(workflow.includes('GITHUB_TOKEN: ${{ github.token }}'));
  assert.ok(!workflow.includes('SUPABASE_SERVICE_ROLE_KEY'));
  assert.ok(!workflow.includes('OPENAI_API_KEY'));
  assert.ok(ciWorkflow.includes('workflow_run:'));
  assert.ok(ciWorkflow.includes("event == 'workflow_dispatch'"));
  assert.ok(ciReporter.includes("run.event !== 'workflow_dispatch'"));
  assert.ok(ciWorkflow.includes('id-token: write'));
  assert.ok(ciWorkflow.includes('scripts/ai-center-agent-ci-report.mjs'));
  assert.ok(ciReporter.includes("action: 'ci_result'"));
  assert.ok(ciReporter.includes('run.conclusion'));
  assert.ok(auditWorkflow.includes("cron: '17 3 * * *'"));
  assert.ok(auditWorkflow.includes('audit_depth:'));
  assert.ok(auditWorkflow.includes('standard'));
  assert.ok(auditWorkflow.includes('deep'));
  assert.ok(!auditWorkflow.includes('  push:'), 'full AI audit must not run on every code push');
  assert.ok(auditScript.includes("process.env.AI_CENTER_AUDIT_DEPTH === 'deep'"));
  assert.ok(auditScript.includes('const contextLimit = scan.auditDepth === "deep" ? 24_000 : 18_000;'));
  assert.ok(validateWorkflow.includes('Run local static source audit without OpenAI/API'));
  assert.ok(validateWorkflow.includes('node scripts/ai-center-static-audit.mjs'));
  assert.ok(staticAuditScript.includes('scanRepository'));
  assert.ok(staticAuditScript.includes('no OpenAI/API request'));
  assert.ok(!staticAuditScript.includes('api.openai.com'), 'local static scan must not call OpenAI');
  assert.ok(auditWorkflow.includes('id-token: write'));
  assert.ok(auditWorkflow.includes('contents: read'));
  assert.ok(!auditWorkflow.includes('contents: write'));
  assert.ok(auditScript.includes("action: 'audit'"));
  assert.ok(agent.includes('async function runScheduledAudit(scanInput: unknown)'));
  assert.ok(agent.includes('function validateAuditScan(value: unknown)'));
  assert.ok(agent.includes('safeAuditPath'));
  assert.ok(agent.includes('scan.reviewContext'));
  assert.ok(agent.includes('allowedPaths.has(finding.path)'));
  assert.ok(agent.includes('function evidenceMatchesFile(sourceContext: string, filePath: string, evidence: string)'));
  assert.ok(agent.includes('evidenceMatchesFile(sourceContext, finding.path, evidence)'));
  assert.ok(agent.includes('auditPathIsProtected'));
  assert.ok(agent.includes('body.scan'));
  assert.ok(agent.includes('140_000'));
  assert.ok(agent.includes('64_000'));
  assert.equal((agent.match(/reasoning: \{ effort: "high" \}/g) || []).length, 1, 'only approved code-repair analysis keeps high reasoning by default');
  assert.ok(agent.includes('reasoning: { effort: auditDepth === "deep" ? "high" : "medium" }'), 'read-only audit defaults to medium and allows explicitly selected deep mode');
  assert.ok(agent.includes('max_output_tokens: auditDepth === "deep" ? 5_000 : 2_500'));
  assert.ok(agent.includes('ai_center_openai_usage'), 'successful API responses must log token counts without prompts');
  assert.ok(agent.includes('tests/mobile-performance.test.cjs'));
  assert.ok(agent.includes('tests/performance-diagnostics-browser.cjs'));
  assert.ok(agent.includes('تست‌های رگرسیون را به‌صورت بین‌فایلی دنبال کن'));
  assert.ok(agent.includes('async function fetchLatestPerformanceEvidence(): Promise<string>'));
  assert.ok(agent.includes('performance_diagnostic_reports?'));
  assert.ok(agent.includes('slowInteractionSamples'));
  assert.ok(agent.includes('frameStallsOver100ms'));
  assert.ok(agent.includes('فراخواننده‌های پرتکرار رندر'));
  assert.ok(agent.includes('scan.auditDepth === "deep" ? "deep" : "standard"'));
  assert.ok(agent.includes('شاخص‌های گزارش‌شده اندازه‌گیری واقعی هستند اما به‌تنهایی علت را اثبات نمی‌کنند'));
  assert.ok(agent.includes('function isReadOnlyPerformanceDiagnosisRequest(request: string): boolean'));
  assert.ok(agent.includes('async function saveQuickPerformanceDiagnosis(requestId: string, audit: any)'));
  assert.ok(agent.includes('outcome: "diagnostic_only"'));
  assert.ok(agent.includes('callOpenAIAudit(sourceContext, diagnosticPaths, [], runtimeEvidence)'));
  assert.ok(agent.includes('pieces.push("FILE " + path + " [runtime repair context]'));
  assert.ok(agent.includes('هیچ فایلی تغییر نکرد و هیچ PR یا انتشار جدیدی ساخته نشد'));
  assert.ok(agent.includes('async function callOpenAIAudit('));
  assert.ok(auditScript.includes("import { scanRepository } from \"./ai-center-audit-scan.mjs\""));
  assert.ok(auditScript.includes('scanRepository(process.cwd(), commitSha)'));
});

test('client shows a specific approval control only for awaiting-approval requests and excludes clarification requests',()=>{
  assert.ok(client.includes("req.status === 'awaiting_approval'"));
  assert.ok(client.includes('data-bb-ai-approve='));
  assert.ok(client.includes('تا روشن‌شدن موارد بالا'));
  assert.ok(client.includes("remoteCall({ action:'approve', requestId:approveId })"));
});

test('the main validation workflow type-checks and syntax-checks the new agent components',()=>{
  assert.ok(validateWorkflow.includes('supabase/functions/ai-center-agent/index.ts'));
  assert.ok(validateWorkflow.includes('scripts/ai-center-agent.mjs'));
  assert.ok(validateWorkflow.includes('scripts/ai-center-agent-ci-report.mjs'));
  assert.ok(validateWorkflow.includes('ai-center-agent-ci.yml'));
  assert.ok(validateWorkflow.includes('ai-center-audit.yml'));
  assert.ok(validateWorkflow.includes('scripts/ai-center-audit.mjs'));
  assert.ok(validateWorkflow.includes('tests/ai-center-agent.test.cjs'));
});


test('shared audit summary explicitly records synthetic financial test totals and failure status',()=>{
  assert.ok(agent.includes('function formatFinancialVerification(signals: Record<string, unknown> | null | undefined): string'));
  assert.ok(agent.includes('formatFinancialVerification(scan.signals)'));
  assert.ok(agent.includes('financialTestsTotal'));
  assert.ok(agent.includes('financialTestsPassed'));
  assert.ok(agent.includes('financialTestsFailed'));
  assert.ok(agent.includes('نتیجه ناسازگار'));
  assert.ok(agent.includes('ناموفق؛ نیازمند بررسی'));
  assert.ok(agent.includes('موفق'));
  assert.ok(agent.includes('آزمون محاسبات مالی با داده ساختگی:'));
});

test('shared audit report persists transparent architecture and calculation signal counts',()=>{
  assert.ok(agent.includes('function formatAuditSignals(signals: Record<string, unknown> | null | undefined): string'));
  assert.ok(agent.includes('نشانه‌های ساختاری (تعداد رخداد؛ به‌تنهایی اثبات خطا نیستند):'));
  assert.ok(agent.includes('نشانه‌های متنی نمودار و محاسبات'));
  assert.ok(agent.includes('formatAuditSignals(scan.signals)'));
});


test('OpenAI provider errors are classified safely and temporary throttles use bounded retries',()=>{
  assert.ok(agent.includes('function openAIRetryDelayMs(response: Response, attempt: number): number | null'));
  assert.ok(agent.includes('async function requestOpenAIResponses(body: Record<string, unknown>, operation: string): Promise<any>'));
  assert.ok(agent.includes('["rate_limit_exceeded", "slow_down"].includes(code)'));
  assert.ok(agent.includes('code === "server_is_overloaded"'));
  assert.ok(agent.includes('response.headers.get("retry-after-ms")'));
  assert.ok(agent.includes('response.headers.get("retry-after")'));
  assert.ok(agent.includes('response.headers.get("x-should-retry")?.toLowerCase() === "false"'));
  assert.ok(agent.includes('attempt < 3'), 'retry count must be bounded');
  assert.ok(agent.includes('delayMs > 10_000'), 'long Retry-After delays must be deferred, not bypassed');
  assert.ok(agent.includes('operation, status: response.status, code, type, model: OPENAI_MODEL'));
  assert.ok(agent.includes('request_id: requestId'));
  assert.ok(agent.includes('requestOpenAIResponses({'));
});


test('AI Center and validation workflows pin Node 24-compatible actions to immutable commits',()=>{
  const workflowSources = [
    workflow, ciWorkflow, auditWorkflow, validateWorkflow,
    agentTestWorkflow, readonlyWorkflow, patchApplyWorkflow, patchPreviewWorkflow
  ];
  const expected = {
    'actions/checkout@': '3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1',
    'actions/setup-node@': '8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0',
    'actions/upload-artifact@': 'cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2',
    'actions/download-artifact@': '9000827ccba6bdab643e8b6fd33ac0654aef8333 # v8.0.2',
    'denoland/setup-deno@': '22d081ff2d3a40755e97629de92e3bcbfa7cf2ed # v2.0.5'
  };
  for (const source of workflowSources) {
    for (const line of source.split(String.fromCharCode(10)).map(line=>line.trim()).filter(line=>line.startsWith('uses:'))) {
      for (const [prefix, revision] of Object.entries(expected)) {
        if (line.startsWith('uses: ' + prefix)) assert.ok(line.includes(revision), 'action is not pinned to the reviewed immutable revision: ' + line);
      }
    }
    for (const oldRef of [
      'actions/checkout@v4',
      'actions/setup-node@v4',
      'actions/upload-artifact@v4',
      'actions/download-artifact@v4'
    ]) assert.ok(!source.includes(oldRef), 'deprecated floating action ref remains: ' + oldRef);
    if (source.includes('actions/setup-node@')) {
      assert.ok(source.includes('node-version: 24') || source.includes('node-version: "24"'), 'workflow must test on Node 24');
    }
  }
  assert.ok(workflow.includes("github.actor == 'striran'"), 'production agent manual dispatch must be restricted to the repository owner');
  assert.ok(workflow.includes("github.event_name == 'schedule'"), 'scheduled production agent runs must remain enabled');
  assert.ok(auditWorkflow.includes("github.actor == 'striran'"), 'read-only audit manual dispatch must be restricted to the repository owner');
  assert.ok(auditWorkflow.includes("github.event_name == 'schedule'"), 'scheduled read-only audits must remain enabled');
  assert.ok(agentTestWorkflow.includes("if: github.actor == 'striran'"), 'connection test must be restricted to the repository owner');
  for (const source of [ciWorkflow,auditWorkflow,agentTestWorkflow,readonlyWorkflow,patchApplyWorkflow,patchPreviewWorkflow,validateWorkflow]) {
    assert.ok(source.includes('persist-credentials: false'), 'read-only checkout must not persist the GitHub token');
  }
  assert.ok(workflow.includes('persist-credentials: true'), 'only the approved production runner keeps checkout credentials for its required branch/PR writes');
});
