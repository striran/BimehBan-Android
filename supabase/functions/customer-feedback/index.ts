import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const PROJECT_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SECRET_KEYS = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
const SERVICE_KEY = SECRET_KEYS.default ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const PUBLIC_BASE_URL = "https://striran.github.io/BimehBan-Android/feedback.html";
const ALLOWED_ORIGIN = "https://striran.github.io";
const corsHeaders = {
  "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-firebase-api-key",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
  "Vary": "Origin",
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Pragma": "no-cache" },
  });
}

function now() { return new Date().toISOString(); }
function str(value: unknown, max = 500) { return String(value ?? "").trim().slice(0, max); }
function phone(value: unknown): string {
  let s = String(value ?? "").replace(/[۰-۹٠-٩]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d) >= 0 ? "۰۱۲۳۴۵۶۷۸۹".indexOf(d) : "٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[^\d+]/g, "");
  if (s.startsWith("+98")) s = "0" + s.slice(3);
  else if (s.startsWith("0098")) s = "0" + s.slice(4);
  else if (s.startsWith("98") && s.length === 12) s = "0" + s.slice(2);
  return /^09\d{9}$/.test(s) ? s : "";
}
function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function sha256(value: string) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).map(x => x.toString(16).padStart(2, "0")).join("");
}
function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes).map(x => x.toString(16).padStart(2, "0")).join("");
}
function serviceHeaders(extra: Record<string, string> = {}) {
  return { apikey: SERVICE_KEY, "Content-Type": "application/json", ...extra };
}
async function rest(path: string, method = "GET", body?: unknown, prefer = ""): Promise<any> {
  if (!PROJECT_URL || !SERVICE_KEY) throw new Error("server_not_configured");
  const headers = serviceHeaders(prefer ? { Prefer: prefer } : {});
  const response = await fetch(PROJECT_URL + "/rest/v1/" + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store", signal: AbortSignal.timeout(12_000),
  });
  const raw = await response.text();
  let data: any = null;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = null; }
  if (!response.ok) {
    const error = data?.message || data?.details || "database_http_" + response.status;
    console.error("customer_feedback_database_error", response.status, String(error).slice(0, 180));
    throw new Error("database_error");
  }
  return data;
}
async function select(table: string, query: URLSearchParams) {
  return rest(table + "?" + query.toString());
}
async function verifyOwner(req: Request): Promise<string | null> {
  const authorization = req.headers.get("authorization") ?? "";
  const match = authorization.match(/^Bearer\s+([^\s]+)$/i);
  const firebaseApiKey = req.headers.get("x-firebase-api-key") ?? "";
  if (!match || match[1].length > 5000 || firebaseApiKey.length < 20 || firebaseApiKey.length > 150) return null;
  const response = await fetch(
    "https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" + encodeURIComponent(firebaseApiKey),
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken: match[1] }), signal: AbortSignal.timeout(8_000) },
  ).catch(() => null);
  if (!response || !response.ok) return null;
  const result = await response.json().catch(() => null);
  const user = Array.isArray(result?.users) ? result.users[0] : null;
  const uid = String(user?.localId || "");
  if (!uid || uid.length > 128) return null;
  const q = new URLSearchParams({ select: "id", owner_uid: "eq." + uid, limit: "1" });
  const rows = await select("ai_center_requests", q).catch(() => []);
  return Array.isArray(rows) && rows.length ? uid : null;
}

