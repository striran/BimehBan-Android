'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const edge = fs.readFileSync(path.join(root, 'supabase/functions/ai-center-agent/index.ts'), 'utf8');
const migrationPath = fs.readdirSync(path.join(root, 'supabase/migrations'))
  .find((name) => /^\d+_ai_center_oidc_jti_replay_guard\.sql$/.test(name));
assert.ok(migrationPath, 'timestamped OIDC replay migration must exist');
const migration = fs.readFileSync(path.join(root, 'supabase/migrations', migrationPath), 'utf8');
const validationWorkflow = fs.readFileSync(path.join(root, '.github/workflows/validate-app.yml'), 'utf8');
const runner = fs.readFileSync(path.join(root, 'scripts/ai-center-agent.mjs'), 'utf8');
const ciReporter = fs.readFileSync(path.join(root, 'scripts/ai-center-agent-ci-report.mjs'), 'utf8');
const auditRunner = fs.readFileSync(path.join(root, 'scripts/ai-center-audit.mjs'), 'utf8');
const postgresIntegration = fs.readFileSync(path.join(root, 'tests/ai-center-oidc-replay-postgres.test.sh'), 'utf8');

test('OIDC jti is required only after the GitHub signature has been verified', () => {
  const signatureCheck = edge.indexOf('if (!validSignature) return null;');
  const jtiCheck = edge.indexOf('typeof claims.jti === "string"');
  const validClaims = edge.indexOf('const validClaims =');
  assert.ok(signatureCheck >= 0 && validClaims > signatureCheck && jtiCheck > validClaims);
  assert.ok(edge.includes('claims.jti.length >= 1 && claims.jti.length <= 256'));
  assert.ok(edge.includes('char.charCodeAt(0) < 32'));
  assert.ok(edge.includes('char.charCodeAt(0) === 127'));
});

test('the Edge Function hashes jti and persists no raw JWT or raw jti', () => {
  const helperStart = edge.indexOf('async function sha256Hex(');
  const helperEnd = edge.indexOf('function serviceHeaders(', helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart);
  const helper = edge.slice(helperStart, helperEnd);
  assert.ok(helper.includes('crypto.subtle.digest("SHA-256"'));
  assert.ok(helper.includes('p_jti_hash: jtiHash'));
  assert.ok(helper.includes('rpc/consume_ai_center_oidc_jti'));
  assert.ok(helper.includes('return result === true;'));
  assert.ok(!helper.includes('p_jti:'));
  assert.ok(!helper.includes('Authorization:'));
});

test('replay guard runs after supported action/workflow validation and before privileged handlers', () => {
  const actionValidation = edge.indexOf('if (!["report", "ci_result", "audit", "process_next"]');
  const consume = edge.indexOf('await consumeGithubActionsJti(identity)');
  const report = edge.indexOf('if (body.action === "report") return await reportResult(body);');
  const ci = edge.indexOf('if (body.action === "ci_result") return await reportCiResult(body);');
  const audit = edge.indexOf('if (body.action === "audit") {', report);
  const process = edge.indexOf('return json(await processNext(requestId));');
  assert.ok(actionValidation >= 0 && consume > actionValidation);
  assert.ok(report > consume && ci > consume && audit > consume && process > consume);
  assert.ok(edge.includes('github_workflow_replay_guard_unavailable'), 'the endpoint must fail closed if the replay ledger is unavailable');
  assert.ok(edge.includes('github_workflow_token_replayed_or_invalid'), 'duplicate token use must be rejected');
  assert.ok(edge.includes('}, 503);'));
  assert.ok(edge.includes('}, 409);'));
});

test('migration stores a unique digest and uses an atomic conflict-safe insert', () => {
  assert.ok(migration.includes('jti_hash text primary key'));
  assert.ok(migration.includes("jti_hash ~ '^[0-9a-f]{64}$'"));
  assert.ok(migration.includes('on conflict (jti_hash) do nothing'));
  assert.ok(migration.includes('get diagnostics inserted_count = row_count'));
  assert.ok(migration.includes('return inserted_count = 1'));
  assert.ok(migration.includes("expires_at < v_now - interval '24 hours'"));
});

