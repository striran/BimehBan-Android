'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const core = require('../docs/customer-feedback-core.js');

test('Iranian mobile numbers normalize Latin, Persian, Arabic and international prefixes', () => {
  for (const input of ['09123456789', '+989123456789', '00989123456789', '۰۹۱۲۳۴۵۶۷۸۹', '٠٩١٢٣٤٥٦٧٨٩']) {
    assert.equal(core.normalizePhone(input), '09123456789', input);
  }
  assert.equal(core.normalizePhone('02112345678'), '');
  assert.equal(core.normalizePhone('0912345'), '');
});

test('audience uses unique customers with a valid issued policy and applies the type filter', () => {
  const customers = [
    { id: 'c1', name: 'مشتری اول', phone: '۰۹۱۲۳۴۵۶۷۸۹' },
    { id: 'c2', name: 'مشتری دوم', phone: '02112345678' }
  ];
  const policies = [
    { id: 'p1', customerId: 'c1', number: 'A-1', typeId: 'car', createdAt: '2026-01-01', premium: 100 },
    { id: 'p2', customerId: 'c1', number: 'A-2', typeId: 'fire', createdAt: '2026-02-01', premium: 200 },
    { id: 'p3', customerId: 'c2', number: 'B-1', typeId: 'car', createdAt: '2026-03-01', premium: 300 },
    { id: 'p4', customerId: 'c2', number: 'B-2', typeId: 'car', createdAt: '2026-04-01', cancelled: true, premium: 400 },
    { id: 'p5', customerId: 'missing', number: 'C-1', typeId: 'car', createdAt: '2026-04-01' }
  ];
  const types = [{ id: 'car', name: 'شخص ثالث' }, { id: 'fire', name: 'آتش‌سوزی' }];
  const all = core.getPurchasedContacts(customers, policies, types, {});
  assert.equal(all.length, 2);
  assert.equal(all.find(x => x.customerId === 'c1').policyNumber, 'A-2');
  assert.equal(all.find(x => x.customerId === 'c1').phone, '09123456789');
  assert.equal(all.find(x => x.customerId === 'c2').phone, '');
  const fire = core.getPurchasedContacts(customers, policies, types, { typeId: 'fire' });
  assert.equal(fire.length, 1);
  assert.equal(fire[0].policyTypeName, 'آتش‌سوزی');
});

test('NPS groups use the promoter, passive and detractor ranges', () => {
  assert.equal(core.classifyNps(10), 'promoter');
  assert.equal(core.classifyNps(9), 'promoter');
  assert.equal(core.classifyNps(8), 'passive');
  assert.equal(core.classifyNps(7), 'passive');
  assert.equal(core.classifyNps(6), 'detractor');
  assert.equal(core.classifyNps(0), 'detractor');
  assert.equal(core.classifyNps(11), 'unknown');
});

test('campaign metrics separate sending, delivery, response and unsent statuses', () => {
  const campaign = { id: 'cmp', total_target: 6, eligible_target: 5, excluded_no_consent: 1, excluded_no_mobile: 0 };
  const invitations = [
    { campaign_id: 'cmp', send_status: 'sent', response_status: 'completed' },
    { campaign_id: 'cmp', send_status: 'sent', response_status: 'pending' },
    { campaign_id: 'cmp', send_status: 'delivered', response_status: 'completed' },
    { campaign_id: 'cmp', send_status: 'failed', response_status: 'pending' },
    { campaign_id: 'cmp', send_status: 'queued', response_status: 'pending' },
    { campaign_id: 'cmp', send_status: 'sent', response_status: 'completed', is_test: true }
  ];
  const responses = [
    { campaign_id: 'cmp', overall_rating: 5, nps_score: 10 },
    { campaign_id: 'cmp', overall_rating: 1, nps_score: 5 },
    { campaign_id: 'cmp', overall_rating: 5, nps_score: 9, is_test: true }
  ];
  const cases = [
    { campaign_id: 'cmp', status: 'open' },
    { campaign_id: 'cmp', status: 'resolved' }
  ];
  const m = core.metrics(campaign, invitations, responses, cases);
  assert.equal(m.total, 6);
  assert.equal(m.eligible, 5);
  assert.equal(m.sent, 2);
  assert.equal(m.delivered, 1);
  assert.equal(m.failed, 1);
  assert.equal(m.queued, 1);
  assert.equal(m.answered, 2);
  assert.equal(m.remaining, 1);
  assert.equal(m.notSent, 2);
  assert.equal(m.excludedNoConsent, 1);
  assert.equal(m.responseRate, 67);
  assert.equal(m.averageRating, 3);
  assert.equal(m.nps, 0);
  assert.equal(m.promoters, 1);
  assert.equal(m.detractors, 1);
  assert.equal(m.openCases, 1);
});

