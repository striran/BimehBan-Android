'use strict';
const fs = require('node:fs');

const FUNCTION_URL = 'https://bnlpryssgzftxulvjqvq.supabase.co/functions/v1/ai-center-agent';
const OIDC_AUDIENCE = 'bimehban-ai-center-agent';
const event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
const run = event.workflow_run || {};
const branch = String(run.head_branch || '');
const match = branch.match(/^ai-agent\/request-([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})-\d+$/i);

async function getOidcToken() {
  const requestUrl = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
  const requestToken = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!requestUrl || !requestToken) throw new Error('GitHub Actions OIDC is not available');
  const url = new URL(requestUrl);
  url.searchParams.set('audience', OIDC_AUDIENCE);
  const response = await fetch(url, { headers: { Authorization: 'Bearer ' + requestToken }, cache: 'no-store' });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || typeof payload.value !== 'string') throw new Error('Could not obtain GitHub Actions identity token');
  return payload.value;
}

async function main() {
  const repository = event.repository?.full_name || run.head_repository?.full_name || '';
  if (run.event !== 'workflow_dispatch' || repository !== 'striran/BimehBan-Android' || !match) {
    console.log('Workflow run is not an AI Agent pull request; no status update needed.');
    return;
  }
  const token = await getOidcToken();
  const response = await fetch(FUNCTION_URL, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'ci_result',
      requestId: match[1],
      conclusion: run.conclusion,
      runUrl: run.html_url,
    }),
    cache: 'no-store',
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.ok) throw new Error('Could not report CI result: ' + (payload.error || response.status));
  console.log('AI Center request status updated to: ' + payload.status);
}
main().catch(error => {
  console.error('AI Center CI report failed:', error instanceof Error ? error.message : 'unknown error');
  process.exitCode = 1;
});
