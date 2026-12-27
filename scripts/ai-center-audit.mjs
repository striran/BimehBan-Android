'use strict';
const FUNCTION_URL = 'https://bnlpryssgzftxulvjqvq.supabase.co/functions/v1/ai-center-agent';
const OIDC_AUDIENCE = 'bimehban-ai-center-agent';

async function main() {
  const requestUrl = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
  const requestToken = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!requestUrl || !requestToken) throw new Error('GitHub Actions OIDC is not available');
  const url = new URL(requestUrl);
  url.searchParams.set('audience', OIDC_AUDIENCE);
  const tokenResponse = await fetch(url, {
    headers: { Authorization: 'Bearer ' + requestToken },
    cache: 'no-store',
  });
  const tokenPayload = await tokenResponse.json().catch(() => ({}));
  if (!tokenResponse.ok || typeof tokenPayload.value !== 'string') throw new Error('Could not obtain GitHub Actions identity token');

  const response = await fetch(FUNCTION_URL, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + tokenPayload.value, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'audit' }),
    cache: 'no-store',
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.ok) throw new Error('AI Center audit failed: ' + (payload.error || response.status));
  console.log('Read-only AI Center audit completed. Report request: ' + payload.requestId + '; findings: ' + payload.findings);
}
main().catch(error => {
  console.error('AI Center scheduled audit failed:', error instanceof Error ? error.message : 'unknown error');
  process.exitCode = 1;
});
