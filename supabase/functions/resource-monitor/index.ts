import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const PROJECT_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SECRET_KEYS = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
const SERVICE_KEY = SECRET_KEYS.default ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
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

async function verifyFirebaseUser(req: Request): Promise<string | null> {
  const authorization = req.headers.get("authorization") ?? "";
  const tokenMatch = authorization.match(/^Bearer\\s+([^\\s]+)$/i);
  const firebaseApiKey = req.headers.get("x-firebase-api-key") ?? "";
  if (!tokenMatch || tokenMatch[1].length > 5_000 || firebaseApiKey.length < 20 || firebaseApiKey.length > 100) return null;
  const response = await fetch(
    "https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" + encodeURIComponent(firebaseApiKey),
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken: tokenMatch[1] }), signal: AbortSignal.timeout(8_000) },
  ).catch(() => null);
  if (!response || !response.ok) return null;
  const data = await response.json().catch(() => null);
  const user = Array.isArray(data?.users) ? data.users[0] : null;
  return user?.localId === EXPECTED_FIREBASE_UID ? EXPECTED_FIREBASE_UID : null;
}

function serviceHeaders(extra: Record<string,string> = {}) {
  return { apikey: SERVICE_KEY, "Content-Type": "application/json", ...extra };
}

async function rest(path: string, method = "GET", body?: unknown): Promise<any> {
  const response = await fetch(PROJECT_URL + "/rest/v1/" + path, {
    method, headers: serviceHeaders(), body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store", signal: AbortSignal.timeout(10_000),
  });
  const raw = await response.text();
  let parsed: any = null;
  try { parsed = raw ? JSON.parse(raw) : null; } catch { parsed = null; }
  if (!response.ok) throw new Error("database_http_" + response.status);
  return parsed;
}

function startOfDay(daysAgo: number): Date {
  const d = new Date();
  d.setUTCHours(0,0,0,0);
  d.setUTCDate(d.getUTCDate() - daysAgo);
  return d;
}

async function verifyResourceMonitorAccess(ownerUid: string) {
  const rows = await rest("ai_center_requests?select=id&owner_uid=eq." + encodeURIComponent(ownerUid) + "&limit=1");
  return Array.isArray(rows) && rows.length > 0;
}

async function providerRows(ownerUid: string, days: number) {
  const from = startOfDay(days).toISOString();
  const params = new URLSearchParams({
    select: "provider,model,operation,status,http_status,input_tokens,output_tokens,total_tokens,rate_limit,created_at",
    owner_uid: "eq." + ownerUid,
    created_at: "gte." + from,
    order: "created_at.desc",
    limit: "2000",
  });
  const rows = await rest("ai_center_provider_usage?" + params.toString());
  return Array.isArray(rows) ? rows : [];
}

function summarize(rows: any[], days: number) {
  const tokenTotal = (row:any) => Number(row.total_tokens) || ((Number(row.input_tokens)||0) + (Number(row.output_tokens)||0));
  const cutoff = startOfDay(days).getTime();
  const filtered = rows.filter((x) => Date.parse(x.created_at || "") >= cutoff);
  const providers: Record<string, any> = {};
  for (const name of ["cloudflare","groq","openai"]) {
    const own = filtered.filter((x) => x.provider === name);
    const success = own.filter((x) => x.status === "success");
    const errors = own.filter((x) => x.status === "error");
    const models: Record<string, any> = {};
    for (const row of success) {
      const model = String(row.model || "نامشخص").slice(0,120);
      if (!models[model]) models[model] = { requests: 0, input_tokens: 0, output_tokens: 0, total_tokens: 0 };
      models[model].requests++;
      models[model].input_tokens += Number(row.input_tokens) || 0;
      models[model].output_tokens += Number(row.output_tokens) || 0;
      models[model].total_tokens += tokenTotal(row);
    }
    const last = own[0] || null;
    providers[name] = {
      requests: own.length,
      successful_requests: success.length,
      failed_requests: errors.length,
      input_tokens: success.reduce((n,x)=>n+(Number(x.input_tokens)||0),0),
      output_tokens: success.reduce((n,x)=>n+(Number(x.output_tokens)||0),0),
      total_tokens: success.reduce((n,x)=>n+tokenTotal(x),0),
      models,
      last_request_at: last?.created_at || null,
      last_rate_limit: last?.rate_limit || {},
    };
  }
  return providers;
}

