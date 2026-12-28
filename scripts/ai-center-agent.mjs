'use strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const REPOSITORY = 'striran/BimehBan-Android';
const BASE_BRANCH = 'main';
const FUNCTION_URL = 'https://bnlpryssgzftxulvjqvq.supabase.co/functions/v1/ai-center-agent';
const OIDC_AUDIENCE = 'bimehban-ai-center-agent';
const ALLOWED_PATHS = new Set([
  'docs/index.html',
  'docs/ai-health-center.js',
  'docs/ai-center-settings.js',
  'docs/performance-diagnostics.js',
]);

function run(command, args) {
  execFileSync(command, args, { stdio: 'inherit', env: process.env });
}
async function getOidcToken() {
  const requestUrl = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
  const requestToken = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!requestUrl || !requestToken) throw new Error('GitHub Actions OIDC is not available');
  const url = new URL(requestUrl);
  url.searchParams.set('audience', OIDC_AUDIENCE);
  const response = await fetch(url, {
    headers: { Authorization: 'Bearer ' + requestToken },
    cache: 'no-store',
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || typeof payload.value !== 'string') throw new Error('Could not obtain GitHub Actions identity token');
  return payload.value;
}
async function callAgent(token, body) {
  const response = await fetch(FUNCTION_URL, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.ok) throw new Error('AI Center agent request failed: ' + (payload.error || response.status));
  return payload;
}
async function report(requestId, status, message) {
  const token = await getOidcToken();
  return await callAgent(token, { action: 'report', requestId, status, message });
}
async function githubApi(path, method, body) {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error('GitHub Actions token is unavailable');
  const response = await fetch('https://api.github.com' + path, {
    method: method || 'GET',
    headers: {
      Authorization: 'Bearer ' + token,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error('GitHub API request failed: ' + response.status + ' ' + (payload.message || 'unknown'));
  return payload;
}
const PROTECTED_SYNC_PATTERNS = [
  /sync-v3/i,
  /BBSyncV3|BBSync/i,
  /fbGetToken|fbConfig|authorizeSyncDeletes/i,
  /\b(?:sync|firebase|fbSync|xsync|databaseURL|onDisconnect|syncCustomerFollow)\b|همگام.?سازی/i,
  /D\(\)\.(customers|policies|rem|claims|files|installments|campaigns|types|settings)(?:\[[^\]]+\]|\.[A-Za-z_$][\w$]*)*\s*(?:=|\+=|-=|\+\+|--)|D\(\)\.(customers|policies|rem|claims|files|installments|campaigns|types|settings)(?:\[[^\]]+\]|\.[A-Za-z_$][\w$]*)*\.(push|splice|pop|shift|unshift|sort|reverse|fill|copyWithin)\s*\(/i,
];
function applyChanges(changes) {
  if (!Array.isArray(changes) || !changes.length || changes.length > 6) throw new Error('Agent returned no usable patch');
  const changedPaths = [];
  for (const change of changes) {
    if (!change || !ALLOWED_PATHS.has(change.path)) throw new Error('Protected or unsupported path blocked: ' + String(change && change.path));
    if (typeof change.find !== 'string' || change.find.length < 24 ||
        typeof change.replace !== 'string' || change.expected_occurrences !== 1) {
      throw new Error('Patch format is invalid');
    }
    if (PROTECTED_SYNC_PATTERNS.some(pattern => pattern.test(change.find) || pattern.test(change.replace))) {
      throw new Error('Patch attempted to touch protected synchronization code');
    }
    const source = fs.readFileSync(change.path, 'utf8');
    const count = source.split(change.find).length - 1;
    if (count !== 1) throw new Error('Exact patch anchor must occur once: ' + change.path + ' (found ' + count + ')');
    fs.writeFileSync(change.path, source.replace(change.find, change.replace), 'utf8');
    changedPaths.push(change.path);
  }
  return Array.from(new Set(changedPaths));
}
function validateProtectedDiff() {
  const diff = execFileSync('git', ['diff', '--', 'docs/index.html', 'docs/ai-health-center.js', 'docs/ai-center-settings.js', 'docs/performance-diagnostics.js'], { encoding: 'utf8' });
  const addedLines = diff.split('\n').filter(line => line.startsWith('+') && !line.startsWith('+++')).join('\n');
  const changedLines = diff.split('\n').filter(line => (line.startsWith('+') && !line.startsWith('+++')) || (line.startsWith('-') && !line.startsWith('---'))).join('\n');
  if (PROTECTED_SYNC_PATTERNS.some(pattern => pattern.test(changedLines))) throw new Error('Patch attempted to modify protected synchronization or business-data logic');
}
async function createPullRequest(branch, backupBranch, requestId, title, summary, paths) {
  const existing = await githubApi('/repos/' + REPOSITORY + '/pulls?state=open&head=striran:' + encodeURIComponent(branch));
  if (Array.isArray(existing) && existing.length) return existing[0];
  return await githubApi('/repos/' + REPOSITORY + '/pulls', 'POST', {
    title: 'AI Agent: ' + String(title || 'درخواست اصلاح').slice(0, 100),
    head: branch,
    base: BASE_BRANCH,
    draft: true,
    body: [
      '## درخواست تأییدشده از مرکز هوشمند',
      '',
      summary,
      '',
      'Request ID: ' + requestId,
      'Pre-change backup branch: ' + backupBranch,
      'Base commit SHA: ' + String(process.env.GITHUB_SHA || 'main'),
      '',
      'فایل‌های تغییرکرده:',
      ...paths.map(path => '- ' + path),
      '',
      '## کنترل‌های ایمنی',
      '- این PR به‌صورت آزمایشی ساخته شده و خودکار ادغام یا منتشر نمی‌شود.',
      '- مسیرهای موتور همگام‌سازی و فایل‌های داده خارج از فهرست مجاز هستند.',
      '- آزمون‌های محلی و آزمون‌های GitHub Actions باید موفق شوند.',
      '- ادغام و انتشار نهایی همچنان به تأیید مستقل مالک برنامه نیاز دارد.',
    ].join('\n'),
  });
}

async function main() {
  const initialToken = await getOidcToken();
  const task = await callAgent(initialToken, {
    action: 'process_next',
    requestId: process.env.AI_CENTER_REQUEST_ID || undefined,
  });
  if (!task.processed) {
    console.log('No approved AI Center request is waiting.');
    return;
  }
  const requestId = task.requestId;
  if (!requestId) throw new Error('Agent response did not include a request identifier');
  if (task.outcome === 'no_change' || task.outcome === 'clarification_required' || task.outcome === 'diagnostic_only') {
    console.log('The agent completed without creating a code patch: ' + task.outcome);
    return;
  }

  try {
    const runId = String(process.env.GITHUB_RUN_ID || 'manual');
    const branch = 'ai-agent/request-' + requestId + '-' + runId;
    const backupBranch = 'backup/ai-agent-before-' + requestId.slice(0, 8) + '-' + runId;
    run('git', ['branch', backupBranch, 'main']);
    run('git', ['push', '-u', 'origin', backupBranch]);
    run('git', ['checkout', '-b', branch, 'main']);
    const changedPaths = applyChanges(task.changes);
    validateProtectedDiff();
    run('git', ['diff', '--check']);
    for (const path of changedPaths) {
      if (path.endsWith('.js')) run('node', ['--check', path]);
    }
    const testFiles = fs.readdirSync('tests').filter(file => file.endsWith('.test.cjs')).sort().map(file => 'tests/' + file);
    if (!testFiles.length) throw new Error('No regression tests were found');
    run('node', ['--test', ...testFiles]);
    run('git', ['config', 'user.name', 'github-actions[bot]']);
    run('git', ['config', 'user.email', '41898282+github-actions[bot]@users.noreply.github.com']);
    run('git', ['add', '--', ...changedPaths]);
    run('git', ['commit', '-m', 'AI Agent: ' + String(task.title || 'approved request').slice(0, 60)]);
    run('git', ['push', '-u', 'origin', branch]);
    const pr = await createPullRequest(branch, backupBranch, requestId, task.title, task.summary, changedPaths);
    await githubApi('/repos/' + REPOSITORY + '/actions/workflows/validate-app.yml/dispatches', 'POST', { ref: branch });
    const message = 'اصلاحات پیشنهادی در یک شاخه آزمایشی ساخته شد و آزمون‌های محلی موفق بودند. درخواست بازبینی و آزمون نهایی در GitHub ایجاد شد: ' + pr.html_url + '\n\nاین تغییر هنوز ادغام یا منتشر نشده است؛ ادغام نهایی به تأیید جداگانه شما نیاز دارد.';
    await report(requestId, 'testing', message);
    console.log('Draft pull request created: ' + pr.html_url);
  } catch (error) {
    const message = 'عامل نتوانست اصلاحات را با موفقیت آماده کند؛ هیچ نسخه‌ای منتشر نشد. علت: ' + (error instanceof Error ? error.message : 'unknown error');
    await report(requestId, 'failed', message).catch(() => {});
    throw error;
  }
}
main().catch(error => {
  console.error('AI Center agent run failed:', error instanceof Error ? error.message : 'unknown error');
  process.exitCode = 1;
});
