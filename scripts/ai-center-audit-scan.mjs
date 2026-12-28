import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOTS = ["docs/", "app/", "scripts/", "supabase/", "tests/", ".github/"];
const EXTENSIONS = new Set([".html", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".java", ".kt", ".kts", ".gradle", ".xml", ".sql", ".yml", ".yaml", ".css", ".sh"]);
const EXCLUDED = /(^|\/)(?:backups?|node_modules|dist|build|coverage|\.git)(\/|$)|^docs\/(?:backups?|docs\/icons)(\/|$)/i;
const MAX_FILE_BYTES = 2_000_000;
const MAX_CONTEXT_CHARS = 64000;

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

function collectCodeWindows(file, rules, maxChars) {
  const lines = file.content.split("\n");
  const windows = [];
  const seen = new Set();
  for (const rule of rules) {
    const regex = rule.regex;
    regex.lastIndex = 0;
    let match;
    let accepted = 0;
    while ((match = regex.exec(file.content)) && accepted < rule.maxHits) {
      const line = lineAt(file.content, match.index) - 1;
      const start = Math.max(0, line - (rule.before ?? 3));
      const end = Math.min(lines.length, line + (rule.after ?? 5) + 1);
      const key = start + ":" + end;
      if (!seen.has(key)) {
        seen.add(key);
        windows.push({ start, end, label: rule.label });
      }
      accepted++;
      if (match[0].length === 0) regex.lastIndex++;
    }
    regex.lastIndex = 0;
  }
  windows.sort((a, b) => a.start - b.start);
  const merged = [];
  for (const item of windows) {
    const last = merged[merged.length - 1];
    if (last && item.start <= last.end + 2) {
      last.end = Math.max(last.end, item.end);
      last.labels.add(item.label);
    } else {
      merged.push({ start: item.start, end: item.end, labels: new Set([item.label]) });
    }
  }
  let output = "";
  for (const item of merged) {
    const block = "LINES " + (item.start + 1) + "-" + item.end +
      " [" + Array.from(item.labels).join("، ") + "]\n" +
      lines.slice(item.start, item.end).map((line, index) =>
        (item.start + index + 1) + ": " + redactSecrets(line).slice(0, 520)
      ).join("\n") + "\n";
    if (output.length + block.length > maxChars) break;
    output += block;
  }
  return output;
}

function buildReferenceIndex(files) {
  const names = [
    "render", "go", "nav", "decorateMoney", "bbNestedApply",
    "bbApplySettingsPanelEnhancements", "bbInvalidateRenderCaches",
    "pSettings", "pCustomers", "custResults", "drawDrawer",
    "refreshPanel", "recordRender", "BBPerfDiag"
  ];
  const output = [];
  for (const name of names) {
    const escaped = name.replace(/[.*+?^$|(){}[\]\\]/g, "\\$&");
    const definition = new RegExp("\\bfunction\\s+" + escaped + "\\s*\\(|\\b(?:var|let|const)\\s+" + escaped + "\\s*=", "g");
    const reference = new RegExp("\\b" + escaped + "\\b", "g");
    const hits = [];
    let definitions = 0;
    let references = 0;
    for (const file of files) {
      definition.lastIndex = 0;
      reference.lastIndex = 0;
      let match;
      while ((match = definition.exec(file.content))) definitions++;
      while ((match = reference.exec(file.content))) {
        references++;
        if (hits.length < 5) hits.push(file.path + ":" + lineAt(file.content, match.index));
      }
    }
    if (definitions || references) {
      output.push(name + ": definitions=" + definitions + " · textual references=" + references +
        (hits.length ? " · samples=" + hits.join(", ") : ""));
    }
  }
  return output.join("\n");
}