async function cloudflareUsage(days: number) {
  const account = Deno.env.get("CLOUDFLARE_ACCOUNT_ID") ?? "";
  const token = Deno.env.get("CLOUDFLARE_API_TOKEN") ?? "";
  if (!account || !token) return { status: "not_configured", rows: [], cost_rows: [], message: "کلید یا شناسه حساب Cloudflare در Secrets تنظیم نشده است." };
  const from = startOfDay(Math.min(days,30)).toISOString();
  const to = new Date().toISOString();
  async function queryMetric(metric: "usage" | "cost") {
    const response = await fetch("https://api.cloudflare.com/client/v4/accounts/" + encodeURIComponent(account) + "/billable/usage", {
      method: "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ Metric: metric, Granularity: "DAILY", TimePeriod: { From: from, To: to } }),
      signal: AbortSignal.timeout(12_000), cache: "no-store",
    }).catch(() => null);
    if (!response) return { ok:false, status:0, payload:null };
    return { ok:response.ok, status:response.status, payload:await response.json().catch(()=>null) };
  }
  const [usageResult,costResult] = await Promise.all([queryMetric("usage"),queryMetric("cost")]);
  if (!usageResult.ok || usageResult.payload?.success !== true) {
    return { status: usageResult.status === 403 ? "permission_required" : "unavailable", rows: [], cost_rows: [], message: usageResult.status === 403 ? "برای گزارش رسمی، مجوز Billing Read در توکن Cloudflare لازم است." : "گزارش رسمی مصرف Cloudflare در دسترس نیست.", http_status: usageResult.status };
  }
  const relevant = (rows:any[]) => rows.filter((x:any) =>
    /workers ai|ai gateway/i.test(String(x.x_ProductFamilyName || "") + " " + String(x.x_BillableMetricName || "") + " " + String(x.ChargeDescription || ""))
  ).slice(0,500);
  const rows = relevant(Array.isArray(usageResult.payload.result) ? usageResult.payload.result : []);
  const costRows = costResult.ok && costResult.payload?.success === true
    ? relevant(Array.isArray(costResult.payload.result) ? costResult.payload.result : [])
    : [];
  return {
    status: "available", rows, cost_rows: costRows,
    cost_status: costResult.ok && costResult.payload?.success === true ? "available" : (costResult.status === 403 ? "permission_required" : "unavailable"),
    cost_message: costRows.length ? "" : "گزارش هزینه در منبع صورتحساب این حساب در دسترس نیست یا مجوز Billing Read کافی نیست.",
    fetched_at: new Date().toISOString(), source: "Cloudflare Billable Usage API",
  };
}

async function openaiUsage(days: number) {
  const key = Deno.env.get("OPENAI_ADMIN_API_KEY") ?? "";
  if (!key) return { status: "admin_key_required", message: "برای گزارش رسمی مصرف و هزینه OpenAI به کلید مدیریتی Usage Read نیاز است." };
  const end = Math.floor(Date.now()/1000);
  const start = Math.floor(startOfDay(Math.min(days,30)).getTime()/1000);
  const usageParams = new URLSearchParams({ start_time: String(start), end_time: String(end), bucket_width: "1d" });
  usageParams.append("group_by[]", "model");
  const costParams = new URLSearchParams({ start_time: String(start), end_time: String(end), bucket_width: "1d" });
  costParams.append("group_by[]", "line_item");
  async function request(url: string) {
    const response = await fetch(url, {
      headers: { Authorization: "Bearer " + key }, signal: AbortSignal.timeout(12_000), cache: "no-store",
    }).catch(() => null);
    if (!response) return { ok:false, status:0, payload:null };
    return { ok:response.ok, status:response.status, payload:await response.json().catch(()=>null) };
  }
  const [usage,costs] = await Promise.all([
    request("https://api.openai.com/v1/organization/usage/completions?" + usageParams.toString()),
    request("https://api.openai.com/v1/organization/costs?" + costParams.toString()),
  ]);
  if (!usage.ok) return { status: usage.status === 403 ? "permission_required" : "unavailable", message: usage.status === 403 ? "کلید OpenAI مجوز گزارش Usage ندارد." : "گزارش رسمی OpenAI دریافت نشد.", http_status: usage.status };
  return {
    status: "available", data: usage.payload,
    costs: costs.ok ? costs.payload : null,
    costs_status: costs.ok ? "available" : (costs.status === 403 ? "permission_required" : "unavailable"),
    costs_message: costs.ok ? "" : "گزارش هزینه سازمان دریافت نشد؛ دسترسی Costs API را بررسی کنید.",
    fetched_at: new Date().toISOString(), source: "OpenAI Organization Usage and Costs APIs",
  };
}