async function queueSmsJob(ownerUid: string, invitation: any, message: string, idempotencyKey: string) {
  const existingRows = await select("customer_feedback_sms_jobs", new URLSearchParams({
    select: "id,status", idempotency_key: "eq." + idempotencyKey, owner_uid: "eq." + ownerUid, limit: "1",
  }));
  const existing = Array.isArray(existingRows) ? existingRows[0] : null;
  if (existing) {
    if (existing.status === "failed") {
      await rest("customer_feedback_sms_jobs?id=eq." + existing.id + "&owner_uid=eq." + encodeURIComponent(ownerUid), "PATCH", {
        status: "queued", claim_token: null, claim_expires_at: null, last_error: "", updated_at: now(),
      }, "return=minimal");
      return { queued: true, reused: true };
    }
    return { queued: existing.status === "queued" || existing.status === "claimed", reused: true };
  }
  const inserted = await rest("customer_feedback_sms_jobs?on_conflict=idempotency_key", "POST", {
    owner_uid: ownerUid, campaign_id: invitation.campaign_id || null, invitation_id: invitation.id || null,
    idempotency_key: idempotencyKey, phone_e164: phone(invitation.phone_e164),
    message_body: str(message, 1200), status: "queued",
  }, "resolution=ignore-duplicates,return=representation");
  if (Array.isArray(inserted) && inserted.length) return { queued: true, reused: false };
  const afterRows = await select("customer_feedback_sms_jobs", new URLSearchParams({
    select: "status", owner_uid: "eq." + ownerUid, idempotency_key: "eq." + idempotencyKey, limit: "1",
  }));
  const after = Array.isArray(afterRows) ? afterRows[0] : null;
  return { queued: Boolean(after && ["queued","claimed"].includes(after.status)), reused: true };
}
async function gatewayStatus(ownerUid: string) {
  const rows = await select("customer_feedback_sms_gateways", new URLSearchParams({
    select: "active,device_label,last_seen_at,network_state,sim_state,sms_permission,last_error,paired_at,last_test_sent_at,test_confirmed_at",
    owner_uid: "eq." + ownerUid, limit: "1",
  }));
  const gateway = Array.isArray(rows) ? rows[0] : null;
  const jobs = await select("customer_feedback_sms_jobs", new URLSearchParams({
    select: "status", owner_uid: "eq." + ownerUid, status: "in.(queued,claimed,failed)", limit: "10000",
  }));
  const counts = { queued: 0, claimed: 0, failed: 0 };
  (Array.isArray(jobs) ? jobs : []).forEach((job: any) => { if (job.status in counts) counts[job.status as keyof typeof counts]++; });
  const seenAt = gateway?.last_seen_at ? new Date(gateway.last_seen_at).getTime() : 0;
  const ready = gateway?.network_state === "online" && gateway?.sim_state === "ready" && gateway?.sms_permission === true;
  const testSentAt = gateway?.last_test_sent_at ? new Date(gateway.last_test_sent_at).getTime() : 0;
  const testConfirmedAt = gateway?.test_confirmed_at ? new Date(gateway.test_confirmed_at).getTime() : 0;
  const testConfirmed = Boolean(testSentAt && testConfirmedAt && testConfirmedAt >= testSentAt);
  return { paired: Boolean(gateway?.active), online: Boolean(gateway?.active && ready && seenAt && Date.now() - seenAt < 75_000),
    deviceLabel: gateway?.device_label || "", lastSeenAt: gateway?.last_seen_at || null,
    networkState: gateway?.network_state || "unknown", simState: gateway?.sim_state || "unknown",
    smsPermission: gateway?.sms_permission === true, lastError: gateway?.last_error || "",
    pairedAt: gateway?.paired_at || null, lastTestSentAt: gateway?.last_test_sent_at || null,
    testConfirmedAt: gateway?.test_confirmed_at || null, testConfirmed,
    testConfirmationPending: Boolean(testSentAt && !testConfirmed && Date.now() - testSentAt < 10 * 60_000),
    queue: counts };
}
async function createGatewayPairCode(ownerUid: string) {
  const raw = crypto.getRandomValues(new Uint32Array(1))[0] % 100000000;
  const code = String(raw).padStart(8, "0");
  const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
  await rest("customer_feedback_sms_pair_codes?owner_uid=eq." + encodeURIComponent(ownerUid) + "&used_at=is.null", "PATCH", {
    used_at: now(),
  }, "return=minimal");
  await rest("customer_feedback_sms_pair_codes", "POST", {
    owner_uid: ownerUid, code_hash: await sha256(code), expires_at: expiresAt,
  }, "return=minimal");
  await audit(ownerUid, "sms_gateway_pair_code_created");
  return json({ ok: true, code, expiresAt });
}
async function pairSmsGateway(ownerUid: string, body: any) {
  const code = str(body.code, 12).replace(/[^0-9]/g, "");
  if (!/^\d{8}$/.test(code)) return json({ ok: false, error: "invalid_pair_code" }, 400);
  const codeHash = await sha256(code);
  const activeCodes = await select("customer_feedback_sms_pair_codes", new URLSearchParams({
    select: "id,code_hash,attempts", owner_uid: "eq." + ownerUid,
    used_at: "is.null", expires_at: "gt." + now(), attempts: "lt.5",
    order: "created_at.desc", limit: "1",
  }));
  const activeCode = Array.isArray(activeCodes) ? activeCodes[0] : null;
  if (!activeCode) return json({ ok: false, error: "pair_code_expired_or_invalid" }, 409);
  if (activeCode.code_hash !== codeHash) {
    const nextAttempts = Number(activeCode.attempts || 0) + 1;
    await rest("customer_feedback_sms_pair_codes?id=eq." + activeCode.id + "&owner_uid=eq." + encodeURIComponent(ownerUid) + "&used_at=is.null", "PATCH", {
      attempts: nextAttempts, used_at: nextAttempts >= 5 ? now() : null,
    }, "return=minimal");
    return json({ ok: false, error: "pair_code_expired_or_invalid" }, 409);
  }
  const rows = await rest("customer_feedback_sms_pair_codes?id=eq." + activeCode.id +
    "&owner_uid=eq." + encodeURIComponent(ownerUid) + "&code_hash=eq." + encodeURIComponent(codeHash) +
    "&used_at=is.null&expires_at=gt." + encodeURIComponent(now()) + "&attempts=lt.5",
    "PATCH", { used_at: now(), attempts: 5 }, "return=representation");
  if (!Array.isArray(rows) || !rows.length) return json({ ok: false, error: "pair_code_expired_or_invalid" }, 409);
  await rest("customer_feedback_sms_pair_codes?owner_uid=eq." + encodeURIComponent(ownerUid) + "&used_at=is.null", "PATCH", {
    used_at: now(),
  }, "return=minimal");
  const token = randomToken();
  await rest("customer_feedback_sms_gateways?on_conflict=owner_uid", "POST", {
    owner_uid: ownerUid, token_hash: await sha256(token), active: true, device_label: "android",
    network_state: "unknown", sim_state: "unknown", sms_permission: false, last_error: "",
    last_test_sent_at: null, test_confirmed_at: null, paired_at: now(), updated_at: now(),
  }, "resolution=merge-duplicates,return=minimal");
  await audit(ownerUid, "sms_gateway_paired");
  return json({ ok: true, token, message: "درگاه گوشی جفت شد؛ مجوز پیامک را در گوشی تأیید کنید." });
}
async function sendGatewayTestSms(ownerUid: string, body: any) {
  const recipient = phone(body.phone);
  if (!recipient) return json({ ok: false, error: "invalid_test_phone" }, 400);
  const gateway = await gatewayStatus(ownerUid);
  if (!gateway.paired || !gateway.online || gateway.networkState !== "online" ||
      gateway.simState !== "ready" || gateway.smsPermission !== true) {
    return json({ ok: false, error: "gateway_not_ready", gateway }, 409);
  }
  const recent = await select("customer_feedback_sms_jobs", new URLSearchParams({
    select: "id", owner_uid: "eq." + ownerUid, idempotency_key: "like.gateway-test:%",
    created_at: "gte." + new Date(Date.now() - 3600_000).toISOString(), limit: "3",
  }));
  if (Array.isArray(recent) && recent.length >= 3) return json({ ok: false, error: "gateway_test_rate_limited" }, 429);
  const idempotencyKey = "gateway-test:" + crypto.randomUUID();
  await rest("customer_feedback_sms_gateways?owner_uid=eq." + encodeURIComponent(ownerUid), "PATCH", {
    last_test_sent_at: null, test_confirmed_at: null, updated_at: now(),
  }, "return=minimal");
  await rest("customer_feedback_sms_jobs", "POST", {
    owner_uid: ownerUid, campaign_id: null, invitation_id: null, idempotency_key: idempotencyKey,
    phone_e164: recipient, is_gateway_test: true,
    message_body: "پیام آزمایشی بیمه‌بان پرو: این پیام برای بررسی ارسال از سیم‌کارت گوشی درگاه است. اگر دریافتش کردید، در برنامه تأیید کنید.",
    status: "queued",
  }, "return=minimal");
  await audit(ownerUid, "sms_gateway_test_queued", undefined, undefined, { recipientLast4: recipient.slice(-4) });
  return json({ ok: true, queued: true, provider: "sim_gateway", message: "gateway_test_queued" });
}
async function verifyGateway(req: Request): Promise<string | null> {
  const authorization = req.headers.get("authorization") ?? "";
  const match = authorization.match(/^Bearer\s+([^\s]+)$/i);
  if (!match || !/^[a-f0-9]{64}$/i.test(match[1])) return null;
  const tokenHash = await sha256(match[1]);
  const rows = await select("customer_feedback_sms_gateways", new URLSearchParams({
    select: "owner_uid", token_hash: "eq." + tokenHash, active: "eq.true", limit: "1",
  })).catch(() => []);
  const row = Array.isArray(rows) ? rows[0] : null;
  return row ? String(row.owner_uid || "") : null;
}
async function gatewayHandler(ownerUid: string, body: any) {
  const action = str(body.action, 40);
  if (action === "gateway_heartbeat") {
    await rest("customer_feedback_sms_gateways?owner_uid=eq." + encodeURIComponent(ownerUid), "PATCH", {
      last_seen_at: now(), device_label: str(body.deviceLabel || "android", 80),
      network_state: str(body.networkState || "online", 20),
      sim_state: str(body.simState || "unknown", 30), sms_permission: body.smsPermission === true,
      last_error: str(body.lastError, 120), updated_at: now(),
    }, "return=minimal");
    return json({ ok: true, serverTime: now() });
  }
  if (action === "gateway_claim") {
    await rest("customer_feedback_sms_gateways?owner_uid=eq." + encodeURIComponent(ownerUid), "PATCH", {
      last_seen_at: now(), device_label: str(body.deviceLabel || "android", 80),
      network_state: str(body.networkState || "online", 20),
      sim_state: str(body.simState || "unknown", 30), sms_permission: body.smsPermission === true,
      last_error: str(body.lastError, 120), updated_at: now(),
    }, "return=minimal");
    if (body.smsPermission !== true || str(body.simState, 30) !== "ready" || str(body.networkState, 20) !== "online") {
      return json({ ok: true, jobs: [], blocked: true, reason: "gateway_not_ready" });
    }
    const limit = 1;
    const gateway = await gatewayStatus(ownerUid);
    const claimed = await rest("rpc/customer_feedback_claim_sms_jobs", "POST", {
      p_owner_uid: ownerUid, p_limit: limit, p_gateway_test_only: !gateway.testConfirmed,
    });
    const jobs: any[] = [];
    for (const job of (Array.isArray(claimed) ? claimed : [])) {
      if (job.invitation_id) {
        const invitationRows = await select("customer_feedback_invitations", new URLSearchParams({
          select: "customer_id,phone_e164,is_test,response_status", id: "eq." + job.invitation_id, owner_uid: "eq." + ownerUid, limit: "1",
        }));
        const invitation = Array.isArray(invitationRows) ? invitationRows[0] : null;
        if (!invitation) {
          await rest("customer_feedback_sms_jobs?id=eq." + job.id, "PATCH", { status: "cancelled", last_error: "invitation_missing", claim_token: null, claim_expires_at: null, updated_at: now() }, "return=minimal");
          continue;
        }
        if (!invitation.is_test) {
          if (invitation.response_status !== "pending") {
            await rest("customer_feedback_sms_jobs?id=eq." + job.id, "PATCH", { status: "cancelled", last_error: "customer_already_responded", claim_token: null, claim_expires_at: null, updated_at: now() }, "return=minimal");
            continue;
          }
          const campaignRows = await select("customer_feedback_campaigns", new URLSearchParams({
            select: "status", id: "eq." + job.campaign_id, owner_uid: "eq." + ownerUid, limit: "1",
          }));
          const campaign = Array.isArray(campaignRows) ? campaignRows[0] : null;
          if (!campaign || campaign.status !== "active") {
            await rest("customer_feedback_sms_jobs?id=eq." + job.id, "PATCH", { status: "cancelled", last_error: "campaign_not_active", claim_token: null, claim_expires_at: null, updated_at: now() }, "return=minimal");
            await rest("customer_feedback_invitations?id=eq." + job.invitation_id, "PATCH", { send_status: "skipped", last_error: "campaign_not_active", updated_at: now() }, "return=minimal");
            continue;
          }
          const prefs = await select("customer_feedback_sms_preferences", new URLSearchParams({
            select: "phone_e164,consent_status", owner_uid: "eq." + ownerUid, customer_id: "eq." + String(invitation.customer_id), limit: "1",
          }));
          const pref = Array.isArray(prefs) ? prefs[0] : null;
          if (!pref || pref.consent_status !== "opted_in" || phone(pref.phone_e164) !== phone(invitation.phone_e164) || phone(invitation.phone_e164) !== phone(job.phone_e164)) {
            await rest("customer_feedback_sms_jobs?id=eq." + job.id, "PATCH", { status: "cancelled", last_error: "consent_missing_or_revoked", claim_token: null, claim_expires_at: null, updated_at: now() }, "return=minimal");
            await rest("customer_feedback_invitations?id=eq." + job.invitation_id, "PATCH", { send_status: "skipped", last_error: "consent_missing_or_revoked", updated_at: now() }, "return=minimal");
            continue;
          }
        }
      }
      jobs.push({ id: job.id, claimToken: job.claim_token, phone: job.phone_e164, message: job.message_body });
    }
    return json({ ok: true, jobs });
  }
  if (action === "gateway_ack") {
    const jobId = str(body.jobId, 64), claimToken = str(body.claimToken, 64);
    const success = body.success === true;
    if (!jobId || !claimToken) return json({ ok: false, error: "invalid_job_ack" }, 400);
    const rows = await select("customer_feedback_sms_jobs", new URLSearchParams({
      select: "id,invitation_id,campaign_id,is_gateway_test", id: "eq." + jobId, owner_uid: "eq." + ownerUid,
      status: "eq.claimed", claim_token: "eq." + claimToken, limit: "1",
    }));
    const job = Array.isArray(rows) ? rows[0] : null;
    if (!job) return json({ ok: false, error: "job_claim_not_found" }, 409);
    const code = success ? "" : str(body.error || "android_sms_send_failed", 120);
    const updated = await rest("customer_feedback_sms_jobs?id=eq." + jobId + "&owner_uid=eq." +
      encodeURIComponent(ownerUid) + "&status=eq.claimed&claim_token=eq." + encodeURIComponent(claimToken), "PATCH", {
      status: success ? "sent" : "failed", submitted_at: success ? now() : null,
      claim_token: null, claim_expires_at: null, last_error: code, updated_at: now(),
    }, "return=representation");
    if (!Array.isArray(updated) || !updated.length) return json({ ok: false, error: "job_already_acknowledged" }, 409);
    if (job.is_gateway_test === true) {
      await rest("customer_feedback_sms_gateways?owner_uid=eq." + encodeURIComponent(ownerUid), "PATCH", {
        last_test_sent_at: success ? now() : null, test_confirmed_at: null,
        last_error: success ? "" : code, updated_at: now(),
      }, "return=minimal");
    }
    if (job.invitation_id) {
      const invitationRows = await select("customer_feedback_invitations", new URLSearchParams({
        select: "attempt_count", id: "eq." + job.invitation_id, owner_uid: "eq." + ownerUid, limit: "1",
      }));
      const attempt = Number(Array.isArray(invitationRows) && invitationRows[0]?.attempt_count || 0) + 1;
      await rest("customer_feedback_invitations?id=eq." + job.invitation_id + "&owner_uid=eq." + encodeURIComponent(ownerUid), "PATCH", {
        send_status: success ? "sent" : "failed", provider: "sim_gateway",
        attempt_count: attempt, sent_at: success ? now() : null, last_error: code, updated_at: now(),
      }, "return=minimal");
    }
    await audit(ownerUid, success ? "sms_gateway_sent" : "sms_gateway_failed", job.campaign_id, job.invitation_id,
      { jobId, error: code });
    return json({ ok: true, acknowledged: true, status: success ? "sent" : "failed" });
  }
  return json({ ok: false, error: "unknown_gateway_action" }, 400);
}
async function audit(ownerUid: string, event: string, campaignId?: string, invitationId?: string, details: Record<string, unknown> = {}) {
  await rest("customer_feedback_audit", "POST", {
    owner_uid: ownerUid, event_type: event, campaign_id: campaignId || null,
    invitation_id: invitationId || null, details,
  }, "return=minimal").catch(error => console.warn("feedback_audit_unavailable", String(error).slice(0, 100)));
}
function smsProvider() {
  const provider = (Deno.env.get("CUSTOMER_FEEDBACK_SMS_PROVIDER") || "sim_gateway").toLowerCase();
  if (provider === "kavenegar") {
    const apiKey = Deno.env.get("KAVENEGAR_API_KEY") || "";
    const sender = Deno.env.get("KAVENEGAR_SENDER") || "";
    if (!apiKey) return { provider: "sim_gateway", configured: true, senderConfigured: true };
    return { provider, configured: true, senderConfigured: Boolean(sender), apiKey, sender };
  }
  if (provider === "smsir") {
    const apiKey = Deno.env.get("SMSIR_API_KEY") || "";
    const line = Deno.env.get("SMSIR_LINE_NUMBER") || "";
    if (!apiKey || !line) return { provider: "sim_gateway", configured: true, senderConfigured: true };
    return { provider, configured: true, senderConfigured: true, apiKey, line };
  }
  if (provider === "sim_gateway") {
    return { provider, configured: true, senderConfigured: true };
  }
  return { provider: "unconfigured", configured: false, senderConfigured: false };
}
async function sendSms(to: string, message: string) {
  const cfg = smsProvider();
  if (!cfg.configured) throw new Error("sms_provider_not_configured");
  if (cfg.provider === "kavenegar") {
    const params = new URLSearchParams({ receptor: to, message });
    if (cfg.sender) params.set("sender", cfg.sender);
    const response = await fetch("https://api.kavenegar.com/v1/" + encodeURIComponent(String(cfg.apiKey || "")) + "/sms/send.json", {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: params,
      signal: AbortSignal.timeout(15_000),
    }).catch(() => null);
    if (!response) throw new Error("sms_gateway_unreachable");
    const payload: any = await response.json().catch(() => null);
    if (!response.ok || Number(payload?.return?.status) !== 200) throw new Error("sms_gateway_rejected");
    const item = Array.isArray(payload?.entries) ? payload.entries[0] : Array.isArray(payload?.data) ? payload.data[0] : null;
    return { provider: "kavenegar", messageId: str(item?.messageid || item?.messageId || "", 100), rawStatus: Number(item?.status) || null };
  }
  if (cfg.provider === "smsir") {
    const response = await fetch("https://api.sms.ir/v1/send/bulk", {
      method: "POST", headers: { "X-API-KEY": String(cfg.apiKey || ""), "Content-Type": "application/json" },
      body: JSON.stringify({ lineNumber: Number(cfg.line), messageText: message, mobiles: [to], sendDateTime: null }),
      signal: AbortSignal.timeout(15_000),
    }).catch(() => null);
    if (!response) throw new Error("sms_gateway_unreachable");
    const payload: any = await response.json().catch(() => null);
    if (!response.ok || ![1, 200].includes(Number(payload?.status))) throw new Error("sms_gateway_rejected");
    const messageId = payload?.data?.messageIds?.[0] ?? payload?.data?.messageId ?? "";
    const packId = payload?.data?.packId ?? "";
    return { provider: "smsir", messageId: str(messageId, 100), packId: str(packId, 100), rawStatus: null };
  }
  throw new Error("sms_provider_unsupported");
}
function makeSurveyUrl(token: string) {
  return PUBLIC_BASE_URL + "?t=" + encodeURIComponent(token);
}
async function insertToken(invitationId: string, expiryDays = 30) {
  const token = randomToken();
  const tokenHash = await sha256(token);
  const expires = new Date(Date.now() + Math.max(1, Math.min(90, expiryDays)) * 86400_000).toISOString();
  await rest("customer_feedback_invitation_tokens", "POST", { invitation_id: invitationId, token_hash: tokenHash, expires_at: expires }, "return=minimal");
  return { token, expiresAt: expires };
}
function fillTemplate(template: string, recipient: any, link: string, campaign: any) {
  return String(template || "")
    .replace(/\{نام\}/g, str(recipient.customer_name, 80))
    .replace(/\{لینک\}/g, link)
    .replace(/\{عنوان\}/g, str(campaign.survey_title, 100))
    .replace(/\{نام_برنامه\}/g, "بیمه‌بان");
}
async function sendBatch(ownerUid: string, body: any) {
  const provider = smsProvider();
  if (!provider.configured) return json({ ok: false, error: "sms_provider_not_configured", provider: provider.provider, requiredSecrets: provider.provider === "smsir" ? ["CUSTOMER_FEEDBACK_SMS_PROVIDER=smsir","SMSIR_API_KEY","SMSIR_LINE_NUMBER"] : provider.provider === "sim_gateway" ? ["CUSTOMER_FEEDBACK_SMS_PROVIDER=sim_gateway"] : ["CUSTOMER_FEEDBACK_SMS_PROVIDER=kavenegar","KAVENEGAR_API_KEY","KAVENEGAR_SENDER"] }, 409);
  if (provider.provider === "sim_gateway") {
    const gateway = await gatewayStatus(ownerUid);
    if (!gateway.paired) return json({ ok: false, error: "gateway_not_paired", gateway }, 409);
    if (!gateway.testConfirmed) return json({ ok: false, error: "gateway_test_confirmation_required", gateway }, 409);
  }
  const campaignId = str(body.campaignId, 64);
  const cq = new URLSearchParams({ select: "*", id: "eq." + campaignId, owner_uid: "eq." + ownerUid, limit: "1" });
  const campaigns = await select("customer_feedback_campaigns", cq);
  const campaign = Array.isArray(campaigns) ? campaigns[0] : null;
  if (!campaign) return json({ ok: false, error: "campaign_not_found" }, 404);
  if (campaign.status !== "active") return json({ ok: false, error: "campaign_not_sendable" }, 409);
  const batchSize = Math.max(1, Math.min(25, Number(body.limit) || 20));
  const iq = new URLSearchParams({
    select: "*", owner_uid: "eq." + ownerUid, campaign_id: "eq." + campaignId,
    send_status: "eq.queued", is_test: "eq.false", order: "created_at.asc", limit: String(batchSize),
  });
  if (body.retryOnly === true) iq.set("last_error", "eq.retry_ready");
  const invitations = await select("customer_feedback_invitations", iq);
  let sent = 0, queued = 0, failed = 0, skipped = 0;
  const preferenceRows = await select("customer_feedback_sms_preferences", new URLSearchParams({
    select: "customer_id,phone_e164,consent_status", owner_uid: "eq." + ownerUid, limit: "10000",
  }));
  const preferenceMap = new Map((Array.isArray(preferenceRows) ? preferenceRows : []).map((item: any) => [String(item.customer_id), item]));
  for (const invitation of Array.isArray(invitations) ? invitations : []) {
    const preference: any = preferenceMap.get(String(invitation.customer_id));
    const recipient = phone(invitation.phone_e164);
    if (!preference || preference.consent_status !== "opted_in" || phone(preference.phone_e164) !== recipient) {
      await rest("customer_feedback_invitations?id=eq." + invitation.id, "PATCH", { send_status: "skipped", last_error: "consent_missing_or_revoked", updated_at: now() }, "return=minimal");
      skipped++;
      continue;
    }
    if (!recipient) {
      await rest("customer_feedback_invitations?id=eq." + invitation.id, "PATCH", { send_status: "skipped", last_error: "invalid_mobile", updated_at: now() }, "return=minimal");
      skipped++;
      continue;
    }
    const token = await insertToken(invitation.id);
    const message = fillTemplate(campaign.message_template, invitation, makeSurveyUrl(token.token), campaign);
    try {
      if (provider.provider === "sim_gateway") {
        await queueSmsJob(ownerUid, invitation, message, "initial:" + invitation.id);
        await rest("customer_feedback_invitations?id=eq." + invitation.id, "PATCH", {
          provider: "sim_gateway", send_status: "queued", last_error: "awaiting_gateway", updated_at: now(),
        }, "return=minimal");
        await audit(ownerUid, "sms_queued_for_gateway", campaignId, invitation.id, { provider: "sim_gateway" });
        queued++;
        continue;
      }
      const sentResult = await sendSms(recipient, message);
      await rest("customer_feedback_invitations?id=eq." + invitation.id, "PATCH", {
        send_status: "sent", provider: sentResult.provider, provider_message_id: sentResult.messageId || null,
        provider_pack_id: sentResult.packId || null, attempt_count: Number(invitation.attempt_count || 0) + 1,
        last_error: "", sent_at: now(), updated_at: now(),
      }, "return=minimal");
      await audit(ownerUid, "sms_sent", campaignId, invitation.id, { provider: sentResult.provider });
      sent++;
    } catch (error) {
      const code = String(error instanceof Error ? error.message : "sms_send_failed").slice(0, 80);
      await rest("customer_feedback_invitations?id=eq." + invitation.id, "PATCH", {
        send_status: "failed", attempt_count: Number(invitation.attempt_count || 0) + 1,
        last_error: code, updated_at: now(),
      }, "return=minimal");
      await audit(ownerUid, "sms_failed", campaignId, invitation.id, { error: code });
      failed++;
    }
  }
  const remainingQuery = new URLSearchParams({
    select: "id", owner_uid: "eq." + ownerUid, campaign_id: "eq." + campaignId,
    send_status: "eq.queued", is_test: "eq.false", limit: "10000",
  });
  if (body.retryOnly === true) remainingQuery.set("last_error", "eq.retry_ready");
  const remaining = await select("customer_feedback_invitations", remainingQuery);
  return json({ ok: true, processed: sent + queued + failed + skipped, sent, queued, failed, skipped, remaining: Array.isArray(remaining) ? remaining.length : 0 });
}
async function sendTestSms(ownerUid: string, body: any) {
  const cfg = smsProvider();
  if (!cfg.configured) return json({ ok: false, error: "sms_provider_not_configured", provider: cfg.provider }, 409);
  const campaignId = str(body.campaignId, 64);
  const recipient = phone(body.phone);
  if (!recipient) return json({ ok: false, error: "invalid_test_phone" }, 400);
  const campaignRows = await select("customer_feedback_campaigns", new URLSearchParams({
    select: "*", id: "eq." + campaignId, owner_uid: "eq." + ownerUid, limit: "1",
  }));
  const campaign = Array.isArray(campaignRows) ? campaignRows[0] : null;
  if (!campaign) return json({ ok: false, error: "campaign_not_found" }, 404);
  const customerId = "__test_sms__" + crypto.randomUUID();
  const inviteRows = await rest("customer_feedback_invitations", "POST", {
    owner_uid: ownerUid, campaign_id: campaignId, customer_id: customerId,
    customer_name: "آزمایش مدیر", phone_e164: recipient, send_status: "queued",
    response_status: "pending", provider: cfg.provider, is_test: true,
  }, "return=representation");
  const invitation = Array.isArray(inviteRows) ? inviteRows[0] : null;
  if (!invitation) return json({ ok: false, error: "test_invitation_failed" }, 500);
  const token = await insertToken(invitation.id, 7);
  const link = makeSurveyUrl(token.token);
  const message = fillTemplate(campaign.message_template, invitation, link, campaign);
  try {
    if (cfg.provider === "sim_gateway") {
      await queueSmsJob(ownerUid, invitation, message, "test:" + invitation.id);
      await audit(ownerUid, "test_sms_queued_for_gateway", campaignId, invitation.id, { provider: "sim_gateway" });
      return json({ ok: true, queued: true, url: link, provider: "sim_gateway", message: "test_sms_queued" });
    }
    const sent = await sendSms(recipient, message);
    await rest("customer_feedback_invitations?id=eq." + invitation.id, "PATCH", {
      send_status: "sent", provider: sent.provider, provider_message_id: sent.messageId || null,
      provider_pack_id: sent.packId || null, attempt_count: 1, sent_at: now(), updated_at: now(), last_error: "",
    }, "return=minimal");
    await audit(ownerUid, "test_sms_sent", campaignId, invitation.id, { provider: sent.provider });
    return json({ ok: true, url: link, provider: sent.provider });
  } catch (error) {
    const code = String(error instanceof Error ? error.message : "sms_send_failed").slice(0, 80);
    await rest("customer_feedback_invitations?id=eq." + invitation.id, "PATCH", {
      send_status: "failed", attempt_count: 1, last_error: code, updated_at: now(),
    }, "return=minimal");
    await audit(ownerUid, "test_sms_failed", campaignId, invitation.id, { error: code });
    return json({ ok: false, error: code }, 502);
  }
}

