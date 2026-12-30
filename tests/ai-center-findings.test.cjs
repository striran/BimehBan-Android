'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const requests = fs.readFileSync(path.join(root, 'supabase/functions/ai-center-requests/index.ts'), 'utf8');
const agent = fs.readFileSync(path.join(root, 'supabase/functions/ai-center-agent/index.ts'), 'utf8');
const ui = fs.readFileSync(path.join(root, 'docs/ai-health-center.js'), 'utf8');
const migration = fs.readFileSync(path.join(root, 'supabase/migrations/20261228061334_add_ai_center_folders_and_findings.sql'), 'utf8');
const serviceWorker = fs.readFileSync(path.join(root, 'docs/service-worker.js'), 'utf8');
const validateWorkflow = fs.readFileSync(path.join(root, '.github/workflows/validate-app.yml'), 'utf8');

test('private folders and findings are owner-scoped, protected by RLS, and unavailable to browser roles', () => {
  for (const token of [
    'create table public.ai_center_folders',
    'create table public.ai_center_findings',
    'foreign key (owner_uid, folder_id)',
    'foreign key (owner_uid, request_id)',
    'foreign key (owner_uid, repair_request_id)',
    'alter table public.ai_center_folders enable row level security',
    'alter table public.ai_center_findings enable row level security',
    'revoke all on table public.ai_center_folders from public, anon, authenticated',
    'revoke all on table public.ai_center_findings from public, anon, authenticated',
    'grant select, insert, update, delete on table public.ai_center_folders to service_role',
    'grant select, insert, update, delete on table public.ai_center_findings to service_role'
  ]) assert.ok(migration.includes(token), 'missing private-folder/finding safeguard: ' + token);
  assert.ok(migration.includes('create_ai_center_request_v2'));
  assert.ok(migration.includes('revoke all on function public.create_ai_center_request_v2'));
  assert.ok(migration.includes('grant execute on function public.create_ai_center_request_v2') && migration.includes('to service_role'));
});

test('folder API ensures shared system folders and prevents cross-owner folder or request moves', () => {
  for (const folder of ['صندوق ورودی','گزارش‌ها','اصلاحات','به‌روزرسانی‌ها']) assert.ok(requests.includes(folder));
  assert.ok(requests.includes('async function ensureSystemFolders(ownerUid: string)'));
  assert.ok(requests.includes('action === "create_folder"'));
  assert.ok(requests.includes('customCount >= 20'));
  assert.ok(requests.includes('action === "move_request"'));
  assert.ok(requests.includes('getOwnedFolder(ownerUid, body.folderId)'));
  assert.ok(requests.includes('owner_uid: "eq." + ownerUid'));
  assert.ok(requests.includes('rpc/create_ai_center_request_v2'));
});

test('optional request title, type and folder are validated and sent to the transactional RPC', () => {
  assert.ok(ui.includes('id="bb-ai-title"'));
  assert.ok(ui.includes('id="bb-ai-folder"'));
  assert.ok(ui.includes('id="bb-ai-request-type"'));
  assert.ok(ui.includes('title:requestTitle'));
  assert.ok(ui.includes('folderId:folderId'));
  assert.ok(requests.includes('function cleanTitle(value: unknown, fallback: string)'));
  assert.ok(requests.includes('p_title: title'));
  assert.ok(requests.includes('p_folder_id: folderId'));
  assert.ok(requests.includes('p_request_type: requestType'));
});

test('dismissing a finding defers it into updates and archive remains a distinct action', () => {
  assert.ok(ui.includes('data-bb-ai-finding-action="defer"'));
  assert.ok(ui.includes('status:operation === \'defer\' ? \'deferred\' : \'archived\''));
  assert.ok(ui.includes('یافته در بخش به‌روزرسانی‌ها ذخیره شد؛ حذف نشده است.'));
  assert.ok(ui.includes('data-bb-ai-finding-action="archive"'));
  assert.ok(requests.includes('action === "update_finding"'));
  assert.ok(requests.includes('nextStatus === "deferred" ? "in.(detected,deferred,failed)"'));
  assert.ok(ui.includes("var canDefer = ['detected','deferred','failed'].indexOf(item.status) >= 0;"));
});

test('repair requests are restricted to the existing four-file allowlist and require explicit approval', () => {
  const block = requests.slice(requests.indexOf('const ALLOWED_REPAIR_PATHS = new Set(['), requests.indexOf(']);', requests.indexOf('const ALLOWED_REPAIR_PATHS = new Set([')) + 2);
  assert.equal((block.match(/"docs\//g) || []).length, 4);
  assert.ok(!block.includes('sync-v3'));
  assert.ok(requests.includes('finding.protected_area || !ALLOWED_REPAIR_PATHS.has'));
  assert.ok(requests.includes('action === "start_repair"'));
  assert.ok(requests.includes('requestType') || requests.includes('"repair"'));
  assert.ok(requests.includes('scheduleAiProcessor(request.id)'));
  assert.ok(ui.includes('تأیید اجرای اصلاحات آزمایشی'));
  assert.ok(ui.includes('اجرای patch نیازمند تأیید جداگانه شماست.'));
});

test('audit findings are persisted individually and linked repair states follow real server transitions', () => {
  assert.ok(agent.includes('await ensureAuditFolder()'));
  assert.ok(agent.includes('folder_id: folderId'));
  assert.ok(agent.includes('request_type: "audit"'));
  assert.ok(agent.includes('await rest("ai_center_findings", "POST", findingRows'));
  assert.ok(agent.includes('repair_request_id: "eq." + requestId'));
  assert.ok(agent.includes('const findingStatus: Record<string, string>'));
  assert.ok(agent.includes('status: mapped'));
});

test('the progress modal derives its percent from the current server request status', () => {
  for (const state of ['queued:10','reviewing:20','awaiting_approval:35','approved:45','in_progress:60','testing:85','completed:100','failed:100']) {
    assert.ok(ui.includes(state), 'missing progress status mapping ' + state);
  }
  assert.ok(ui.includes('data-bb-ai-progress-refresh='));
  assert.ok(ui.includes('وضعیت واقعی ثبت‌شده در سرور'));
  assert.ok(ui.includes('conversation.events'));
});

test('the updated AI Center shell is cached under a new version without changing sync-v3 sources', () => {
  assert.ok(serviceWorker.includes('dossier-r294'));
  assert.ok(serviceWorker.includes('ai-health-center.js?v=ui-5'));
  assert.ok(validateWorkflow.includes('tests/ai-center-findings.test.cjs'));
});
