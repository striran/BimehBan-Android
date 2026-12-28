'use strict';
const FUNCTION_URL = 'https://bnlpryssgzftxulvjqvq.supabase.co/functions/v1/ai-center-agent-test';
const OIDC_AUDIENCE = 'bimehban-ai-center-agent';

async function getOidcToken() {
  const requestUrl = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
  const requestToken = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!requestUrl || !requestToken) throw new Error('GitHub Actions OIDC is unavailable');
  const url = new URL(requestUrl);
  url.searchParams.set('audience', OIDC_AUDIENCE);
  const response = await fetch(url, { headers: { Authorization: 'Bearer ' + requestToken }, cache: 'no-store' });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || typeof payload.value !== 'string') throw new Error('Could not obtain OIDC token');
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
  if (!response.ok || !payload.ok) throw new Error('Test agent failed: ' + (payload.error || response.status));
  return payload;
}
async function main() {
  const requestId = String(process.env.AI_CENTER_REQUEST_ID || '').trim();
  if (!/^(?:[0-9a-f]{8}|[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.test(requestId)) {
    throw new Error('Enter the 8-character request suffix shown in AI Center, or its full UUID.');
  }
  const token = await getOidcToken();
  const result = await callAgent(token, { action: 'process_next', requestId });
  if (!result.processed) throw new Error('No approved request matched that ID.');
  if (result.outcome === 'patch_ready') {
    await callAgent(token, { action: 'report', requestId: result.requestId, status: 'failed',
      message: 'آزمون ایزوله متوقف شد: خروجی Patch در حالت تست به‌صورت ایمن اجرا نشد و هیچ فایلی تغییر نکرد.' });
    throw new Error('Safety stop: test mode does not create patches or pull requests.');
  }
  if (result.outcome !== 'diagnostic_only') {
    throw new Error('Expected diagnostic_only; received ' + String(result.outcome));
  }
  console.log('PASS: isolated connection test completed without calling the code-generation model, modifying files, creating a branch, or opening a pull request.');
  console.log('Request: ' + result.requestId + ' | Outcome: ' + result.outcome);
}
main().catch(error => { console.error(error instanceof Error ? error.message : 'unknown test error'); process.exitCode = 1; });
