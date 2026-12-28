import "jsr:@supabase/functions-js/edge-runtime.d.ts";

declare const EdgeRuntime: {
  waitUntil(promise: Promise<unknown>): void;
};

const PROJECT_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SECRET_KEYS = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
const PUBLISHABLE_KEYS = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") ?? "{}");
const SERVICE_KEY = SECRET_KEYS.default ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const PUBLISHABLE_KEY = PUBLISHABLE_KEYS.default ?? Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const ALLOWED_ORIGIN = "https://striran.github.io";
const EXPECTED_FIREBASE_UID = "zmQxrCA4zYRpo70HfcmSrH9Gtpk2";
const MAX_BODY_BYTES = 16_000;
const MAX_MESSAGE_CHARS = 1_800;
const SYSTEM_FOLDERS = [
  { name: "صندوق ورودی", color: "teal", sort_order: 10 },
  { name: "گزارش‌ها", color: "blue", sort_order: 20 },
  { name: "اصلاحات", color: "violet", sort_order: 30 },
  { name: "به‌روزرسانی‌ها", color: "amber", sort_order: 40 },
];
const ALLOWED_REPAIR_PATHS = new Set([
  "docs/index.html",
  "docs/ai-health-center.js",
  "docs/ai-center-settings.js",
  "docs/performance-diagnostics.js",
]);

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
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Pragma": "no-cache",
    },
  });
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function cleanMessage(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[ایمیل حذف شد]")
    .replace(/(?:\+?98|0098|0)?9[0-9]{9}/g, "[شماره تماس حذف شد]")
    .trim()
    .slice(0, MAX_MESSAGE_CHARS);
}
function makeTitle(value: string): string {
  const firstLine = value.split(/\r?\n/)[0].trim();
  return (firstLine || "درخواست جدید").slice(0, 100);
}

function cleanTitle(value: unknown, fallback: string): string {
  if (typeof value !== "string" || !value.trim()) return makeTitle(fallback).slice(0, 120);
  return value
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[ایمیل حذف شد]")
    .replace(/(?:\+?98|0098|0)?9[0-9]{9}/g, "[شماره تماس حذف شد]")
    .trim().slice(0, 120) || makeTitle(fallback);
}

function normalizeFolderName(value: unknown): string {
  return typeof value === "string"
    ? value.replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim().slice(0, 80)
    : "";
}

async function ensureSystemFolders(ownerUid: string): Promise<any[]> {
  const params = new URLSearchParams({
    select: "id,owner_uid,name,kind,color,sort_order",
    owner_uid: "eq." + ownerUid,
    order: "sort_order.asc",
    limit: "80",
  });
  let rows = await rest("ai_center_folders?" + params.toString());
  rows = Array.isArray(rows) ? rows : [];
  for (const spec of SYSTEM_FOLDERS) {
    if (rows.some((item: any) => item.name === spec.name && item.kind === "system")) continue;
    try {
      const created = await rest("ai_center_folders", "POST", {
        owner_uid: ownerUid,
        name: spec.name,
        kind: "system",
        color: spec.color,
        sort_order: spec.sort_order,
      }, "return=representation");
      if (Array.isArray(created)) rows.push(...created);
    } catch {
      const refreshed = await rest("ai_center_folders?" + params.toString());
      rows = Array.isArray(refreshed) ? refreshed : rows;
      if (!rows.some((item: any) => item.name === spec.name && item.kind === "system")) throw new Error("system_folder_setup_failed");
    }
  }
  const inbox = rows.find((item: any) => item.name === "صندوق ورودی" && item.kind === "system");
  if (inbox?.id) {
    await rest("ai_center_requests?" + new URLSearchParams({
      owner_uid: "eq." + ownerUid,
      folder_id: "is.null",
    }).toString(), "PATCH", { folder_id: inbox.id }, "return=minimal");
  }
  return rows.sort((a: any, b: any) => Number(a.sort_order || 0) - Number(b.sort_order || 0));
}

async function getOwnedFolder(ownerUid: string, folderId: string) {
  const rows = await rest("ai_center_folders?" + new URLSearchParams({
    select: "id,owner_uid,name,kind,color,sort_order",
    id: "eq." + folderId,
    owner_uid: "eq." + ownerUid,
    limit: "1",
  }).toString());
  return Array.isArray(rows) ? rows[0] ?? null : null;
}