test('campaign totals aggregate independently without counting test responses', () => {
  const campaigns = [{ id: 'a', total_target: 3 }, { id: 'b', total_target: 2 }];
  const invitations = [
    { campaign_id: 'a', send_status: 'delivered', response_status: 'completed' },
    { campaign_id: 'a', send_status: 'failed', response_status: 'pending' },
    { campaign_id: 'b', send_status: 'sent', response_status: 'pending' }
  ];
  const total = core.campaignTotals(campaigns, invitations, [{ campaign_id: 'a', overall_rating: 4 }], []);
  assert.equal(total.total, 5);
  assert.equal(total.delivered, 1);
  assert.equal(total.sent, 1);
  assert.equal(total.failed, 1);
  assert.equal(total.answered, 1);
  assert.equal(total.remaining, 1);
});

test('default survey has one required overall rating and optional follow-up questions', () => {
  const questions = core.defaultQuestions();
  assert.equal(questions.length, 5);
  assert.equal(questions.find(q => q.id === 'overall').required, true);
  assert.equal(questions.filter(q => q.required).length, 1);
});

test('public survey page does not expose customer records and loads the token-only client', () => {
  const html = fs.readFileSync(path.join(__dirname, '../docs/feedback.html'), 'utf8');
  const client = fs.readFileSync(path.join(__dirname, '../docs/customer-feedback.js'), 'utf8');
  assert.match(html, /noindex,nofollow,noarchive/);
  assert.match(html, /customer-feedback\.js\?v=/);
  assert.match(client, /public_view/);
  assert.match(client, /public_submit/);
  assert.match(client, /public_optout/);
  assert.match(client, /getElementById\('survey-title'\)/);
  assert.match(client, /alreadyAnswered/);
  assert.match(client, /function setFormVisible/);
  assert.match(client, /bb-survey-hidden/);
  assert.doesNotMatch(html, /customerId|phone_e164|owner_uid|service_role/i);
});

