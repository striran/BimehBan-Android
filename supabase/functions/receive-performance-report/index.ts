import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const PROJECT_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SECRET_KEYS = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
const PUBLISHABLE_KEYS = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") ?? "{}");
const SERVICE_KEY = SECRET_KEYS.default ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const PUBLISHABLE_KEY = PUBLISHABLE_KEYS.default ?? Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const GITHUB_REPORTS_TOKEN = Deno.env.get("GITHUB_REPORTS_TOKEN") ?? "";
const ALLOWED_ORIGIN = "https://striran.github.io";
const MAX_BYTES = 300_000;
const MAX_EVENTS = 1800;

const corsHeaders = {
  "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
  "Vary": "Origin",
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function finite(value: unknown, min = 0, max = 1_000_000_000): number | null {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : null;
}

function safeEnum(value: unknown, allowed: string[], fallback = "unknown"): string {
  return typeof value === "string" && allowed.includes(value) ? value : fallback;
}

function browserFamily(ua: string): string {
  if (["Edge", "Firefox", "Chrome", "Safari", "Other"].includes(ua)) return ua;
  if (/Edg\//.test(ua)) return "Edge";
  if (/Firefox\//.test(ua)) return "Firefox";
  if (/Chrome\//.test(ua) && !/Chromium\//.test(ua)) return "Chrome";
  if (/Safari\//.test(ua) && !/Chrome\//.test(ua)) return "Safari";
  return "Other";
}

function osFamily(ua: string): string {
  if (["Android", "iOS", "Windows", "macOS", "Linux", "Other"].includes(ua)) return ua;
  if (/Android/i.test(ua)) return "Android";
  if (/iPhone|iPad|iPod/i.test(ua)) return "iOS";
  if (/Windows/i.test(ua)) return "Windows";
  if (/Mac OS/i.test(ua)) return "macOS";
  if (/Linux/i.test(ua)) return "Linux";
  return "Other";
}

function pageCategory(value: unknown): string {
  const s = typeof value === "string" ? value : "";
  if (/تنظیمات/.test(s)) return "settings";
  if (/داشبورد|مرکز فرماندهی/.test(s)) return "dashboard";
  if (/مشتری|پرونده/.test(s)) return "customer-area";
  if (/بیمه.?نامه/.test(s)) return "policies";
  if (/اقساط/.test(s)) return "installments";
  if (/یادآوری/.test(s)) return "reminders";
  if (/خسارت/.test(s)) return "claims";
  if (/ابزار|گزارش/.test(s)) return "tools-reports";
  if (/کمپین/.test(s)) return "campaigns";
  if (/مدارک/.test(s)) return "documents";
  if (/انواع بیمه/.test(s)) return "insurance-types";
  return "other";
}

const eventTypes = new Set([
  "session-start", "session-stop", "environment", "frame-stall", "long-task",
  "slow-interaction", "layout-shift", "resource-timing", "dom-batch",
  "javascript-error", "app-reported-error", "unhandled-rejection", "resource-error",
  "network-online", "network-offline", "visibility", "ui-click", "form-submit",
  "field-change", "keyboard-navigation", "field-interaction", "scroll",
  "orientation-change", "viewport-resize", "diagnostics-ready", "slow-render", "sync-phase",
  "render", "render-threw", "report-exported", "long-animation-frame", "long-frame-script", "long-frame-support",
]);

const numericDetailKeys = new Set([
  "durationMs", "maxDurationMs", "samples", "startMs", "intervalMs", "value", "mutationRecords", "addedNodes",
  "removedNodes", "transferBytes", "responseStatus", "scrollY", "viewportHeight",
  "width", "height", "line", "column", "interactionId", "blockingDurationMs", "renderStartMs", "styleAndLayoutStartMs", "styleDurationMs", "layoutDurationMs", "scriptCount", "frameDurationMs", "scriptDurationMs", "executionStartMs", "forcedStyleAndLayoutDurationMs", "forcedStyleDurationMs", "forcedLayoutDurationMs", "pauseDurationMs", "scriptCharPosition",
]);

const booleanDetailKeys = new Set(["ctrl", "alt", "shift", "valueCaptured", "supported"]);
const structuralDetailKeys = new Set(["caller", "roots", "region", "source", "function", "invoker", "phase"]);
const safeStructuralLabel = /^[A-Za-z0-9_.#>|:@ -]{1,220}$/;
const enumDetailValues: Record<string, string[]> = {
  invokerType: ["event-listener", "resolve-promise", "reject-promise", "classic-script", "module-script", "unknown"],
  windowAttribution: ["self", "same-origin-descendant", "cross-origin-descendant", "unknown"],
  severity: ["high", "medium", "low"],
  tag: ["button", "a", "input", "textarea", "select", "div", "span", "form", "section", "nav", "li", "svg", "path"],
  kind: ["script", "css", "img", "link", "xmlhttprequest", "fetch", "font", "other", "unknown"],
  state: ["visible", "hidden", "prerender", "unloaded"],
  target: ["document", "app", "container"],
  orientation: ["portrait", "landscape"],
  inputType: ["text", "search", "email", "tel", "number", "password", "checkbox", "radio", "date", "select-one", "unknown"],
  format: ["json"],
  key: ["Enter", "Escape", "Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Backspace", "Delete"],
  name: ["click", "keydown", "pointerdown", "pointerup", "pointermove", "pointerrawupdate", "touchstart", "touchend", "touchmove", "wheel", "mousewheel", "mousemove", "scroll", "input", "change", "submit", "compositionstart", "compositionend"],
};

function sanitizeDetail(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (numericDetailKeys.has(key)) {
      const n = finite(value, 0, 10_000_000);
      if (n !== null) out[key] = n;
    } else if (booleanDetailKeys.has(key) && typeof value === "boolean") {
      out[key] = value;
    } else if (enumDetailValues[key]) {
      const v = safeEnum(value, enumDetailValues[key]);
      if (v !== "unknown" || enumDetailValues[key].includes("unknown")) out[key] = v;
    } else if (structuralDetailKeys.has(key) && typeof value === "string" && safeStructuralLabel.test(value)) {
      out[key] = value;
    }
  }
  return out;
}

function sanitizeEvents(input: unknown): Record<string, unknown>[] {
  if (!Array.isArray(input)) return [];
  return input.slice(-MAX_EVENTS).flatMap((raw) => {
    if (!raw || typeof raw !== "object") return [];
    const e = raw as Record<string, unknown>;
    if (typeof e.type !== "string" || !eventTypes.has(e.type)) return [];
    const t = finite(e.t, 0, 1_000_000_000);
    const at = typeof e.at === "string" && !Number.isNaN(Date.parse(e.at)) ? new Date(e.at).toISOString() : null;
    return [{
      t,
      at,
      type: e.type,
      page: pageCategory(e.page),
      detail: sanitizeDetail(e.detail),
    }];
  });
}

function sanitizeMetrics(input: unknown): Record<string, unknown> {
  const m = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const viewport = m.viewport && typeof m.viewport === "object" ? m.viewport as Record<string, unknown> : {};
  const memory = m.memory && typeof m.memory === "object" ? m.memory as Record<string, unknown> : {};
  const navigation = m.navigation && typeof m.navigation === "object" ? m.navigation as Record<string, unknown> : {};
  return {
    domNodes: finite(m.domNodes, 0, 2_000_000),
    viewport: { width: finite(viewport.width, 0, 20_000), height: finite(viewport.height, 0, 20_000), dpr: finite(viewport.dpr, 0, 10) },
    orientation: safeEnum(m.orientation, ["portrait", "landscape"]),
    online: typeof m.online === "boolean" ? m.online : null,
    visibility: safeEnum(m.visibility, ["visible", "hidden", "prerender", "unloaded"]),
    deviceMemoryGB: finite(m.deviceMemoryGB, 0, 1024),
    hardwareConcurrency: finite(m.hardwareConcurrency, 0, 1024),
    memory: {
      usedJSHeapSize: finite(memory.usedJSHeapSize),
      totalJSHeapSize: finite(memory.totalJSHeapSize),
      jsHeapSizeLimit: finite(memory.jsHeapSizeLimit),
    },
    navigation: {
      domContentLoadedMs: finite(navigation.domContentLoadedMs),
      loadMs: finite(navigation.loadMs),
      transferSize: finite(navigation.transferSize),
    },
  };
}

function sanitizeSummary(input: unknown): Record<string, unknown> {
  const s = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const keys = ["errors", "unhandledRejections", "longTasks", "longAnimationFrames", "longFrameScripts", "longFrameBlockingDurationMs", "longFrameStyleDurationMs", "longFrameLayoutDurationMs", "frameStallsOver50ms", "frameStallsOver100ms", "renderCalls", "renderTotalMs", "slowRenders", "resourceErrors", "layoutShifts", "domMutationRecords", "clicks", "scrolls", "droppedEvents", "frameStallP95Ms", "slowInteractionGroups", "slowInteractionSamples"];
  const out: Record<string, unknown> = {};
  for (const key of keys) out[key] = finite(s[key], 0, 10_000_000) ?? 0;
  const callers = Array.isArray(s.topRenderCallers) ? s.topRenderCallers.slice(0, 6) : [];
  out.topRenderCallers = callers.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const caller = (item as Record<string, unknown>).caller;
    const calls = finite((item as Record<string, unknown>).calls, 0, 10_000_000);
    return typeof caller === "string" && safeStructuralLabel.test(caller) && calls !== null
      ? [{ caller, calls }] : [];
  });
  const frameScripts = Array.isArray(s.topLongFrameScripts) ? s.topLongFrameScripts.slice(0, 5) : [];
  out.topLongFrameScripts = frameScripts.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const source = row.source;
    const functionName = row.function;
    const invokerType = safeEnum(row.invokerType, ["event-listener", "resolve-promise", "reject-promise", "classic-script", "module-script", "unknown"]);
    const calls = finite(row.calls, 0, 10_000_000);
    const totalDurationMs = finite(row.totalDurationMs, 0, 10_000_000);
    const maxDurationMs = finite(row.maxDurationMs, 0, 10_000_000);
    const forcedStyleAndLayoutMs = finite(row.forcedStyleAndLayoutMs, 0, 10_000_000);
    return typeof source === "string" && safeStructuralLabel.test(source) &&
      typeof functionName === "string" && safeStructuralLabel.test(functionName) &&
      calls !== null && totalDurationMs !== null && maxDurationMs !== null && forcedStyleAndLayoutMs !== null
      ? [{ source, function: functionName, invokerType, calls, totalDurationMs, maxDurationMs, forcedStyleAndLayoutMs }]
      : [];
  });
  return out;
}

function sanitizeReport(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("invalid_report");
  const r = input as Record<string, unknown>;
  if (r.schemaVersion !== 2) throw new Error("unsupported_schema");
  const session = r.session && typeof r.session === "object" ? r.session as Record<string, unknown> : {};
  const sessionId = typeof session.id === "string" && /^pd-[a-z0-9-]{8,80}$/i.test(session.id) ? session.id : "";
  if (!sessionId) throw new Error("invalid_session");
  const environment = r.environment && typeof r.environment === "object"
    ? r.environment as Record<string, unknown> : {};
  const ua = String(environment.userAgent ?? "").slice(0, 300);
  const osInput = String(environment.platform ?? ua).slice(0, 100);
  const summary = sanitizeSummary(r.summary);
  const toolInput = r.tool && typeof r.tool === "object" ? r.tool as Record<string, unknown> : {};
  const toolVersion = typeof toolInput.version === "string" && /^\d+\.\d+\.\d+$/.test(toolInput.version)
    ? toolInput.version : "unknown";
  const startedAt = typeof session.startedAt === "string" && !Number.isNaN(Date.parse(session.startedAt))
    ? new Date(session.startedAt).toISOString() : null;
  const report = {
    schemaVersion: 2,
    tool: { name: "BimehBan Performance Diagnostics", version: toolVersion },
    session: {
      id: sessionId,
      startedAt,
      durationMs: finite(session.durationMs, 0, 180_000),
      activeAtUpload: Boolean(session.active),
    },
    app: { name: "BimehBan Pro", release: "r18" },
    environment: {
      browser: browserFamily(ua),
      os: osFamily(osInput),
      language: typeof (r.environment as Record<string, unknown> | undefined)?.language === "string"
        ? String((r.environment as Record<string, unknown>).language).slice(0, 12).replace(/[^a-zA-Z0-9-]/g, "") : null,
    },
    metrics: sanitizeMetrics(r.metrics),
    summary,
    events: sanitizeEvents(r.events),
    privacy: { fieldValuesCaptured: false, customerOrPolicyDataCaptured: false, credentialsCaptured: false, serverSanitized: true },
  };
  return { report, sessionId, browser: browserFamily(ua), os: osFamily(osInput), summary };
}

async function sha256(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function base64Utf8(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  if (req.headers.get("origin") !== ALLOWED_ORIGIN) return json({ ok: false, error: "origin_not_allowed" }, 403);
  if (!PROJECT_URL || !SERVICE_KEY || !PUBLISHABLE_KEY) return json({ ok: false, error: "server_not_configured" }, 503);
  if (req.headers.get("apikey") !== PUBLISHABLE_KEY) return json({ ok: false, error: "invalid_client_key" }, 401);

  const declaredLength = Number(req.headers.get("content-length") || "0");
  if (declaredLength > MAX_BYTES) return json({ ok: false, error: "payload_too_large" }, 413);
  const raw = await req.text();
  if (new TextEncoder().encode(raw).length > MAX_BYTES) return json({ ok: false, error: "payload_too_large" }, 413);

  let body: unknown;
  try { body = JSON.parse(raw); } catch { return json({ ok: false, error: "invalid_json" }, 400); }

  let clean;
  try { clean = sanitizeReport(body); } catch (error) {
    return json({ ok: false, error: error instanceof Error ? error.message : "invalid_report" }, 400);
  }

  const clientIp = req.headers.get("cf-connecting-ip")?.trim() || "unknown";
  const sourceHash = await sha256(clientIp + "|bimehban-performance-ingest-v1");
  const headers = {
    "apikey": SERVICE_KEY,
    "Authorization": "Bearer " + SERVICE_KEY,
    "Content-Type": "application/json",
  };

  // Make retries idempotent by the diagnostic session ID. This is a read-before-insert
  // guard; the browser also blocks repeat clicks while a request is pending or already
  // acknowledged. No database schema or existing report rows are modified.
  const lookupResponse = await fetch(
    PROJECT_URL + "/rest/v1/performance_diagnostic_reports?session_id=eq." +
      encodeURIComponent(clean.sessionId) + "&select=id,received_at&order=received_at.asc&limit=1",
    { method: "GET", headers },
  );
  if (!lookupResponse.ok) {
    console.error("report_lookup_failed", lookupResponse.status);
    return json({ ok: false, error: "report_lookup_failed" }, 503);
  }
  const lookupRows = await lookupResponse.json();
  const isDuplicate = Array.isArray(lookupRows) && lookupRows.length > 0;
  let savedRow: Record<string, unknown> | null = isDuplicate ? lookupRows[0] : null;

  if (!isDuplicate) {
    const limitResponse = await fetch(PROJECT_URL + "/rest/v1/rpc/allow_performance_diagnostic_ingest", {
      method: "POST",
      headers,
      body: JSON.stringify({ p_source_hash: sourceHash }),
    });
    if (!limitResponse.ok) return json({ ok: false, error: "rate_limit_check_failed" }, 503);
    const allowed = await limitResponse.json();
    if (allowed !== true) return json({ ok: false, error: "rate_limited" }, 429);

    const insertResponse = await fetch(PROJECT_URL + "/rest/v1/performance_diagnostic_reports", {
      method: "POST",
      headers: { ...headers, "Prefer": "return=representation" },
      body: JSON.stringify({
        session_id: clean.sessionId,
        browser_family: clean.browser,
        os_family: clean.os,
        summary: clean.summary,
        report: clean.report,
        source_hash: sourceHash,
      }),
    });
    if (!insertResponse.ok) {
      const detail = await insertResponse.text();
      console.error("report_insert_failed", insertResponse.status, detail.slice(0, 300));
      return json({ ok: false, error: "report_store_failed" }, 503);
    }
    const insertedRows = await insertResponse.json();
    if (!Array.isArray(insertedRows) || !insertedRows[0]) {
      console.error("report_insert_missing_row");
      return json({ ok: false, error: "report_store_failed" }, 503);
    }
    savedRow = insertedRows[0];
  }

  const reportId = savedRow?.id ?? null;
  const receivedAt = typeof savedRow?.received_at === "string"
    ? savedRow.received_at : new Date().toISOString();

  let githubArchived = false;
  let githubStatus = GITHUB_REPORTS_TOKEN ? "failed" : "not_configured";
  let githubUrl: string | null = null;
  if (GITHUB_REPORTS_TOKEN) {
    const datePath = new Date(receivedAt).toISOString().slice(0, 10).replace(/-/g, "/");
    const reportPath = "reports/" + datePath + "/" + clean.sessionId + ".json";
    const archiveApiUrl = "https://api.github.com/repos/striran/BimehBan-Performance-Logs/contents/" + reportPath;
    const archiveHeaders = {
      "Authorization": "Bearer " + GITHUB_REPORTS_TOKEN,
      "Accept": "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json",
    };
    try {
      const existingArchiveResponse = await fetch(archiveApiUrl + "?ref=main", {
        method: "GET",
        headers: archiveHeaders,
        signal: AbortSignal.timeout(12_000),
      });
      if (existingArchiveResponse.ok) {
        const archive = await existingArchiveResponse.json();
        githubArchived = true;
        githubStatus = "archived";
        githubUrl = typeof archive?.html_url === "string" ? archive.html_url : null;
      } else if (existingArchiveResponse.status === 404) {
        const archiveResponse = await fetch(archiveApiUrl, {
          method: "PUT",
          headers: archiveHeaders,
          body: JSON.stringify({
            message: "Add sanitized performance report " + clean.sessionId,
            branch: "main",
            content: base64Utf8(JSON.stringify(clean.report, null, 2)),
          }),
          signal: AbortSignal.timeout(12_000),
        });
        if (archiveResponse.ok) {
          const archive = await archiveResponse.json();
          githubArchived = true;
          githubStatus = "archived";
          githubUrl = typeof archive?.content?.html_url === "string" ? archive.content.html_url : null;
        } else {
          console.error("github_archive_failed", archiveResponse.status);
        }
      } else {
        console.error("github_archive_lookup_failed", existingArchiveResponse.status);
      }
    } catch (error) {
      console.error("github_archive_failed", error instanceof Error ? error.name : "unknown");
    }
  }

  return json({ ok: true, reportId, receivedAt, duplicate: isDuplicate, githubArchived, githubStatus, githubUrl }, isDuplicate ? 200 : 201);
});