async function createRequestV2(
  ownerUid: string,
  content: string,
  title: string,
  folderId: string | null,
  requestType: string,
  sourceDevice: string | null,
  appVersion: string | null,
) {
  return await rest("rpc/create_ai_center_request_v2", "POST", {
    p_owner_uid: ownerUid,
    p_title: title,
    p_content: content,
    p_source_device: sourceDevice,
    p_app_version: appVersion,
    p_folder_id: folderId,
    p_request_type: requestType,
  });
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function serviceHeaders(extra: Record<string, string> = {}) {
  return {
    "apikey": SERVICE_KEY,
    "Authorization": "Bearer " + SERVICE_KEY,
    "Content-Type": "application/json",
    ...extra,
  };
}

async function rest(path: string, method = "GET", body?: unknown, prefer?: string): Promise<any> {
  const headers: Record<string, string> = serviceHeaders();
  if (prefer) headers["Prefer"] = prefer;
  const response = await fetch(PROJECT_URL + "/rest/v1/" + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  const raw = await response.text();
  let parsed: any = null;
  try { parsed = raw ? JSON.parse(raw) : null; } catch { parsed = null; }
  if (!response.ok) {
    console.error("ai_center_database_error", method, path.split("?")[0], response.status);
    throw new Error("database_operation_failed");
  }
  return parsed;
}

async function preAuthRateLimit(req: Request): Promise<boolean> {
  const ip = req.headers.get("cf-connecting-ip")?.trim() || "unknown";
  const sourceHash = await sha256(ip + "|bimehban-ai-center-preauth-v1");
  const result = await rest("rpc/allow_ai_center_pre_auth", "POST", {
    p_source_hash: sourceHash,
  });
  return result === true;
}

async function verifyFirebaseUser(req: Request): Promise<string | null> {
  const authorization = req.headers.get("authorization") ?? "";
  const tokenMatch = authorization.match(/^Bearer\s+([^\s]+)$/i);
  const firebaseApiKey = req.headers.get("x-firebase-api-key") ?? "";
  if (!tokenMatch || tokenMatch[1].length > 5_000) return null;
  if (firebaseApiKey.length < 20 || firebaseApiKey.length > 100) return null;

  // Firebase API keys are public identifiers, not credentials. The ID token is
  // validated by Google's Identity Toolkit, then bound to this app's fixed UID.
  const response = await fetch(
    "https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" + encodeURIComponent(firebaseApiKey),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken: tokenMatch[1] }),
      signal: AbortSignal.timeout(8_000),
    },
  ).catch(() => null);
  if (!response || !response.ok) return null;
  const data = await response.json().catch(() => null);
  const users = data && Array.isArray(data.users) ? data.users : [];
  const user = users[0];
  return user && user.localId === EXPECTED_FIREBASE_UID ? EXPECTED_FIREBASE_UID : null;
}

async function allowRequest(ownerUid: string, req: Request): Promise<boolean> {
  const ip = req.headers.get("cf-connecting-ip")?.trim() || "unknown";
  const sourceHash = await sha256(ip + "|bimehban-ai-center-v1");
  const result = await rest("rpc/allow_ai_center_request", "POST", {
    p_owner_uid: ownerUid,
    p_source_hash: sourceHash,
  });
  return result === true;
}

function hasConfiguredAiProvider(): boolean {
  const cloudflareConfigured = Boolean(Deno.env.get("CLOUDFLARE_ACCOUNT_ID")) &&
    Boolean(Deno.env.get("CLOUDFLARE_API_TOKEN"));
  return cloudflareConfigured ||
    Boolean(Deno.env.get("GROQ_API_KEY")) ||
    Boolean(Deno.env.get("OPENAI_API_KEY"));
}

