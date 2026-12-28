import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOTS = ["docs/", "app/", "scripts/", "supabase/", "tests/", ".github/"];
const EXTENSIONS = new Set([".html", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".java", ".kt", ".kts", ".gradle", ".xml", ".sql", ".yml", ".yaml", ".css", ".sh"]);
const EXCLUDED = /(^|\/)(?:backups?|node_modules|dist|build|coverage|\.git)(\/|$)|^docs\/(?:backups?|docs\/icons)(\/|$)/i;
const MAX_FILE_BYTES = 2_000_000;
const MAX_CONTEXT_CHARS = 24000;

export function isSourcePath(input) {
  const value = String(input || "").replace(/\\/g, "/");
  if (!value || value.startsWith("/") || value.split("/").includes("..") || EXCLUDED.test(value)) return false;
  if (/\.(?:json|jsonc|json5|lock|md|map|svg|png|jpe?g|webp|gif|woff2?|ttf|otf|pdf|zip|apk|aab)$/i.test(value)) return false;
  if (!EXTENSIONS.has(path.posix.extname(value).toLowerCase())) return false;
  return ROOTS.some((root) => value.startsWith(root)) ||
    ["index.html", "sw.js", "build.gradle", "settings.gradle"].includes(value);
}

export function redactSecrets(input) {
  return String(input || "")
    .replace(/\b(?:sk-[A-Za-z0-9_-]{20,}|AIza[A-Za-z0-9_-]{25,}|sb_secret_[A-Za-z0-9_-]{20,})\b/g, "[مقدار محرمانه حذف شد]")
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[کلید خصوصی حذف شد]")
    .replace(/((?:OPENAI_API_KEY|SUPABASE_SERVICE_ROLE_KEY|SERVICE_ROLE_KEY|FIREBASE_PRIVATE_KEY|PRIVATE_KEY)\s*[:=]\s*["'\x60])[^"'\x60]{8,}(["'\x60])/gi, "$1[مقدار محرمانه حذف شد]$2")
    .replace(/((?:authorization|bearer)\s*[:=]\s*["'\x60]?\s*Bearer\s+)[^"'\x60\s,;]+/gi, "$1[توکن حذف شد]")
    .replace(/((?:password|passwd|secret|token|api[_-]?key)\s*[:=]\s*["'\x60])[^"'\x60]{12,}(["'\x60])/gi, "$1[مقدار حذف شد]$2")
    .replace(/((?:phone|mobile|telephone|nationalCode|national_code|address|customerName|insuredName|firstName|lastName|fullName|ownerName)\s*[:=]\s*["'])([^"']*)(["'])/gi, "$1[داده شخصی حذف شد]$3")
    .replace(/((?:OWNER_UID|EXPECTED_FIREBASE_UID|FIREBASE_USER_ID|FIREBASE_UID|SUPABASE_PUBLIC_KEY)\s*[:=]\s*["'])([^"']*)(["'])/gi, "$1[شناسه یا کلید حذف شد]$3")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[ایمیل حذف شد]")
    .replace(/(?:\+?98|0098|0)?9[0-9]{9}/g, "[شماره تماس حذف شد]")
    .replace(/\b\d{10,16}\b/g, "[شناسه عددی حذف شد]");
}

function lineAt(source, index) {
  return source.slice(0, index).split("\n").length;
}

function categoryFor(file) {
  if (/^docs\/sync-v3-/i.test(file)) return "sync_read_only";
  if (file.startsWith("docs/")) return "web_app";
  if (file.startsWith("app/")) return "android_shell";
  if (file.startsWith("supabase/")) return "backend";
  if (file.startsWith("scripts/")) return "automation";
  if (file.startsWith(".github/")) return "ci";
  if (file.startsWith("tests/")) return "tests";
  return "runtime";
}

function isProtectedPath(file) {
  return /^docs\/sync-v3-/i.test(file) ||
    /(?:firebase|auth|migration|installment|financial|customer|policy|claim)/i.test(file);
}

function addFinding(findings, file, source, index, severity, issue, recommendation, evidence) {
  findings.push({
    severity: severity,
    confidence: "medium",
    path: file,
    line: lineAt(source, index),
    protectedArea: isProtectedPath(file),
    issue: issue,
    evidence: redactSecrets(evidence).replace(/\s+/g, " ").slice(0, 160),
    recommendation: recommendation
  });
}

function scanStaticHtml(file, source, findings) {
  const markup = source.replace(/<script\b[\s\S]*?<\/script>/gi, "").replace(/<style\b[\s\S]*?<\/style>/gi, "");
  const seen = new Map();
  const regex = /\bid\s*=\s*(["'])([^"']+)\1/gi;
  let match;
  while ((match = regex.exec(markup))) {
    const id = match[2].trim();
    if (seen.has(id)) {
      addFinding(findings, file, markup, match.index, "medium",
        "احتمال شناسهٔ تکراری در HTML ثابت",
        "شناسهٔ عناصر ثابت را یکتا کنید و ارجاع‌های مربوط را با آن هماهنگ کنید.",
        "id=\"" + id.slice(0, 50) + "\"");
    } else {
      seen.set(id, match.index);
    }
  }
}

export function scanText(file, source) {
  const text = String(source || "");
  const findings = [];
  const isTestFixture = /^tests\//i.test(file);
  const checks = [
    { regex: /\beval\s*\(/g, severity: "high", issue: "الگوی اجرای رشته با eval", recommendation: "ورودی را به‌عنوان داده اعتبارسنجی کنید و اجرای رشتهٔ پویا را حذف کنید." },
    { regex: /\bnew\s+Function\s*\(/g, severity: "high", issue: "ساخت تابع اجرایی از رشته", recommendation: "از توابع ثابت و ورودی اعتبارسنجی‌شده استفاده کنید." },
    { regex: /\bdocument\.write\s*\(/g, severity: "low", issue: "استفاده از document.write", recommendation: "مطمئن شوید تمام داده‌های پویا پیش از درج در سند چاپی با escape امن شده‌اند؛ در فرصت مناسب درج DOM کنترل‌شده را جایگزین کنید." }
  ];
  // Security-pattern examples inside tests are intentional fixtures, not runnable app findings.
  if (!isTestFixture) {
    for (const check of checks) {
      check.regex.lastIndex = 0;
      let match;
      while ((match = check.regex.exec(text))) {
        addFinding(findings, file, text, match.index, check.severity, check.issue, check.recommendation, match[0]);
      }
    }
  }

  const secretRegex = /\b(?:sk-[A-Za-z0-9_-]{20,}|AIza[A-Za-z0-9_-]{25,}|sb_secret_[A-Za-z0-9_-]{20,})\b/g;
  let secret;
  while ((secret = secretRegex.exec(text))) {
    // Explicit test/mock/example credentials are placeholders, not leaked production secrets.
    if (/(?:mock|test|fake|dummy|sample|example|placeholder)/i.test(secret[0])) continue;
    addFinding(findings, file, text, secret.index, "high",
      "احتمال وجود کلید محرمانهٔ ثابت در کد",
      "مقدار را از کد خارج و فقط در مخزن امن اسرار سمت سرور نگه دارید.",
      "[مقدار محرمانه حذف شد]");
  }
  if (/\.html?$/i.test(file)) scanStaticHtml(file, text, findings);

  const signalPatterns = {
    mutationObservers: /\bnew\s+MutationObserver\s*\(/g,
    intervals: /\bsetInterval\s*\(/g,
    timeouts: /\bsetTimeout\s*\(/g,
    frameCallbacks: /\brequestAnimationFrame\s*\(/g,
    eventListeners: /\.addEventListener\s*\(/g,
    innerHtmlWrites: /\.innerHTML\s*=/g,
    networkCalls: /\bfetch\s*\(/g,
    chartAndCalculationReferences: /\b(?:chart|series|dataset|percent|commission|installment|total|sum|reduce)\b/gi
  };
  const signals = {};
  for (const [name, regex] of Object.entries(signalPatterns)) {
    regex.lastIndex = 0;
    signals[name] = (text.match(regex) || []).length;
  }
  return { findings: findings.slice(0, 30), signals: signals };
}
function getTrackedPaths(root) {
  const output = execFileSync("git", ["ls-files", "-z"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024
  });
  return output.split("\0").filter(Boolean).map((value) => value.replace(/\\/g, "/"))
    .filter(isSourcePath).sort();
}

function filePriority(file) {
  if (file === "docs/index.html") return 120;
  if (/^supabase\/functions\//.test(file)) return 115;
  if (/^docs\/(?:ai-|performance|pwa)/.test(file)) return 110;
  if (/^docs\/sync-v3-(?:core|engine|app|transport|storage|outbox)\.js$/.test(file)) return 105;
  if (/^app\/src\/main\//.test(file)) return 100;
  if (/^scripts\//.test(file)) return 90;
  if (/^\.github\/workflows\//.test(file)) return 85;
  if (/^supabase\/migrations\//.test(file)) return 80;
  if (/^tests\/(?:ai-center|mobile-performance|performance|sync-v3)/.test(file)) return 70;
  return file.startsWith("docs/") ? 65 : 50;
}

export function makeReviewContext(files, staticFindings, totals, commitSha) {
  const list = files.map((file) => file.path + " [" + file.category + "]").join("\n");
  const selected = files.filter((file) => !file.path.startsWith("tests/"))
    .sort((a, b) => filePriority(b.path) - filePriority(a.path) || a.path.localeCompare(b.path))
    .slice(0, 26);
  const groups = [
    {
      key: "performance",
      label: "عملکرد، اسکرول و چرخه رندر",
      regex: /\b(?:MutationObserver|requestAnimationFrame|setInterval|setTimeout|addEventListener|removeEventListener|innerHTML|scroll|render)\b/i
    },
    {
      key: "layout",
      label: "رابط، چیدمان و واکنش‌گرایی",
      regex: /@media|grid-template|display\s*:\s*(?:flex|grid)|overflow|position\s*:\s*(?:fixed|sticky)|z-index|safe-area|viewport|transform|direction\s*:\s*rtl/i
    },
    {
      key: "calculations",
      label: "نمودار، آمار و محاسبات",
      regex: /\b(?:chart|series|dataset|percent(?:age)?|commission|installment|premium|reduce\s*\(|Math\.(?:round|floor|ceil)|total|sum|average|calculate)\b/i
    },
    {
      key: "security",
      label: "امنیت، ورودی و حفاظت داده",
      regex: /\b(?:Authorization|Bearer|token|crypto|security definer|row level security|enable row level security|escape|esc\s*\(|document\.write|eval\s*\(|new Function)\b/i
    }
  ];
  const fragments = [];
  for (const file of selected) {
    const lines = file.content.split("\n");
    const chosen = [];
    const used = new Set();
    for (const group of groups) {
      let matchIndex = -1;
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].length >= 700 || !group.regex.test(lines[i])) continue;
        group.regex.lastIndex = 0;
        if (used.has(i)) continue;
        matchIndex = i;
        break;
      }
      group.regex.lastIndex = 0;
      if (matchIndex < 0) continue;
      const start = Math.max(0, matchIndex - 2);
      const end = Math.min(lines.length, matchIndex + 4);
      for (let i = start; i < end; i++) used.add(i);
      const excerpt = lines.slice(start, end).map((line, offset) =>
        (start + offset + 1) + ": " + redactSecrets(line).slice(0, 420)
      ).join("\n");
      chosen.push("گروه: " + group.label + "\n" + excerpt);
    }
    if (chosen.length) {
      fragments.push("FILE " + file.path + " [" + file.category + ", " + file.lines + " lines]\n" +
        chosen.join("\n...\n"));
    }
  }
  const signalLabels = [
    ["mutationObservers", "MutationObserver"],
    ["intervals", "setInterval"],
    ["timeouts", "setTimeout"],
    ["frameCallbacks", "requestAnimationFrame"],
    ["eventListeners", "addEventListener"],
    ["innerHtmlWrites", "innerHTML"],
    ["networkCalls", "fetch"],
    ["chartAndCalculationReferences", "واژه‌ها/نشانه‌های نمودار و محاسبه"]
  ];
  const signalSummary = signalLabels.map(([key, label]) =>
    label + "=" + String(Number(totals[key]) || 0)
  ).join(" · ");
  const report = [
    "بازبینی فقط‌خواندنی مخزن. منبع فقط فایل‌های کدنویسی ردیابی‌شده است؛ فایل‌های پشتیبان، داده‌های JSON، باینری‌ها و خروجی ساخت خوانده نشده‌اند.",
    "Commit: " + commitSha,
    "فهرست فایل‌های اسکن‌شده:\n" + list,
    "یافته‌های قطعی ایستا:\n" + JSON.stringify(staticFindings),
    "سیگنال‌های معماری و عملکرد (تعداد رخداد؛ به‌تنهایی اثبات‌کننده خطا نیستند):\n" + JSON.stringify(totals),
    "خلاصه شمارنده‌ها (تعداد رخداد، نه ارزیابی کیفیت): " + signalSummary,
    "نمونه‌های کد منتخب و دسته‌بندی‌شده برای بازبینی معنایی:\n" + fragments.join("\n\n")
  ];
  return report.join("\n\n").slice(0, MAX_CONTEXT_CHARS);
}

export function scanRepository(root = process.cwd(), commitSha = "local") {
  const paths = getTrackedPaths(root);
  const files = [];
  const findings = [];
  const totals = {
    mutationObservers: 0,
    intervals: 0,
    timeouts: 0,
    frameCallbacks: 0,
    eventListeners: 0,
    innerHtmlWrites: 0,
    networkCalls: 0,
    chartAndCalculationReferences: 0
  };
  const modules = {};
  let sourceBytes = 0;
  for (const file of paths) {
    const absolute = path.join(root, file);
    let stat;
    try {
      stat = fs.lstatSync(absolute);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_FILE_BYTES) continue;
    } catch {
      continue;
    }
    let source;
    try {
      source = fs.readFileSync(absolute, "utf8");
      if (source.includes("\u0000")) continue;
    } catch {
      continue;
    }
    sourceBytes += stat.size;
    const scanned = scanText(file, source);
    findings.push(...scanned.findings);
    for (const key of Object.keys(totals)) totals[key] += scanned.signals[key] || 0;
    const category = categoryFor(file);
    modules[category] = (modules[category] || 0) + 1;
    files.push({ path: file, category: category, bytes: stat.size, lines: source.split("\n").length, content: source });
  }
  const rank = { high: 3, medium: 2, low: 1 };
  const staticFindings = findings.sort((a, b) =>
    rank[b.severity] - rank[a.severity] || a.path.localeCompare(b.path) || a.line - b.line
  ).slice(0, 24);
  const fileManifest = files.map(({ path: filePath, category, bytes, lines }) =>
    ({ path: filePath, category: category, bytes: bytes, lines: lines })
  );
  const safeCommit = /^[0-9a-f]{40}$/i.test(String(commitSha)) ? String(commitSha).toLowerCase() : "local";
  const reviewContext = makeReviewContext(files, staticFindings, totals, safeCommit);
  return {
    schemaVersion: 1,
    mode: "read_only",
    commitSha: safeCommit,
    filesScanned: files.length,
    sourceBytes: sourceBytes,
    modules: modules,
    files: fileManifest.slice(0, 300),
    staticFindings: staticFindings,
    signals: totals,
    reviewContext: reviewContext
  };
}