async function sendReminderBatch(ownerUid: string, body: any) {
  const cfg = smsProvider();
  if (!cfg.configured) return json({ ok: false, error: "sms_provider_not_configured", provider: cfg.provider }, 409);
  if (cfg.provider === "sim_gateway") {
    const gateway = await gatewayStatus(ownerUid);
    if (!gateway.paired) return json({ ok: false, error: "gateway_not_paired", gateway }, 409);
    if (!gateway.testConfirmed) return json({ ok: false, error: "gateway_test_confirmation_required", gateway }, 409);
  }
  const campaignId = str(body.campaignId, 64);
  const campaigns = await select("customer_feedback_campaigns", new URLSearchParams({
    select: "*", id: "eq." + campaignId, owner_uid: "eq." + ownerUid, status: "eq.active", limit: "1",
  }));
  const campaign = Array.isArray(campaigns) ? campaigns[0] : null;
  if (!campaign) return json({ ok: false, error: "active_campaign_required" }, 409);
  const hours = Math.max(1, Math.min(8760, Number(campaign.reminder_after_hours) || 72));
  const threshold = new Date(Date.now() - hours * 3600_000).toISOString();
  const invitations = await select("customer_feedback_invitations", new URLSearchParams({
    select: "*", owner_uid: "eq." + ownerUid, campaign_id: "eq." + campaignId,
    send_status: "in.(sent,delivered)", response_status: "eq.pending", is_test: "eq.false",
    sent_at: "lte." + threshold, or: "(last_reminder_at.is.null,last_reminder_at.lte." + threshold + ")",
    order: "sent_at.asc", limit: String(Math.max(1, Math.min(20, Number(body.limit) || 20))),
  }));
  const prefs = await select("customer_feedback_sms_preferences", new URLSearchParams({
    select: "customer_id,phone_e164,consent_status", owner_uid: "eq." + ownerUid, limit: "10000",
  }));
  const prefMap = new Map((Array.isArray(prefs) ? prefs : []).map((p: any) => [String(p.customer_id), p]));
  let sent = 0, queued = 0, failed = 0, skipped = 0;
  for (const invitation of Array.isArray(invitations) ? invitations : []) {
    const pref: any = prefMap.get(String(invitation.customer_id));
    const recipient = phone(invitation.phone_e164);
    if (!pref || pref.consent_status !== "opted_in" || phone(pref.phone_e164) !== recipient) {
      await rest("customer_feedback_invitations?id=eq." + invitation.id, "PATCH", { last_reminder_at: now(), updated_at: now() }, "return=minimal");
      skipped++;
      continue;
    }
    const token = await insertToken(invitation.id, 30);
    const link = makeSurveyUrl(token.token);
    const message = fillTemplate(campaign.message_template, invitation, link, campaign);
    try {
      if (cfg.provider === "sim_gateway") {
        await queueSmsJob(ownerUid, invitation, message, "reminder:" + invitation.id + ":" + Math.floor(Date.now() / 3600_000));
        await rest("customer_feedback_invitations?id=eq." + invitation.id, "PATCH", {
          last_reminder_at: now(), provider: "sim_gateway", last_error: "awaiting_gateway", updated_at: now(),
        }, "return=minimal");
        await audit(ownerUid, "reminder_sms_queued_for_gateway", campaignId, invitation.id, { provider: "sim_gateway" });
        queued++;
        continue;
      }
      const result = await sendSms(recipient, message);
      await rest("customer_feedback_invitations?id=eq." + invitation.id, "PATCH", {
        last_reminder_at: now(), provider: result.provider, updated_at: now(),
      }, "return=minimal");
      await audit(ownerUid, "reminder_sms_sent", campaignId, invitation.id, { provider: result.provider, messageId: result.messageId || "", packId: result.packId || "" });
      sent++;
    } catch (error) {
      const code = String(error instanceof Error ? error.message : "sms_send_failed").slice(0, 80);
      await rest("customer_feedback_invitations?id=eq." + invitation.id, "PATCH", { last_reminder_at: now(), last_error: code, updated_at: now() }, "return=minimal");
      await audit(ownerUid, "reminder_sms_failed", campaignId, invitation.id, { error: code });
      failed++;
    }
  }
  return json({ ok: true, processed: sent + queued + failed + skipped, sent, queued, failed, skipped });
}