async function supabaseManagementUsage() {
  const token = Deno.env.get("SUPABASE_ACCESS_TOKEN") ?? "";
  if (!token) return { status:"token_required", message:"برای آمار رسمی تعداد درخواست‌های API، یک توکن scoped با مجوز analytics_usage_read در Secrets لازم است." };
  const response = await fetch("https://api.supabase.com/v1/projects/bnlpryssgzftxulvjqvq/analytics/endpoints/usage.api-counts", {
    headers:{ Authorization:"Bearer "+token }, signal:AbortSignal.timeout(12_000), cache:"no-store",
  }).catch(()=>null);
  if (!response) return { status:"unavailable", message:"ارتباط با Supabase Management API برقرار نشد." };
  const payload = await response.json().catch(()=>null);
  if (!response.ok) return { status:response.status===403?"permission_required":"unavailable", message:response.status===403?"توکن Supabase باید مجوز analytics_usage_read داشته باشد.":"آمار رسمی تعداد درخواست‌های Supabase دریافت نشد.", http_status:response.status };
  return { status:"available", data:payload, fetched_at:new Date().toISOString(), source:"Supabase Management API usage.api-counts" };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok:false, error:"method_not_allowed" },405);
  if (!PROJECT_URL || !SERVICE_KEY) return json({ ok:false, error:"server_not_configured" },503);
  const origin = req.headers.get("origin");
  if (origin && origin !== ALLOWED_ORIGIN) return json({ ok:false, error:"origin_not_allowed" },403);
  const ownerUid = await verifyFirebaseUser(req).catch(() => null);
  if (!ownerUid) return json({ ok:false, error:"firebase_auth_required" },401);
  if (!(await verifyResourceMonitorAccess(ownerUid))) return json({ ok:false, error:"resource_monitor_forbidden" },403);
  let body: any = {};
  try {
    const raw = await req.text();
    if (new TextEncoder().encode(raw).length > 2_000) return json({ok:false,error:"payload_too_large"},413);
    body = raw ? JSON.parse(raw) : {};
  } catch { return json({ok:false,error:"invalid_json"},400); }
  const days = [1,7,30].includes(Number(body.days)) ? Number(body.days) : 30;
  try {
    const [rows, snapshot, cloudflareAccountUsage, openaiAccountUsage, supabaseManagement] = await Promise.all([
      providerRows(ownerUid,30),
      rest("rpc/resource_monitor_snapshot","POST",{p_owner_uid:ownerUid}),
      cloudflareUsage(days),
      openaiUsage(days),
      supabaseManagementUsage(),
    ]);
    const result = {
      ok: true,
      fetched_at: new Date().toISOString(),
      days,
      providers: summarize(rows, days),
      provider_history: rows.slice(0,2000),
      cloudflare_account_usage: cloudflareAccountUsage,
      openai_account_usage: openaiAccountUsage,
      supabase: {
        status: "available",
        snapshot,
        management_usage: supabaseManagement,
        provider_usage_records: rows.length,
        note: "آمار داخلی پروژه و ثبت‌های هوش مصنوعی؛ سهمیه صورتحساب کل حساب فقط با دسترسی Management API قابل دریافت است."
      },
      configured: {
        cloudflare: Boolean(Deno.env.get("CLOUDFLARE_ACCOUNT_ID") && Deno.env.get("CLOUDFLARE_API_TOKEN")),
        groq: Boolean(Deno.env.get("GROQ_API_KEY")),
        openai_inference: Boolean(Deno.env.get("OPENAI_API_KEY")),
        openai_admin: Boolean(Deno.env.get("OPENAI_ADMIN_API_KEY")),
      },
    };
    return json(result);
  } catch (error) {
    console.error("resource_monitor_failed", error instanceof Error ? error.message : "unknown");
    return json({ok:false,error:"resource_monitor_unavailable"},503);
  }
});