test('migration keeps the ledger private and uses an invoker-only least-privilege RPC', () => {
  assert.ok(migration.includes('create schema if not exists private'));
  assert.ok(migration.includes('revoke all on schema private from public, anon, authenticated'));
  assert.ok(migration.includes('grant usage on schema private to service_role'));
  assert.ok(migration.includes('alter table private.ai_center_oidc_jti_uses enable row level security'));
  assert.ok(migration.includes('revoke all on table private.ai_center_oidc_jti_uses from public, anon, authenticated, service_role'));
  assert.ok(migration.includes('grant select, insert, delete on table private.ai_center_oidc_jti_uses to service_role'));
  assert.ok(migration.includes('revoke all on schema private from public, anon, authenticated'));
  assert.ok(!migration.includes('grant usage on schema private to anon'));
  assert.ok(!migration.includes('grant usage on schema private to authenticated'));
  assert.ok(migration.includes('security invoker'));
  assert.ok(!migration.includes('security definer'));
  assert.ok(migration.includes("set search_path = ''"));
  assert.ok(migration.includes('from public'));
  assert.ok(migration.includes('from anon, authenticated'));
  assert.ok(migration.includes('p_workflow_ref is null'));
  assert.ok(migration.includes('p_event_name is null'));
  assert.ok(postgresIntegration.includes('null, null'));
  assert.ok(migration.includes('to service_role'));
  assert.ok(migration.includes('striran/BimehBan-Android/.github/workflows/ai-center-agent.yml@refs/heads/main'));
  assert.ok(migration.includes("p_event_name in ('schedule', 'workflow_dispatch')"));
  assert.ok(migration.includes("p_event_name = 'workflow_run'"));
  assert.ok(migration.includes("p_event_name in ('schedule', 'workflow_dispatch', 'push')"));
});

test('OIDC replay guard is part of the CI suite and remains isolated from Firebase Sync v3', () => {
  assert.ok(validationWorkflow.includes('tests/ai-center-oidc-replay-guard.test.cjs'));
  assert.ok(validationWorkflow.includes('image: postgres:17'));
  assert.ok(validationWorkflow.includes('id-token: write'));
  assert.ok(validationWorkflow.includes('tests/ai-center-oidc-token-uniqueness.test.mjs'));
  assert.ok(validationWorkflow.includes('tests/ai-center-oidc-replay-postgres.test.sh'));
  assert.ok(postgresIntegration.includes('seq 1 16'));
  assert.ok(postgresIntegration.includes('[[ "$true_count" == "1" ]]'));
  assert.ok(postgresIntegration.includes('[[ "$false_count" == "15" ]]'));
  assert.ok(postgresIntegration.includes("has_table_privilege('service_role', 'private.ai_center_oidc_jti_uses', 'SELECT')"));
  assert.ok(postgresIntegration.includes("has_schema_privilege('anon', 'private', 'USAGE')"));
  assert.ok(postgresIntegration.includes('for restricted_role in anon authenticated'));
  assert.ok(postgresIntegration.includes('anon unexpectedly has RPC execute permission'));
  assert.ok(!migration.toLowerCase().includes('firebase'));
  assert.ok(!migration.toLowerCase().includes('sync-v3'));
  assert.ok(!migration.includes('ai_center_requests'));
  assert.ok(!migration.includes('ai_center_messages'));
});

test('each privileged workflow action obtains a fresh one-use OIDC token', () => {
  const reportStart = runner.indexOf('async function report(');
  const reportEnd = runner.indexOf('async function githubApi(', reportStart);
  assert.ok(reportStart >= 0 && reportEnd > reportStart);
  const reportHelper = runner.slice(reportStart, reportEnd);
  assert.ok(reportHelper.includes('const token = await getOidcToken()'));
  assert.ok(reportHelper.includes("action: 'report'"));

  const initialToken = runner.indexOf('const initialToken = await getOidcToken()');
  assert.ok(initialToken >= 0);
  assert.ok(reportEnd < initialToken, 'the report helper must be separate from the initial process_next token');
  assert.ok(ciReporter.includes('const token = await getOidcToken()'));
  assert.ok(ciReporter.includes("action: 'ci_result'"));
  assert.ok(auditRunner.includes('const token = await getOidcToken()'));
  assert.ok(auditRunner.includes("action: 'audit'"));
});

test('GitHub token uniqueness test never logs the raw JWT or jti', () => {
  const tokenTest = fs.readFileSync(path.join(root, 'tests/ai-center-oidc-token-uniqueness.test.mjs'), 'utf8');
  assert.ok(tokenTest.includes('Promise.all([requestJti(), requestJti()])'));
  assert.ok(tokenTest.includes('firstJti === secondJti'));
  assert.ok(tokenTest.includes('No token or identifier was logged'));
  assert.ok(!tokenTest.includes('console.log(body.value)'));
  assert.ok(!tokenTest.includes('console.log(firstJti)'));
});