async function retryFailedBatch(ownerUid: string, body: any) {
  const retryProvider = smsProvider();
  if (!retryProvider.configured) return json({ ok: false, error: "sms_provider_not_configured" }, 409);
  if (retryProvider.provider === "sim_gateway") {
    const gateway = await gatewayStatus(ownerUid);
    if (!gateway.paired) return json({ ok: false, error: "gateway_not_paired", gateway }, 409);
    if (!gateway.testConfirmed) return json({ ok: false, error: "gateway_test_confirmation_required", gateway }, 409);
  }
  const campaignId = str(body.campaignId, 64);
  const limit = Math.max(1, Math.min(20, Number(body.limit) || 20));
  const campaigns = await select("customer_feedback_campaigns", new URLSearchParams({
    select: "id,status", id: "eq." + campaignId, owner_uid: "eq." + ownerUid, status: "eq.active", limit: "1",
  }));
  if (!Array.isArray(campaigns) || !campaigns.length) return json({ ok: false, error: "active_campaign_required" }, 409);
  const [failedRows, preferences] = await Promise.all([
    select("customer_feedback_invitations", new URLSearchParams({
      select: "*", owner_uid: "eq." + ownerUid, campaign_id: "eq." + campaignId,
      send_status: "eq.failed", is_test: "eq.false", attempt_count: "lt.3",
      order: "updated_at.asc", limit: String(limit),
    })),
    select("customer_feedback_sms_preferences", new URLSearchParams({
      select: "customer_id,phone_e164,consent_status", owner_uid: "eq." + ownerUid, limit: "10000",
    })),
  ]);
  const prefMap = new Map((Array.isArray(preferences) ? preferences : []).map((p: any) => [String(p.customer_id), p]));
  let queued = 0, skipped = 0;
  for (const invitation of Array.isArray(failedRows) ? failedRows : []) {
    const pref: any = prefMap.get(String(invitation.customer_id));
    const recipient = phone(invitation.phone_e164);
    if (!pref || pref.consent_status !== "opted_in" || phone(pref.phone_e164) !== recipient || !recipient) {
      await rest("customer_feedback_invitations?id=eq." + invitation.id, "PATCH", {
        send_status: "skipped", last_error: "consent_missing_or_revoked", updated_at: now(),
      }, "return=minimal");
      skipped++;
      continue;
    }
    await rest("customer_feedback_invitations?id=eq." + invitation.id, "PATCH", {
      send_status: "queued", last_error: "retry_ready", updated_at: now(),
    }, "return=minimal");
    queued++;
  }
  const exhaustedRows = await select("customer_feedback_invitations", new URLSearchParams({
    select: "id", owner_uid: "eq." + ownerUid, campaign_id: "eq." + campaignId,
    send_status: "eq.failed", is_test: "eq.false", attempt_count: "gte.3", limit: "10000",
  }));
  const exhausted = Array.isArray(exhaustedRows) ? exhaustedRows.length : 0;
  if (!queued) return json({ ok: true, sent: 0, failed: 0, skipped, exhausted, remaining: 0 });
  const result = await sendBatch(ownerUid, { campaignId, limit: queued, retryOnly: true });
  const payload = await result.json();
  return json({ ...payload, skipped: skipped + Number(payload.skipped || 0), exhausted });
}