export function makeReviewContext(files, staticFindings, totals, commitSha) {
  const manifest = "تعداد کل فایل‌های کدنویسی اسکن‌شده: " + files.length +
    "\nنمونه مسیرها:\n" + files.slice(0, 100).map((file) => file.path + " [" + file.category + "]").join("\n");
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
  const prefix = [
    "بازبینی فقط‌خواندنی مخزن. فایل‌های کدنویسی ردیابی‌شده خوانده شده‌اند؛ فایل‌های داده، پشتیبان و باینری‌ها مستثنا هستند.",
    "Commit: " + commitSha,
    manifest,
    "یافته‌های قطعی ایستا:\n" + JSON.stringify(staticFindings),
    "سیگنال‌های معماری و عملکرد (تعداد رخداد؛ به‌تنهایی اثبات‌کننده خطا نیستند):\n" + JSON.stringify(totals),
    "خلاصه شمارنده‌ها (تعداد رخداد، نه ارزیابی کیفیت): " + signalSummary
  ].join("\n\n");
  const sections = [];
  const add = (title, body, cap) => {
    if (!body) return;
    const used = prefix.length + sections.join("\n\n").length + 2;
    const remaining = MAX_CONTEXT_CHARS - used - title.length - 8;
    if (remaining <= 0) return;
    sections.push(title + "\n" + body.slice(0, Math.min(cap, remaining)));
  };
  const byPath = new Map(files.map((file) => [file.path, file]));
  add("فهرست توابع کلیدی و ارجاع‌های متنی در سراسر مخزن (این فهرست call graph قطعی نیست)",
    buildReferenceIndex(files), 3_500);

  const mainHtml = byPath.get("docs/index.html");
  if (mainHtml) {
    add("FILE docs/index.html [" + mainHtml.category + ", " + mainHtml.lines + " lines] · ردیابی عمیق مسیرهای رندر و تعامل",
      collectCodeWindows(mainHtml, [
        { label: "تعریف render/go/nav و رندرهای جایگزین", regex: /\bfunction\s+(?:render|go|nav)\s*\(/g, maxHits: 10, before: 4, after: 10 },
        { label: "تعریف و فراخوانی decorateMoney و تزئینات تنظیمات", regex: /\b(?:decorateMoney|bbNestedApply|bbApplySettingsPanelEnhancements|bbInvalidateRenderCaches)\s*(?:=|\()/g, maxHits: 16, before: 3, after: 6 },
        { label: "wrapperها و بازنویسی تابع render", regex: /(?:var|let|const)\s+\w*(?:Render|render)\w*\s*=|render\s*=\s*function|window\.render\s*=/g, maxHits: 12, before: 4, after: 8 },
        { label: "چرخه‌های observer و timer و frame", regex: /\b(?:new\s+MutationObserver|requestAnimationFrame|setInterval|setTimeout)\s*\(/g, maxHits: 14, before: 3, after: 5 },
        { label: "بازسازی DOM و رویدادهای اسکرول", regex: /(?:innerHTML\s*=|addEventListener\s*\(\s*['"]scroll|scrollIntoView\s*\()/g, maxHits: 14, before: 3, after: 5 }
      ], 18_000), 18_000);
  }

  const diagnostics = byPath.get("docs/performance-diagnostics.js");
  if (diagnostics) {
    add("FILE docs/performance-diagnostics.js [" + diagnostics.category + ", " + diagnostics.lines + " lines] · ابزار پایش عملکرد و observerها",
      collectCodeWindows(diagnostics, [
        { label: "پنل و به‌روزرسانی آمار", regex: /\bfunction\s+(?:refreshPanel|summary|report|mountPanel)\s*\(/g, maxHits: 8, before: 4, after: 10 },
        { label: "شروع و توقف و ثبت رخداد", regex: /\bfunction\s+(?:record|start|stop|diagnosis)\s*\(/g, maxHits: 9, before: 4, after: 10 },
        { label: "observer و frame و long task", regex: /(?:new\s+MutationObserver|requestAnimationFrame|PerformanceObserver|setTimeout)\s*\(/g, maxHits: 10, before: 3, after: 6 },
        { label: "بازسازی محتوای پنل", regex: /(?:innerHTML\s*=|textContent\s*=|replaceChildren\s*\()/g, maxHits: 8, before: 3, after: 5 }
      ], 10_000), 10_000);
  }

  const testPaths = [
    "tests/mobile-performance.test.cjs",
    "tests/performance-diagnostics.test.cjs",
    "tests/performance-diagnostics-browser.cjs",
    "tests/customer-workspace-redesign.test.cjs",
    "tests/customer-dossier-release.test.cjs"
  ];
  for (const path of testPaths) {
    const file = byPath.get(path);
    if (!file) continue;
    add("FILE " + path + " [" + file.category + ", " + file.lines + " lines] · شواهد آزمون و قراردادهای رگرسیون",
      collectCodeWindows(file, [
        { label: "render/scroll/performance/settings", regex: /render|scroll|performance|MutationObserver|innerHTML|decorateMoney|settings/gi, maxHits: 8, before: 2, after: 3 }
      ], 1_800), 1_800);
  }

  for (const path of ["docs/ai-health-center.js", "docs/ai-center-settings.js"]) {
    const file = byPath.get(path);
    if (!file) continue;
    add("FILE " + path + " [" + file.category + ", " + file.lines + " lines] · مسیر اتصال دستیار/پنل",
      collectCodeWindows(file, [
        { label: "render و refresh و اتصال رویداد", regex: /\b(?:render|refresh|mount|diagnostic|addEventListener|BBPerfDiag)\b/g, maxHits: 8, before: 2, after: 4 },
        { label: "timer و observer", regex: /(?:MutationObserver|requestAnimationFrame|setInterval|setTimeout)\b/g, maxHits: 5, before: 2, after: 4 }
      ], 2_500), 2_500);
  }

  const extraFiles = files.filter((file) =>
    /^(?:scripts\/|supabase\/functions\/|\.github\/workflows\/)/.test(file.path) &&
    !testPaths.includes(file.path)
  ).sort((a, b) => filePriority(b.path) - filePriority(a.path)).slice(0, 5);
  for (const file of extraFiles) {
    add("FILE " + file.path + " [" + file.category + ", " + file.lines + " lines] · نمونه معماری و کنترل‌های ایمنی",
      collectCodeWindows(file, [
        { label: "performance/audit/test/permission controls", regex: /performance|audit|read_only|allowlist|protected|test|workflow|approval|OIDC/gi, maxHits: 4, before: 2, after: 3 }
      ], 900), 900);
  }
  const focusedPaths = new Set([
    "docs/index.html", "docs/performance-diagnostics.js",
    "docs/ai-health-center.js", "docs/ai-center-settings.js",
    "tests/mobile-performance.test.cjs", "tests/performance-diagnostics.test.cjs",
    "tests/performance-diagnostics-browser.cjs", "tests/customer-workspace-redesign.test.cjs",
    "tests/customer-dossier-release.test.cjs"
  ]);
  const generalFiles = files.filter((file) => !focusedPaths.has(file.path)).slice(0, 6);
  for (const file of generalFiles) {
    add("FILE " + file.path + " [" + file.category + ", " + file.lines + " lines] · نمونه دسته‌بندی عمومی",
      collectCodeWindows(file, [
        { label: "عملکرد، اسکرول و چرخه رندر", regex: /MutationObserver|requestAnimationFrame|setInterval|setTimeout|addEventListener|innerHTML|scroll|render/gi, maxHits: 1, before: 2, after: 3 },
        { label: "رابط، چیدمان و واکنش‌گرایی", regex: /@media|grid-template|display\s*:\s*(?:flex|grid)|overflow|position\s*:\s*(?:fixed|sticky)|viewport|direction\s*:\s*rtl/gi, maxHits: 1, before: 2, after: 3 },
        { label: "نمودار، آمار و محاسبات", regex: /chart|series|dataset|percent|commission|installment|total|sum|reduce\s*\(/gi, maxHits: 1, before: 2, after: 3 },
        { label: "امنیت، ورودی و حفاظت داده", regex: /Authorization|Bearer|token|crypto|security definer|row level security|escape|document\.write|eval\s*\(|new Function/gi, maxHits: 1, before: 2, after: 3 }
      ], 1_200), 1_200);
  }
  return (prefix + "\n\n" + sections.join("\n\n")).slice(0, MAX_CONTEXT_CHARS);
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
