import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const PROJECT_URL = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/+$/, "");
const SECRET_KEYS = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
const SERVICE_KEY = SECRET_KEYS.default ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const BUCKET = "bimehban-private-files";
const EXPECTED_FIREBASE_UID = "zmQxrCA4zYRpo70HfcmSrH9Gtpk2";
const ALLOWED_ORIGIN = "https://striran.github.io";
const MAX_BYTES = 8 * 1024 * 1024;

const corsHeaders = {
  "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, content-type, x-firebase-api-key, x-file-content-type",
  "Access-Control-Allow-Methods": "GET, PUT, DELETE, OPTIONS",
  "Access-Control-Max-Age": "86400",
  "Vary": "Origin",
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function safePart(value: string) {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(value) && !value.includes("..");
}

function safeContentType(value: string) {
  const type = value.split(";")[0].trim().toLowerCase();
  if (type === "application/pdf" || type === "application/octet-stream" || type === "text/plain") return type;
  if (type.startsWith("image/") && ["image/jpeg", "image/png", "image/webp", "image/gif"].includes(type)) return type;
  if ([
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ].includes(type)) return type;
  return null;
}

async function authenticate(req: Request) {
  const authorization = req.headers.get("authorization") ?? "";
  const tokenMatch = authorization.match(/^Bearer\s+(.+)$/i);
  const apiKey = req.headers.get("x-firebase-api-key") ?? "";
  if (!tokenMatch || !apiKey || apiKey.length > 200) return false;

  const response = await fetch(
    "https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" + encodeURIComponent(apiKey),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken: tokenMatch[1] }),
    },
  );
  if (!response.ok) return false;
  const payload = await response.json().catch(() => null);
  const user = payload && Array.isArray(payload.users) ? payload.users[0] : null;
  return !!user && user.localId === EXPECTED_FIREBASE_UID && user.disabled !== true;
}

function storageHeaders(contentType?: string) {
  const headers = new Headers({
    apikey: SERVICE_KEY,
    authorization: "Bearer " + SERVICE_KEY,
  });
  if (contentType) headers.set("Content-Type", contentType);
  return headers;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (!PROJECT_URL || !SERVICE_KEY) return json({ error: "storage_service_unavailable" }, 503);

  if (!["GET", "PUT", "DELETE"].includes(req.method)) {
    return json({ error: "method_not_allowed" }, 405);
  }

  let authenticated = false;
  try {
    authenticated = await authenticate(req);
  } catch {
    authenticated = false;
  }
  if (!authenticated) return json({ error: "firebase_auth_required" }, 401);

  const segments = new URL(req.url).pathname.split("/").filter(Boolean);
  const fileId = segments[segments.length - 2] ?? "";
  const field = segments[segments.length - 1] ?? "";
  if (!safePart(fileId) || !["data", "img"].includes(field)) return json({ error: "invalid_file_reference" }, 400);

  // The folder is fixed to the one Firebase UID allowed above. A caller cannot
  // select another owner's prefix or pass an arbitrary Storage object path.
  const objectPath = encodeURIComponent(EXPECTED_FIREBASE_UID) + "/" +
    encodeURIComponent(fileId) + "/" + field;
  const objectUrl = PROJECT_URL + "/storage/v1/object/" + BUCKET + "/" + objectPath;

  if (req.method === "PUT") {
    const contentType = safeContentType(req.headers.get("x-file-content-type") ?? req.headers.get("content-type") ?? "");
    if (!contentType) return json({ error: "unsupported_file_type" }, 415);
    const declaredLength = Number(req.headers.get("content-length") ?? 0);
    if (declaredLength > MAX_BYTES) return json({ error: "file_too_large" }, 413);
    const bytes = await req.arrayBuffer();
    if (!bytes.byteLength || bytes.byteLength > MAX_BYTES) return json({ error: "invalid_file_size" }, 413);

    const stored = await fetch(objectUrl, {
      method: "POST",
      headers: new Headers({
        ...Object.fromEntries(storageHeaders(contentType)),
        "x-upsert": "true",
        "cache-control": "3600",
      }),
      body: bytes,
    });
    if (!stored.ok) return json({ error: "storage_upload_failed", status: stored.status }, 502);
    return json({ ok: true, fileId, field, size: bytes.byteLength, contentType });
  }

  if (req.method === "GET") {
    const downloaded = await fetch(
      PROJECT_URL + "/storage/v1/object/authenticated/" + BUCKET + "/" + objectPath,
      { headers: storageHeaders() },
    );
    if (!downloaded.ok) {
      if (downloaded.status === 404) return json({ error: "file_not_found" }, 404);
      return json({ error: "storage_download_failed", status: downloaded.status }, 502);
    }
    const contentType = safeContentType(downloaded.headers.get("content-type") ?? "") ?? "application/octet-stream";
    return new Response(downloaded.body, {
      status: 200,
      headers: {
        ...corsHeaders,
        "Content-Type": contentType,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  const removed = await fetch(PROJECT_URL + "/storage/v1/object/" + BUCKET, {
    method: "DELETE",
    headers: new Headers({
      ...Object.fromEntries(storageHeaders("application/json")),
    }),
    body: JSON.stringify({ prefixes: [objectPath] }),
  });
  if (!removed.ok && removed.status !== 404) return json({ error: "storage_delete_failed", status: removed.status }, 502);
  return json({ ok: true, deleted: true });
});
