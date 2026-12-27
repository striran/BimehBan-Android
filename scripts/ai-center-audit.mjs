'use strict';
import { scanRepository } from "./ai-center-audit-scan.mjs";

const FUNCTION_URL = 'https://bnlpryssgzftxulvjqvq.supabase.co/functions/v1/ai-center-agent';
const OIDC_AUDIENCE = 'bimehban-ai-center-agent';
const MAX_BODY_BYTES = 48000;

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

function preparePayload(scan) {
  let payload = { action: 'audit', scan: scan };
  let encoded = JSON.stringify(payload);
  if (new TextEncoder().encode(encoded).length <= MAX_BODY_BYTES) return encoded;

  scan.reviewContext = scan.reviewContext.slice(0, 17000);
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