function scheduleAiProcessor(requestId?: string) {
  if (!hasConfiguredAiProvider() || !PROJECT_URL || !SERVICE_KEY) return;
  const payload = requestId ? { requestId } : {};
  const task = fetch(PROJECT_URL + "/functions/v1/ai-center-processor", {
    method: "POST",
    headers: {
      "apikey": SERVICE_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
    cache: "no-store",
    signal: AbortSignal.timeout(6_000),
  }).then((response) => {
    if (!response.ok) console.error("ai_center_processor_trigger_failed", response.status);
  }).catch((error) => {
    console.error("ai_center_processor_trigger_failed", error instanceof Error ? error.name : "unknown");
  });
  EdgeRuntime.waitUntil(task);
}

async function listRequests(ownerUid: string) {
  const params = new URLSearchParams({
    select: "id,title,status,created_at,updated_at,latest_message_at,folder_id,request_type",
    owner_uid: "eq." + ownerUid,
    order: "updated_at.desc",
    limit: "50",
  });
  return await rest("ai_center_requests?" + params.toString());
}

async function getRequest(ownerUid: string, id: string) {
  const params = new URLSearchParams({
    select: "id,title,status,created_at,updated_at,latest_message_at,source_device,app_version,folder_id,request_type",
    id: "eq." + id,
    owner_uid: "eq." + ownerUid,
    limit: "1",
  });
  const rows = await rest("ai_center_requests?" + params.toString());
  return Array.isArray(rows) ? rows[0] ?? null : null;
}

async function listFindings(ownerUid: string) {
  return await rest("ai_center_findings?" + new URLSearchParams({
    select: "id,request_id,severity,confidence,file_path,line_number,protected_area,issue,evidence,recommendation,status,repair_request_id,created_at,updated_at",
    owner_uid: "eq." + ownerUid,
    order: "updated_at.desc",
    limit: "100",
  }).toString());
}

async function getFinding(ownerUid: string, findingId: string) {
  const rows = await rest("ai_center_findings?" + new URLSearchParams({
    select: "id,owner_uid,request_id,severity,confidence,file_path,line_number,protected_area,issue,evidence,recommendation,status,repair_request_id",
    id: "eq." + findingId,
    owner_uid: "eq." + ownerUid,
    limit: "1",
  }).toString());
  return Array.isArray(rows) ? rows[0] ?? null : null;
}

async function getSystemFolderId(ownerUid: string, name: string): Promise<string | null> {
  const folders = await ensureSystemFolders(ownerUid);
  const match = folders.find((item: any) => item.name === name && item.kind === "system");
  return typeof match?.id === "string" ? match.id : null;
}

async function getConversation(ownerUid: string, requestId: string) {
  const [request, messages, events] = await Promise.all([
    getRequest(ownerUid, requestId),
    rest("ai_center_messages?" + new URLSearchParams({
      select: "id,role,content,created_at",
      request_id: "eq." + requestId,
      owner_uid: "eq." + ownerUid,
      order: "created_at.asc",
      limit: "100",
    }).toString()),
    rest("ai_center_events?" + new URLSearchParams({
      select: "id,kind,status,message,created_at",
      request_id: "eq." + requestId,
      owner_uid: "eq." + ownerUid,
      order: "created_at.asc",
      limit: "100",
    }).toString()),
  ]);
  if (!request) return null;
  return { request, messages: Array.isArray(messages) ? messages : [], events: Array.isArray(events) ? events : [] };
}

async function approveRequest(ownerUid: string, requestId: string): Promise<{ error?: string; conversation?: any }> {
  const current = await getRequest(ownerUid, requestId);
  if (!current) return { error: "request_not_found" as const };
  if (current.status !== "awaiting_approval") return { error: "request_not_awaiting_approval" as const };

  const [approvalEvents, assistantMessages] = await Promise.all([
    rest("ai_center_events?" + new URLSearchParams({
      select: "message",
      request_id: "eq." + requestId,
      owner_uid: "eq." + ownerUid,
      kind: "eq.approval_requested",
      order: "created_at.desc",
      limit: "1",
    }).toString()),
    rest("ai_center_messages?" + new URLSearchParams({
      select: "content",
      request_id: "eq." + requestId,
      owner_uid: "eq." + ownerUid,
      role: "eq.assistant",
      order: "created_at.desc",
      limit: "3",
    }).toString()),
  ]);
  const eventNeedsClarification = Array.isArray(approvalEvents) &&
    String(approvalEvents[0]?.message || "").startsWith("clarification_required:");
  const latestAssistantText = Array.isArray(assistantMessages)
    ? String(assistantMessages[0]?.content || "") : "";
  if (eventNeedsClarification || latestAssistantText.includes("تا روشن‌شدن موارد بالا") ||
      latestAssistantText.includes("موارد نیازمند پاسخ:")) {
    return { error: "request_needs_clarification" as const };
  }

  const updated = await rest(
    "ai_center_requests?" + new URLSearchParams({
      id: "eq." + requestId,
      owner_uid: "eq." + ownerUid,
      status: "eq.awaiting_approval",
    }).toString(),
    "PATCH",
    { status: "approved", updated_at: new Date().toISOString() },
    "return=representation",
  );
  if (!Array.isArray(updated) || updated.length !== 1) {
    return { error: "request_not_awaiting_approval" as const };
  }

  await rest("ai_center_events", "POST", {
    request_id: requestId,
    owner_uid: ownerUid,
    kind: "approved",
    status: "approved",
    message: "کاربر اجرای مرحله آزمایشی را تأیید کرد؛ عامل فقط در شاخه جداگانه PR می‌سازد و اجازه ادغام یا انتشار خودکار ندارد.",
  }, "return=minimal");
  await rest("ai_center_messages", "POST", {
    request_id: requestId,
    owner_uid: ownerUid,
    role: "assistant",
    content: "تأیید شما ثبت شد. عامل اجرایی در نوبت بعدی درخواست را بررسی می‌کند و فقط یک شاخه آزمایشی و Pull Request می‌سازد. ادغام و انتشار نسخه اصلی همچنان به تأیید جداگانه شما نیاز دارد.",
  }, "return=minimal");
  return { conversation: await getConversation(ownerUid, requestId) };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  if (req.headers.get("origin") !== ALLOWED_ORIGIN) return json({ ok: false, error: "origin_not_allowed" }, 403);
  if (!PROJECT_URL || !SERVICE_KEY || !PUBLISHABLE_KEY) return json({ ok: false, error: "server_not_configured" }, 503);
  if (req.headers.get("apikey") !== PUBLISHABLE_KEY) return json({ ok: false, error: "invalid_client_key" }, 401);
  try {
    if (!await preAuthRateLimit(req)) return json({ ok: false, error: "rate_limited" }, 429);
  } catch {
    return json({ ok: false, error: "rate_limit_unavailable" }, 503);
  }

  const declaredLength = Number(req.headers.get("content-length") || "0");
  if (declaredLength > MAX_BODY_BYTES) return json({ ok: false, error: "payload_too_large" }, 413);
  const raw = await req.text();
  if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) return json({ ok: false, error: "payload_too_large" }, 413);

  let body: Record<string, unknown>;
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid_json");
    body = value as Record<string, unknown>;
  } catch {
    return json({ ok: false, error: "invalid_json" }, 400);
  }

  let ownerUid: string | null = null;
  try { ownerUid = await verifyFirebaseUser(req); }
  catch { ownerUid = null; }
  if (!ownerUid) return json({ ok: false, error: "firebase_auth_required" }, 401);

  const action = body.action;
  try {
    if (action === "list") {
      const folders = await ensureSystemFolders(ownerUid);
      const requests = await listRequests(ownerUid);
      scheduleAiProcessor();
      return json({
        ok: true,
        requests: Array.isArray(requests) ? requests : [],
        folders: folders,
      });
    }

    if (action === "findings") {
      const findings = await listFindings(ownerUid);
      return json({ ok: true, findings: Array.isArray(findings) ? findings : [] });
    }

    if (action === "create_folder") {
      const name = normalizeFolderName(body.name);
      const color = typeof body.color === "string" ? body.color : "teal";
      const allowedColors = new Set(["teal", "blue", "violet", "amber", "slate"]);
      if (name.length < 2) return json({ ok: false, error: "folder_name_required" }, 400);
      if (!allowedColors.has(color)) return json({ ok: false, error: "folder_color_invalid" }, 400);
      const folders = await ensureSystemFolders(ownerUid);
      if (folders.some((item: any) => String(item.name || "").toLocaleLowerCase() === name.toLocaleLowerCase())) {
        return json({ ok: false, error: "folder_name_exists" }, 409);
      }
      const customCount = folders.filter((item: any) => item.kind === "custom").length;
      if (customCount >= 20) return json({ ok: false, error: "folder_limit_reached" }, 409);
      const created = await rest("ai_center_folders", "POST", {
        owner_uid: ownerUid,
        name,
        kind: "custom",
        color,
        sort_order: 100 + customCount,
      }, "return=representation");
      const folder = Array.isArray(created) ? created[0] : null;
      if (!folder?.id) return json({ ok: false, error: "folder_create_failed" }, 503);
      return json({ ok: true, folder }, 201);
    }

    if (action === "move_request") {
      if (!isUuid(body.requestId) || !isUuid(body.folderId)) return json({ ok: false, error: "invalid_request_id" }, 400);
      const folder = await getOwnedFolder(ownerUid, body.folderId);
      if (!folder) return json({ ok: false, error: "folder_not_found" }, 404);
      const updated = await rest("ai_center_requests?" + new URLSearchParams({
        id: "eq." + body.requestId,
        owner_uid: "eq." + ownerUid,
      }).toString(), "PATCH", {
        folder_id: folder.id,
        updated_at: new Date().toISOString(),
      }, "return=representation");
      if (!Array.isArray(updated) || updated.length !== 1) return json({ ok: false, error: "request_not_found" }, 404);
      return json({ ok: true, request: updated[0] });
    }

    if (action === "update_finding") {
      if (!isUuid(body.findingId)) return json({ ok: false, error: "invalid_finding_id" }, 400);
      const nextStatus = body.status === "archived" ? "archived" : body.status === "deferred" ? "deferred" : "";
      if (!nextStatus) return json({ ok: false, error: "finding_status_invalid" }, 400);
      const allowedFrom = nextStatus === "deferred" ? "in.(detected,deferred,failed)" : "in.(detected,deferred,repair_requested,failed)";
      const updated = await rest("ai_center_findings?" + new URLSearchParams({
        id: "eq." + body.findingId,
        owner_uid: "eq." + ownerUid,
        status: allowedFrom,
      }).toString(), "PATCH", {
        status: nextStatus,
        updated_at: new Date().toISOString(),
      }, "return=representation");
      if (!Array.isArray(updated) || updated.length !== 1) return json({ ok: false, error: "finding_not_available" }, 409);
      return json({ ok: true, finding: updated[0] });
    }

    if (action === "start_repair") {
      if (!isUuid(body.findingId)) return json({ ok: false, error: "invalid_finding_id" }, 400);
      if (!await allowRequest(ownerUid, req)) return json({ ok: false, error: "rate_limited" }, 429);
      const finding = await getFinding(ownerUid, body.findingId);
      if (!finding) return json({ ok: false, error: "finding_not_found" }, 404);
      if (finding.protected_area || !ALLOWED_REPAIR_PATHS.has(String(finding.file_path || ""))) {
        return json({ ok: false, error: "repair_not_supported" }, 409);
      }
      if (!["detected", "deferred", "failed"].includes(finding.status) || finding.repair_request_id) {
        return json({ ok: false, error: "finding_already_linked" }, 409);
      }
      const folderId = await getSystemFolderId(ownerUid, "اصلاحات");
      if (!folderId) return json({ ok: false, error: "repair_folder_unavailable" }, 503);
      const content = [
        "درخواست آماده‌سازی اصلاح آزمایشی برای یک یافته ممیزی.",
        "فایل: " + finding.file_path + ":" + finding.line_number,
        "شدت: " + finding.severity + " · اطمینان: " + finding.confidence,
        "شرح: " + String(finding.issue || "").slice(0, 140),
        "شاهد کد: " + String(finding.evidence || "").slice(0, 120),
        "پیشنهاد: " + String(finding.recommendation || "").slice(0, 150),
        "فقط در فایل‌های مجاز عامل اصلاح انجام بده. هیچ بخش sync-v3، Firebase، داده واقعی، محاسبات مالی یا سایر مسیرهای محافظت‌شده را تغییر نده. اگر تغییر امن نیست، آن را متوقف کن و توضیح بده. انتشار خودکار ممنوع است."
      ].join("\n");
      const created = await createRequestV2(
        ownerUid,
        content,
        cleanTitle("اصلاح: " + String(finding.issue || "یافته ممیزی"), content),
        folderId,
        "repair",
        null,
        "14.0.66"
      );
      const request = created?.request;
      if (!isUuid(request?.id)) return json({ ok: false, error: "repair_request_create_failed" }, 503);
      const linked = await rest("ai_center_findings?" + new URLSearchParams({
        id: "eq." + finding.id,
        owner_uid: "eq." + ownerUid,
        status: "eq." + finding.status,
      }).toString(), "PATCH", {
        status: "repair_requested",
        repair_request_id: request.id,
        updated_at: new Date().toISOString(),
      }, "return=representation");
      if (!Array.isArray(linked) || linked.length !== 1) {
        return json({ ok: false, error: "finding_already_linked" }, 409);
      }
      scheduleAiProcessor(request.id);
      return json({ ok: true, request: request, findingId: finding.id }, 201);
    }

    if (action === "detail") {
      if (!isUuid(body.requestId)) return json({ ok: false, error: "invalid_request_id" }, 400);
      const conversation = await getConversation(ownerUid, body.requestId);
      if (conversation && conversation.request.status === "queued") scheduleAiProcessor(body.requestId);
      return conversation ? json({ ok: true, ...conversation }) : json({ ok: false, error: "request_not_found" }, 404);
    }

    if (action === "approve") {
      if (!isUuid(body.requestId)) return json({ ok: false, error: "invalid_request_id" }, 400);
      const result = await approveRequest(ownerUid, body.requestId);
      if (result.error === "request_not_found") return json({ ok: false, error: "request_not_found" }, 404);
      if (result.error) return json({ ok: false, error: result.error }, 409);
      return json({ ok: true, ...(result.conversation || {}) }, 200);
    }

    if (action === "create" || action === "message") {
      const content = cleanMessage(body.content);
      if (!content) return json({ ok: false, error: "message_required" }, 400);
      if (typeof body.content === "string" && body.content.trim().length > MAX_MESSAGE_CHARS) {
        return json({ ok: false, error: "message_too_long" }, 413);
      }
      if (!await allowRequest(ownerUid, req)) return json({ ok: false, error: "rate_limited" }, 429);

      if (action === "create") {
        const sourceDevice = typeof body.deviceId === "string" && /^[a-f0-9]{32}$/i.test(body.deviceId)
          ? body.deviceId.toLowerCase() : null;
        const appVersion = typeof body.appVersion === "string"
          ? body.appVersion.slice(0, 32).replace(/[^a-zA-Z0-9._-]/g, "") : null;
        const suppliedFolderId = typeof body.folderId === "string" && isUuid(body.folderId) ? body.folderId : null;
        if (body.folderId && !suppliedFolderId) return json({ ok: false, error: "invalid_folder_id" }, 400);
        const folders = await ensureSystemFolders(ownerUid);
        const inbox = folders.find((item: any) => item.name === "صندوق ورودی" && item.kind === "system");
        const folderId = suppliedFolderId || inbox?.id || null;
        if (!folderId) return json({ ok: false, error: "inbox_folder_unavailable" }, 503);
        if (suppliedFolderId && !folders.some((item: any) => item.id === suppliedFolderId)) {
          return json({ ok: false, error: "folder_not_found" }, 404);
        }
        const requestType = ["general", "audit", "performance", "repair"].includes(String(body.requestType))
          ? String(body.requestType) : "general";
        const title = cleanTitle(body.title, content);
        const result = await createRequestV2(ownerUid, content, title, folderId, requestType, sourceDevice, appVersion);
        if (isUuid(result?.request?.id)) scheduleAiProcessor(result.request.id);
        return json({ ok: true, ...result }, 201);
      }

      if (!isUuid(body.requestId)) return json({ ok: false, error: "invalid_request_id" }, 400);
      const result = await rest("rpc/append_ai_center_message", "POST", {
        p_owner_uid: ownerUid,
        p_request_id: body.requestId,
        p_content: content,
      });
      // A follow-up starts a fresh analysis cycle, but never executes code or publishes.
      await rest(
        "ai_center_requests?" + new URLSearchParams({
          id: "eq." + body.requestId,
          owner_uid: "eq." + ownerUid,
          status: "in.(completed,awaiting_approval,failed)",
        }).toString(),
        "PATCH",
        { status: "queued", updated_at: new Date().toISOString() },
        "return=minimal",
      );
      scheduleAiProcessor(body.requestId);
      return json({ ok: true, ...result }, 201);
    }

    return json({ ok: false, error: "unsupported_action" }, 400);
  } catch (error) {
    if (error instanceof Error && error.message === "database_operation_failed") {
      return json({ ok: false, error: "server_storage_error" }, 503);
    }
    console.error("ai_center_request_failed", error instanceof Error ? error.name : "unknown");
    return json({ ok: false, error: "server_error" }, 500);
  }
});