async function syncDelivery(ownerUid: string, body: any) {
  const cfg = smsProvider();
  if (!cfg.configured) return json({ ok: false, error: "sms_provider_not_configured" }, 409);
  if (cfg.provider === "sim_gateway") {
    const gateway = await gatewayStatus(ownerUid);
    return json({ ok: true, delivered: 0, failed: gateway.queue.failed, pending: gateway.queue.queued + gateway.queue.claimed,
      deliveryReportsAvailable: false, message: "sim_gateway_reports_send_submission_not_carrier_delivery" });
  }
  const campaignId = str(body.campaignId, 64);
  const q = new URLSearchParams({
    select: "id,provider,provider_message_id,provider_pack_id,phone_e164,send_status", owner_uid: "eq." + ownerUid,
    campaign_id: "eq." + campaignId, send_status: "eq.sent", is_test: "eq.false", limit: "100",
  });
  const rows = await select("customer_feedback_invitations", q);
  let delivered = 0, failed = 0, checked = 0, pending = 0;
  const smsIrPackCache = new Map<string, any[]>();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row.provider_message_id && !(row.provider === "smsir" && row.provider_pack_id)) { pending++; continue; }
    let deliveryState: number | null = null;
    try {
      if (row.provider === "kavenegar" && cfg.provider === "kavenegar") {
        const url = "https://api.kavenegar.com/v1/" + encodeURIComponent(String(cfg.apiKey || "")) + "/sms/status.json?messageid=" + encodeURIComponent(row.provider_message_id);
        const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
        const payload: any = await response.json().catch(() => null);
        if (response.ok && Number(payload?.return?.status) === 200) {
          const item = Array.isArray(payload?.entries) ? payload.entries[0] : Array.isArray(payload?.data) ? payload.data[0] : null;
          deliveryState = Number(item?.status) || null;
        }
      } else if (row.provider === "smsir" && cfg.provider === "smsir") {
        if (row.provider_message_id) {
          const response = await fetch("https://api.sms.ir/v1/send/" + encodeURIComponent(row.provider_message_id), {
            headers: { "X-API-KEY": String(cfg.apiKey || "") }, signal: AbortSignal.timeout(10_000),
          });
          const payload: any = await response.json().catch(() => null);
          if (response.ok && [1, 200].includes(Number(payload?.status))) {
            const item = Array.isArray(payload?.data) ? payload.data[0] : payload?.data;
            deliveryState = Number(item?.deliveryState ?? item?.DeliveryState) || null;
          }
        } else if (row.provider_pack_id) {
          const packId = String(row.provider_pack_id);
          let packRows: any[] = smsIrPackCache.get(packId) || [];
          if (!smsIrPackCache.has(packId)) {
            const response = await fetch("https://api.sms.ir/v1/send/pack/" + encodeURIComponent(packId), {
              headers: { "X-API-KEY": String(cfg.apiKey || "") }, signal: AbortSignal.timeout(10_000),
            });
            const payload: any = await response.json().catch(() => null);
            const dataRows = Array.isArray(payload?.data) ? payload.data : Array.isArray(payload?.data?.messages) ? payload.data.messages : [];
            packRows = response.ok && [1, 200].includes(Number(payload?.status)) ? dataRows : [];
            smsIrPackCache.set(packId, packRows);
          }
          const normalized = phone(row.phone_e164);
          const item = packRows.find((entry: any) => phone(entry?.mobile ?? entry?.Mobile) === normalized);
          if (item) {
            row.provider_message_id = String(item.messageId ?? item.MessageId ?? "");
            deliveryState = Number(item.deliveryState ?? item.DeliveryState) || null;
          }
        }
      }
    } catch (_) { /* Leave the recorded send status unchanged when provider lookup is temporarily unavailable. */ }
    if (deliveryState == null) { pending++; continue; }
    checked++;
    let sendStatus = "sent";
    if ((row.provider === "kavenegar" && deliveryState === 10) || (row.provider === "smsir" && deliveryState === 1)) {
      sendStatus = "delivered"; delivered++;
    } else if ((row.provider === "kavenegar" && [6,11,13,14].includes(deliveryState)) || (row.provider === "smsir" && [2,4,6,7].includes(deliveryState))) {
      sendStatus = "failed"; failed++;
    } else pending++;
    if (sendStatus !== "sent") await rest("customer_feedback_invitations?id=eq." + row.id, "PATCH", {
      send_status: sendStatus, provider_delivery_state: deliveryState,
      provider_message_id: row.provider_message_id || null,
      delivered_at: sendStatus === "delivered" ? now() : null, updated_at: now(),
    }, "return=minimal");
  }
  return json({ ok: true, checked, delivered, failed, pending });
}
async function adminHandler(ownerUid: string, body: any) {
  const action = str(body.action, 60);
  if (action === "settings") {
    const cfg = smsProvider();
    const gateway = await gatewayStatus(ownerUid);
    return json({ ok: true, provider: cfg.provider, configured: cfg.configured, senderConfigured: cfg.senderConfigured, publicBaseUrl: PUBLIC_BASE_URL, gateway });
  }
  if (action === "send_gateway_test_sms") return await sendGatewayTestSms(ownerUid, body);
  if (action === "gateway_pair_code") return await createGatewayPairCode(ownerUid);
  if (action === "gateway_pair") return await pairSmsGateway(ownerUid, body);
  if (action === "gateway_status") return json({ ok: true, gateway: await gatewayStatus(ownerUid) });
  if (action === "gateway_confirm_test") {
    const gateway = await gatewayStatus(ownerUid);
    const sentAt = gateway.lastTestSentAt ? new Date(gateway.lastTestSentAt).getTime() : 0;
    if (!gateway.online || !sentAt || Date.now() - sentAt > 10 * 60_000 || gateway.testConfirmed) {
      return json({ ok: false, error: "gateway_test_confirmation_unavailable" }, 409);
    }
    await rest("customer_feedback_sms_gateways?owner_uid=eq." + encodeURIComponent(ownerUid), "PATCH", {
      test_confirmed_at: now(), updated_at: now(),
    }, "return=minimal");
    await audit(ownerUid, "sms_gateway_test_confirmed");
    return json({ ok: true, confirmed: true, gateway: await gatewayStatus(ownerUid) });
  }
  if (action === "gateway_unpair") {
    await rest("customer_feedback_sms_gateways?owner_uid=eq." + encodeURIComponent(ownerUid), "PATCH", {
      active: false, token_hash: "revoked-" + crypto.randomUUID().toString(),
      last_test_sent_at: null, test_confirmed_at: null, updated_at: now(),
    }, "return=minimal");
    await audit(ownerUid, "sms_gateway_unpaired");
    return json({ ok: true });
  }
  if (action === "dashboard") {
    const [campaigns, invitations, responses, cases, preferences] = await Promise.all([
      select("customer_feedback_campaigns", new URLSearchParams({ select: "*", owner_uid: "eq." + ownerUid, order: "created_at.desc", limit: "100" })),
      select("customer_feedback_invitations", new URLSearchParams({ select: "id,campaign_id,customer_id,customer_name,phone_e164,policy_number,policy_type_name,insurer,send_status,response_status,provider_message_id,attempt_count,last_error,sent_at,delivered_at,responded_at,is_test,created_at", owner_uid: "eq." + ownerUid, order: "created_at.desc", limit: "10000" })),
      select("customer_feedback_responses", new URLSearchParams({ select: "*", owner_uid: "eq." + ownerUid, order: "created_at.desc", limit: "5000" })),
      select("customer_feedback_cases", new URLSearchParams({ select: "*", owner_uid: "eq." + ownerUid, order: "created_at.desc", limit: "1000" })),
      select("customer_feedback_sms_preferences", new URLSearchParams({ select: "customer_id,customer_name,phone_e164,consent_status,consent_source,consent_note,consent_at,updated_at", owner_uid: "eq." + ownerUid, limit: "10000" })),
    ]);
    return json({ ok: true, campaigns: campaigns || [], invitations: invitations || [], responses: responses || [], cases: cases || [], preferences: preferences || [] });
  }
  if (action === "save_preferences") {
    const source = str(body.source, 100), note = str(body.note, 300);
    const rows = Array.isArray(body.rows) ? body.rows.slice(0, 1000) : [];
    if (!rows.length) return json({ ok: false, error: "no_preferences" }, 400);
    const payload: any[] = [];
    for (const item of rows) {
      const customerId = str(item.customerId, 128), customerName = str(item.customerName, 120), mobile = phone(item.phone);
      const status = str(item.status, 20);
      if (!customerId || !["unknown","opted_in","opted_out"].includes(status)) continue;
      if (status === "opted_in" && (!mobile || !source)) continue;
      payload.push({
        owner_uid: ownerUid, customer_id: customerId, customer_name: customerName,
        phone_e164: mobile, consent_status: status, consent_source: status === "opted_in" ? source : "",
        consent_note: note, consent_at: status === "unknown" ? null : now(), updated_at: now(),
      });
    }
    if (!payload.length) return json({ ok: false, error: "no_valid_preferences" }, 400);
    const result = await rest("customer_feedback_sms_preferences?on_conflict=owner_uid,customer_id", "POST", payload, "resolution=merge-duplicates,return=representation");
    await audit(ownerUid, "contact_preferences_updated", undefined, undefined, { count: payload.length });
    return json({ ok: true, updated: Array.isArray(result) ? result.length : payload.length });
  }
  if (action === "create_campaign") {
    const name = str(body.name, 100), surveyTitle = str(body.surveyTitle || "صدای مشتری", 120);
    const surveyIntro = str(body.surveyIntro || "نظر شما به بهتر شدن خدمات بیمه‌بان کمک می‌کند.", 300);
    const messageTemplate = str(body.messageTemplate, 800);
    const questions = Array.isArray(body.questions) ? body.questions.slice(0, 12) : [];
    const recipients = Array.isArray(body.recipients) ? body.recipients.slice(0, 3000) : [];
    if (name.length < 2 || !messageTemplate.includes("{لینک}") || !questions.length || !recipients.length) return json({ ok: false, error: "invalid_campaign" }, 400);
    const seen = new Set(), candidates: any[] = [];
    for (const row of recipients) {
      const id = str(row.customerId, 128);
      if (!id || seen.has(id) || !str(row.policyNumber, 80)) continue;
      seen.add(id);
      candidates.push({ ...row, customerId: id });
    }
    const preferenceRows = await select("customer_feedback_sms_preferences", new URLSearchParams({
      select: "customer_id,phone_e164,consent_status", owner_uid: "eq." + ownerUid, limit: "10000",
    }));
    const prefMap = new Map((Array.isArray(preferenceRows) ? preferenceRows : []).map((p: any) => [String(p.customer_id), p]));
    const invitations: any[] = [];
    let noConsent = 0, noMobile = 0;
    for (const row of candidates) {
      const mobile = phone(row.phone);
      if (!mobile) { noMobile++; continue; }
      const pref: any = prefMap.get(row.customerId);
      if (!pref || pref.consent_status !== "opted_in" || phone(pref.phone_e164) !== mobile) { noConsent++; continue; }
      invitations.push({
        owner_uid: ownerUid, campaign_id: "", customer_id: row.customerId,
        customer_name: str(row.customerName, 120), phone_e164: mobile,
        policy_id: str(row.policyId, 128) || null, policy_number: str(row.policyNumber, 80),
        policy_type_id: str(row.policyTypeId, 80) || null,
        policy_type_name: str(row.policyTypeName, 120), insurer: str(row.insurer, 120),
        send_status: "queued", response_status: "pending", provider: smsProvider().provider, is_test: false,
      });
    }
    const campaignRows = await rest("customer_feedback_campaigns", "POST", {
      owner_uid: ownerUid, name, survey_title: surveyTitle, survey_intro: surveyIntro,
      message_template: messageTemplate, questions,
      target_filters: body.targetFilters && typeof body.targetFilters === "object" ? body.targetFilters : {},
      provider_snapshot: smsProvider().provider, total_target: candidates.length,
      eligible_target: invitations.length, excluded_no_consent: noConsent, excluded_no_mobile: noMobile,
      reminder_after_hours: Math.max(0, Math.min(8760, Number(body.reminderAfterHours) || 72)), status: "draft",
    }, "return=representation");
    const campaign = Array.isArray(campaignRows) ? campaignRows[0] : null;
    if (!campaign) return json({ ok: false, error: "campaign_create_failed" }, 500);
    let created = 0;
    for (let i = 0; i < invitations.length; i += 100) {
      const chunk = invitations.slice(i, i + 100).map(x => ({ ...x, campaign_id: campaign.id }));
      await rest("customer_feedback_invitations", "POST", chunk, "return=minimal");
      created += chunk.length;
    }
    await audit(ownerUid, "campaign_created", campaign.id, undefined, { total: candidates.length, queued: created, noConsent, noMobile });
    return json({ ok: true, campaign, total: candidates.length, queued: created, excludedNoConsent: noConsent, excludedNoMobile: noMobile });
  }
  if (action === "create_test_link") {
    const campaignId = str(body.campaignId, 64);
    const campaigns = await select("customer_feedback_campaigns", new URLSearchParams({ select: "id", id: "eq." + campaignId, owner_uid: "eq." + ownerUid, limit: "1" }));
    if (!Array.isArray(campaigns) || !campaigns.length) return json({ ok: false, error: "campaign_not_found" }, 404);
    const customerId = "__test__" + crypto.randomUUID();
    const invitationRows = await rest("customer_feedback_invitations", "POST", {
      owner_uid: ownerUid, campaign_id: campaignId, customer_id: customerId, customer_name: "پیش‌نمایش آزمایشی",
      phone_e164: "", send_status: "skipped", response_status: "pending", is_test: true, provider: "preview",
    }, "return=representation");
    const invitation = Array.isArray(invitationRows) ? invitationRows[0] : null;
    if (!invitation) return json({ ok: false, error: "test_invitation_failed" }, 500);
    const token = await insertToken(invitation.id, 7);
    await audit(ownerUid, "survey_preview_created", campaignId, invitation.id);
    return json({ ok: true, url: makeSurveyUrl(token.token), expiresAt: token.expiresAt });
  }
  if (action === "activate_campaign" || action === "pause_campaign" || action === "archive_campaign") {
    const campaignId = str(body.campaignId, 64);
    const status = action === "activate_campaign" ? "active" : action === "pause_campaign" ? "paused" : "archived";
    const rows = await rest("customer_feedback_campaigns?id=eq." + encodeURIComponent(campaignId) + "&owner_uid=eq." + encodeURIComponent(ownerUid), "PATCH", { status, updated_at: now() }, "return=representation");
    if (!Array.isArray(rows) || !rows.length) return json({ ok: false, error: "campaign_not_found" }, 404);
    await audit(ownerUid, "campaign_" + status, campaignId);
    return json({ ok: true, campaign: rows[0] });
  }
  if (action === "retry_failed") return await retryFailedBatch(ownerUid, body);
  if (action === "send_test_sms") return await sendTestSms(ownerUid, body);
  if (action === "send_reminder_batch") return await sendReminderBatch(ownerUid, body);
  if (action === "send_batch") return await sendBatch(ownerUid, body);
  if (action === "sync_delivery") return await syncDelivery(ownerUid, body);
  if (action === "update_case") {
    const caseId = str(body.caseId, 64), status = str(body.status, 20);
    if (!caseId || !["open","in_progress","resolved","closed"].includes(status)) return json({ ok: false, error: "invalid_case" }, 400);
    const rows = await rest("customer_feedback_cases?id=eq." + encodeURIComponent(caseId) + "&owner_uid=eq." + encodeURIComponent(ownerUid), "PATCH", {
      status, category: str(body.category || "general", 60), priority: ["low","normal","high","urgent"].includes(body.priority) ? body.priority : "normal",
      assigned_to: str(body.assignedTo, 120), internal_notes: str(body.internalNotes, 5000),
      resolved_at: ["resolved","closed"].includes(status) ? now() : null, updated_at: now(),
    }, "return=representation");
    if (!Array.isArray(rows) || !rows.length) return json({ ok: false, error: "case_not_found" }, 404);
    await audit(ownerUid, "case_updated", rows[0].campaign_id, rows[0].invitation_id, { status });
    return json({ ok: true, case: rows[0] });
  }
  return json({ ok: false, error: "unknown_action" }, 400);
}
async function publicHandler(body: any) {
  const action = str(body.action, 40);
  const token = str(body.token, 100);
  if (!/^[a-f0-9]{64}$/i.test(token)) return json({ ok: false, error: "invalid_link" }, 404);
  const hash = await sha256(token);
  const q = new URLSearchParams({ select: "id,invitation_id,expires_at,used_at", token_hash: "eq." + hash, expires_at: "gt." + now(), limit: "1" });
  const tokens = await select("customer_feedback_invitation_tokens", q);
  const tokenRow = Array.isArray(tokens) ? tokens[0] : null;
  if (!tokenRow) return json({ ok: false, error: "link_expired_or_invalid" }, 404);
  const invites = await select("customer_feedback_invitations", new URLSearchParams({
    select: "id,owner_uid,campaign_id,response_status,is_test", id: "eq." + tokenRow.invitation_id, limit: "1",
  }));
  const invitation = Array.isArray(invites) ? invites[0] : null;
  if (!invitation) return json({ ok: false, error: "invitation_not_found" }, 404);
  const campaigns = await select("customer_feedback_campaigns", new URLSearchParams({
    select: "survey_title,survey_intro,questions,status", id: "eq." + invitation.campaign_id, limit: "1",
  }));
  const campaign = Array.isArray(campaigns) ? campaigns[0] : null;
  if (!campaign) return json({ ok: false, error: "survey_not_found" }, 404);
  const existing = await select("customer_feedback_responses", new URLSearchParams({
    select: "id,created_at", invitation_id: "eq." + invitation.id, limit: "1",
  }));
  const alreadyAnswered = Array.isArray(existing) && existing.length > 0;
  if (action === "public_view") {
    if (!["active","paused","draft"].includes(campaign.status) && !invitation.is_test) return json({ ok: false, error: "survey_closed" }, 410);
    if (tokenRow.used_at || alreadyAnswered) return json({ ok: true, alreadyAnswered: true, title: campaign.survey_title });
    return json({
      ok: true, alreadyAnswered: false, title: campaign.survey_title, intro: campaign.survey_intro,
      questions: Array.isArray(campaign.questions) ? campaign.questions : [],
    });
  }
  if (action === "public_optout") {
    if (invitation.is_test) return json({ ok: true, testOnly: true });
    const ownerUid = String(invitation.owner_uid || "");
    const preferenceRows = await rest("customer_feedback_sms_preferences?on_conflict=owner_uid,customer_id", "POST", {
      owner_uid: ownerUid, customer_id: String(invitation.customer_id),
      customer_name: str(invitation.customer_name, 120), phone_e164: phone(invitation.phone_e164),
      consent_status: "opted_out", consent_source: "customer_public_optout",
      consent_note: "لغو دریافت پیامک از طریق لینک عمومی نظرسنجی",
      consent_at: now(), updated_at: now(),
    }, "resolution=merge-duplicates,return=minimal");
    await rest("customer_feedback_invitations?owner_uid=eq." + encodeURIComponent(ownerUid) + "&customer_id=eq." + encodeURIComponent(String(invitation.customer_id)) + "&send_status=eq.queued", "PATCH", {
      send_status: "skipped", last_error: "customer_opted_out", updated_at: now(),
    }, "return=minimal");
    await audit(ownerUid, "customer_opted_out", invitation.campaign_id, invitation.id);
    return json({ ok: true, message: "درخواست عدم دریافت پیامک ثبت شد." });
  }
  if (action === "public_submit") {
    if (tokenRow.used_at || alreadyAnswered || invitation.response_status === "completed") return json({ ok: false, error: "already_answered" }, 409);
    const overall = Number(body.overallRating), consultation = body.consultationRating == null ? null : Number(body.consultationRating);
    const followup = body.followupRating == null ? null : Number(body.followupRating);
    const nps = body.npsScore == null ? null : Number(body.npsScore);
    const comment = str(body.comment, 2000);
    if (!Number.isInteger(overall) || overall < 1 || overall > 5 ||
        (consultation !== null && (!Number.isInteger(consultation) || consultation < 1 || consultation > 5)) ||
        (followup !== null && (!Number.isInteger(followup) || followup < 1 || followup > 5)) ||
        (nps !== null && (!Number.isInteger(nps) || nps < 0 || nps > 10))) return json({ ok: false, error: "invalid_answers" }, 400);
    const responseRows = await rest("customer_feedback_responses", "POST", {
      owner_uid: invitation.owner_uid, campaign_id: invitation.campaign_id, invitation_id: invitation.id,
      overall_rating: overall, consultation_rating: consultation, followup_rating: followup,
      nps_score: nps, comment, answers: body.answers && typeof body.answers === "object" ? body.answers : {},
      is_test: invitation.is_test === true,
    }, "return=representation");
    const responseRow = Array.isArray(responseRows) ? responseRows[0] : null;
    if (!responseRow) return json({ ok: false, error: "response_save_failed" }, 409);
    await rest("customer_feedback_invitations?id=eq." + invitation.id, "PATCH", {
      response_status: "completed", responded_at: now(), updated_at: now(),
    }, "return=minimal");
    await rest("customer_feedback_invitation_tokens?invitation_id=eq." + invitation.id, "PATCH", { used_at: now() }, "return=minimal");
    if (!invitation.is_test && (overall <= 2 || (nps !== null && nps <= 6))) {
      await rest("customer_feedback_cases", "POST", {
        owner_uid: invitation.owner_uid, campaign_id: invitation.campaign_id, invitation_id: invitation.id,
        response_id: responseRow.id, priority: overall === 1 ? "urgent" : "high",
        category: overall <= 2 ? "low_satisfaction" : "nps_detractor", status: "open",
      }, "return=minimal");
    }
    await audit(invitation.owner_uid, invitation.is_test ? "test_response_submitted" : "response_submitted", invitation.campaign_id, invitation.id, { overallRating: overall, npsScore: nps });
    return json({ ok: true, message: "پاسخ شما با موفقیت ثبت شد. از وقتی که گذاشتید سپاسگزاریم." });
  }
  return json({ ok: false, error: "unknown_public_action" }, 400);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  const origin = req.headers.get("origin");
  if (origin && origin !== ALLOWED_ORIGIN) return json({ ok: false, error: "origin_not_allowed" }, 403);
  if (!PROJECT_URL || !SERVICE_KEY) return json({ ok: false, error: "server_not_configured" }, 503);
  let body: any = {};
  try {
    const raw = await req.text();
    if (new TextEncoder().encode(raw).length > 24_000) return json({ ok: false, error: "payload_too_large" }, 413);
    body = raw ? JSON.parse(raw) : {};
  } catch { return json({ ok: false, error: "invalid_json" }, 400); }
  const action = str(body.action, 60);
  if (["public_view","public_submit","public_optout"].includes(action)) {
    try { return await publicHandler(body); }
    catch (error) {
      console.error("customer_feedback_public_error", error instanceof Error ? error.message : "unknown");
      return json({ ok: false, error: "survey_temporarily_unavailable" }, 503);
    }
  }
  if (["gateway_heartbeat","gateway_claim","gateway_ack"].includes(action)) {
    const gatewayOwner = await verifyGateway(req).catch(() => null);
    if (!gatewayOwner) return json({ ok: false, error: "sms_gateway_auth_required" }, 401);
    try { return await gatewayHandler(gatewayOwner, body); }
    catch (error) {
      console.error("customer_feedback_gateway_error", action, error instanceof Error ? error.message : "unknown");
      return json({ ok: false, error: "gateway_request_failed" }, 503);
    }
  }
  const ownerUid = await verifyOwner(req).catch(() => null);
  if (!ownerUid) return json({ ok: false, error: "firebase_auth_required" }, 401);
  try { return await adminHandler(ownerUid, body); }
  catch (error) {
    console.error("customer_feedback_admin_error", action, error instanceof Error ? error.message : "unknown");
    return json({ ok: false, error: "request_failed" }, 503);
  }
});