test('admin module registers a lazy-loaded, Firebase-protected voice-of-customer panel', () => {
  const admin = fs.readFileSync(path.join(__dirname, '../docs/customer-feedback-admin.js'), 'utf8');
  assert.match(admin, /registerPage\('customer-feedback'/);
  assert.match(admin, /function feedbackRouteHash/);
  assert.match(admin, /function setFeedbackRoute/);
  assert.match(admin, /addEventListener\('hashchange',handleFeedbackRouteChange\)/);
  assert.match(admin, /aria-current=/);
  assert.doesNotMatch(admin, /bindCampaignForm/, 'campaign form setup must not call an undefined binder');
  assert.match(admin, /registerPage\('customer-feedback'[\s\S]*?bridge\.refresh\(\);/, 'navigation must refresh after this late-loaded page registers');
  assert.match(admin, /fbGetToken\(false\)/);
  assert.match(admin, /x-firebase-api-key/);
  assert.match(admin, /send_test_sms/);
  assert.match(admin, /send_reminder_batch/);
  assert.match(admin, /save_preferences/);
  assert.match(admin, /exportAll/);
  assert.doesNotMatch(admin, /bridge\.commit\(\)/);
  assert.match(admin, /if\(!loaded\)/);
  const mainHtml = fs.readFileSync(path.join(__dirname, '../docs/index.html'), 'utf8');
  const referral = fs.readFileSync(path.join(__dirname, '../docs/referral-program.js'), 'utf8');
  assert.match(referral, /registerPage\('referrals',\s*'باشگاه مشتریان',\s*'network'/);
  assert.match(admin, /registerPage\('customer-feedback','صدای مشتری','message-circle'/);
  assert.match(mainHtml, /\bnetwork:'<circle/);
  assert.match(mainHtml, /'message-circle':'<path/);
  assert.match(mainHtml, /service-worker\.js\?v=sw-r306/);
  assert.match(mainHtml, /data-p="customer-feedback"/);
  assert.match(mainHtml, /function bbDefaultNavOrder\(\)\{return \[[^\]]*'customer-feedback'/);
  assert.match(mainHtml, /function hashP\(\)[\s\S]*?a-zA-Z0-9_-/, 'main route parser must accept hyphenated page IDs');
  assert.match(mainHtml, /box\('صدای مشتری و تجربه مشتری'/);
  assert.match(mainHtml, /customer-feedback-admin\.js\?v=feedback-admin-r8/);
});

test('server requires Firebase identity for management and re-checks consent at send time', () => {
  const fn = fs.readFileSync(path.join(__dirname, '../supabase/functions/customer-feedback/index.ts'), 'utf8');
  assert.match(fn, /accounts:lookup/);
  assert.match(fn, /ai_center_requests/);
  assert.match(fn, /token_hash/);
  assert.match(fn, /public_optout/);
  assert.match(fn, /consent_missing_or_revoked/);
  assert.match(fn, /consent_status !== "opted_in"/);
  assert.match(fn, /send_test_sms/);
  assert.match(fn, /send_reminder_batch/);
  assert.match(fn, /crypto\.getRandomValues/);
});

test('PWA precaches only the feedback module assets and public survey route', () => {
  const sw = fs.readFileSync(path.join(__dirname, '../docs/service-worker.js'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '../docs/index.html'), 'utf8');
  for (const file of ['customer-feedback-core.js', 'customer-feedback-admin.js', 'feedback.html', 'customer-feedback.js']) {
    assert.ok(sw.includes(file), 'missing PWA asset ' + file);
  }
  assert.ok(html.includes('customer-feedback-core.js'));
  assert.ok(html.includes('customer-feedback-admin.js'));
  assert.ok(sw.includes('customer-feedback-admin.js?v=feedback-admin-r8'));
  assert.ok(sw.includes('customer-feedback.js?v=feedback-r2'));
});

test('Customer Voice SIM gateway uses a paired native Android sender and never changes sync code', () => {
  const admin = fs.readFileSync(path.join(__dirname, '../docs/customer-feedback-admin.js'), 'utf8');
  const fn = fs.readFileSync(path.join(__dirname, '../supabase/functions/customer-feedback/index.ts'), 'utf8');
  const migration = fs.readFileSync(path.join(__dirname, '../supabase/migrations/20270101120000_customer_feedback_sim_gateway.sql'), 'utf8');
  const manifest = fs.readFileSync(path.join(__dirname, '../app/src/main/AndroidManifest.xml'), 'utf8');
  const activity = fs.readFileSync(path.join(__dirname, '../app/src/main/java/ir/bimehban/pro/MainActivity.java'), 'utf8');
  const service = fs.readFileSync(path.join(__dirname, '../app/src/main/java/ir/bimehban/pro/SmsGatewayService.java'), 'utf8');
  assert.match(admin, /gateway_pair_code/);
  assert.match(admin, /configureSmsGateway/);
  assert.match(admin, /gateway-pair/);
  assert.match(admin, /gateway_status/);
  assert.match(fn, /customer_feedback_claim_sms_jobs/);
  assert.match(fn, /consent_missing_or_revoked/);
  assert.match(fn, /sms_gateway_auth_required/);
  assert.match(fn, /send_gateway_test_sms/);
  assert.match(fn, /gateway_test_confirmation_required/);
  assert.ok(fn.includes('if (!apiKey) return { provider: "sim_gateway", configured: true, senderConfigured: true };'));
  assert.ok(fn.includes('if (!apiKey || !line) return { provider: "sim_gateway", configured: true, senderConfigured: true };'));
  assert.match(fn, /gateway_confirm_test/);
  assert.match(migration, /is_gateway_test/);
  assert.match(admin, /gateway-confirm-test/);
  assert.match(admin, /testConfirmationPending/);
  const secureStore = fs.readFileSync(path.join(__dirname, '../app/src/main/java/ir/bimehban/pro/SmsGatewaySecureStore.java'), 'utf8');
  assert.match(secureStore, /AndroidKeyStore/);
  assert.match(secureStore, /AES\/GCM\/NoPadding/);
  assert.match(fn, /gateway_confirm_test/);
  assert.match(fn, /gateway_test_confirmation_required/);
  assert.match(fn, /test_confirmed_at/);
  assert.match(fn, /is_gateway_test/);
  assert.ok(fn.includes("p_gateway_test_only: !gateway.testConfirmed"));
  assert.ok(migration.includes("not p_gateway_test_only or j.is_gateway_test"));
  assert.match(fn, /sms_queued_for_gateway/);
  assert.match(fn, /const limit = 1/);
  assert.match(admin, /gateway-confirm-test/);
  assert.match(admin, /دریافت پیامک آزمایشی تأیید شده است/);
  assert.match(migration, /enable row level security/);
  assert.match(migration, /security invoker/);
  assert.match(manifest, /android\.permission\.SEND_SMS/);
  assert.match(manifest, /foregroundServiceType="remoteMessaging"/);
  assert.match(activity, /SmsGatewaySecureStore\.save/);
  assert.match(service, /gateway_claim/);
  assert.match(service, /sendMultipartTextMessage/);
  assert.match(service, /gateway_ack/);
  const app = fs.readFileSync(path.join(__dirname, '../docs/sync-v3-engine.js'), 'utf8');
  assert.match(app, /BBSyncV3Engine/);
  assert.doesNotMatch(fn, /sync-v3-engine|customerOrder|navOrder/);
});
