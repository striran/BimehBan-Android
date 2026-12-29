import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { applyChangesToSource, validateApprovedManifest } from "./ai-center-patch-approval.mjs";
import { validatePreviewChanges } from "./ai-center-agent-patch-preview.mjs";

const AGENT_ROOT = process.cwd();
const TARGET_ROOT = path.resolve(process.env.TARGET_REPO_DIR || "../target");
const MANIFEST_PATH = path.resolve(process.env.PATCH_MANIFEST_PATH || "approved-preview/ai-center-patch-preview.json");
const REPORT_PATH = path.join(AGENT_ROOT, "ai-center-patch-apply-report.md");
const APPROVAL_PHRASE = "I APPROVE THIS EXACT PATCH FOR TEST BRANCH ONLY";
const EXPECTED_REPOSITORY = "striran/BimehBan-Android";

function sanitizedChildEnv() {
  const childEnv = { ...process.env };
  // GitHub/Supabase credentials and exact approval inputs stay in the trusted parent process.
  for (const name of [
    "GH_TOKEN",
    "GITHUB_TOKEN",
    "SUPABASE_SERVICE_ROLE_KEY",
    "SUPABASE_SECRET_KEY",
    "SUPABASE_PUBLISHABLE_KEY",
    "AI_CENTER_TEST_RUNNER_KEY",
    "PATCH_APPROVAL_PHRASE",
    "PATCH_APPROVED_SHA256",
    "PATCH_PREVIEW_RUN_ID",
    "GIT_CONFIG_COUNT",
    "GIT_CONFIG_KEY_0",
    "GIT_CONFIG_VALUE_0",
    "GIT_CONFIG_PARAMETERS",
  ]) {
    delete childEnv[name];
  }
  return childEnv;
}

function git(args, options = {}) {
  const childEnv = sanitizedChildEnv();
  if (options.authenticated === true) {
    const token = process.env.GH_TOKEN || "";
    if (!token) throw new Error("GitHub write token is unavailable for the approved test-branch push");
    const basic = Buffer.from("x-access-token:" + token, "utf8").toString("base64");
    // Inject the short-lived credential only into this single git process.
    childEnv.GIT_CONFIG_COUNT = "1";
    childEnv.GIT_CONFIG_KEY_0 = "http.https://github.com/.extraheader";
    childEnv.GIT_CONFIG_VALUE_0 = "AUTHORIZATION: basic " + basic;
  }
  return execFileSync("git", ["-C", TARGET_ROOT, ...args], {
    env: childEnv,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: options.timeout || 60_000,
    maxBuffer: 8 * 1024 * 1024,
  }).trim();
}

function run(command, args, cwd, label) {
  console.log("Running " + label + "...");
  const output = execFileSync(command, args, {
    cwd,
    env: sanitizedChildEnv(),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 180_000,
    maxBuffer: 12 * 1024 * 1024,
  });
  if (output.trim()) console.log(output.trim());
  console.log("PASS: " + label);
  return output;
}

function writeReport(lines) {
  fs.writeFileSync(REPORT_PATH, lines.join("\n") + "\n", "utf8");
}

function remoteBranchSha(ref) {
  const output = git(["ls-remote", "--heads", "origin", ref]);
  if (!output) return "";
  return output.split(/\s+/)[0] || "";
}

async function verifyPreviewWorkflowRun(previewRunId, manifest) {
  if (!/^\d{1,20}$/.test(String(previewRunId))) {
    throw new Error("Preview run ID must contain only digits");
  }
  const token = process.env.GH_TOKEN || "";
  if (!token) throw new Error("GitHub read token is unavailable for preview-run verification");
  const url = "https://api.github.com/repos/" + EXPECTED_REPOSITORY +
    "/actions/runs/" + encodeURIComponent(String(previewRunId));
  const response = await fetch(url, {
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: "Bearer " + token,
      "X-GitHub-Api-Version": "2022-11-28",
    },
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  const raw = await response.text();
  let run = null;
  try { run = raw ? JSON.parse(raw) : null; } catch {}
  if (!response.ok || !run || run.id !== Number(previewRunId)) {
    throw new Error("The referenced preview workflow run could not be verified");
  }
  if (run.status !== "completed" || run.conclusion !== "success" ||
      run.path !== ".github/workflows/ai-center-patch-preview-test.yml" ||
      run.head_branch !== "integration/ai-center-approval-infrastructure-stage6-2026-12-29" ||
      run.head_repository?.full_name !== EXPECTED_REPOSITORY ||
      run.run_attempt !== manifest.preview_run_attempt) {
    throw new Error("The referenced artifact did not come from a successful approved patch-preview workflow run");
  }
}

async function main() {
  let backupBranch = "";
  let testBranch = "";
  let baseCommit = "";
  let patchHash = "";
  let targetPath = "";
  let backupVerified = false;
  let pushedTestBranch = false;

  try {
    if (process.env.GITHUB_REPOSITORY !== EXPECTED_REPOSITORY) {
      throw new Error("Unexpected repository; refusing patch application");
    }
    if (process.env.GITHUB_ACTOR !== "striran" ||
        process.env.GITHUB_REPOSITORY_OWNER !== "striran") {
      throw new Error("Only the repository owner striran may approve and run this workflow");
    }
    if (process.env.PATCH_APPROVAL_PHRASE !== APPROVAL_PHRASE) {
      throw new Error("The explicit patch-approval phrase is missing or incorrect");
    }
    if (!fs.existsSync(MANIFEST_PATH)) throw new Error("Structured preview manifest was not downloaded");
    if (!fs.existsSync(path.join(TARGET_ROOT, ".git"))) throw new Error("Main source checkout is unavailable");

    const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
    await verifyPreviewWorkflowRun(process.env.PATCH_PREVIEW_RUN_ID, manifest);
    const status = git(["status", "--porcelain"]);
    if (status) throw new Error("Target main checkout is not clean; refusing to continue");
    const currentBranch = git(["branch", "--show-current"]);
    if (currentBranch !== "main") throw new Error("Target checkout must be the main branch");
    const origin = git(["remote", "get-url", "origin"]);
    if (!/github\.com[:/]striran\/BimehBan-Android(?:\.git)?$/i.test(origin)) {
      throw new Error("Target remote is not the expected BimehBan repository");
    }

    baseCommit = git(["rev-parse", "HEAD"]);
    if (!/^[0-9a-f]{40}$/i.test(baseCommit)) throw new Error("Main source commit SHA is invalid");
    targetPath = String(manifest.target_path || "");
    const absoluteTarget = path.resolve(TARGET_ROOT, targetPath);
    if (!absoluteTarget.startsWith(TARGET_ROOT + path.sep)) {
      throw new Error("Target path escapes the checked-out repository");
    }
    if (!fs.existsSync(absoluteTarget)) throw new Error("Preview target file does not exist on main");
    const originalSource = fs.readFileSync(absoluteTarget, "utf8");

    const approved = validateApprovedManifest({
      manifest,
      expectedPatchSha256: process.env.PATCH_APPROVED_SHA256,
      expectedPreviewRunId: process.env.PATCH_PREVIEW_RUN_ID,
      approvalPhrase: process.env.PATCH_APPROVAL_PHRASE,
      actor: process.env.GITHUB_ACTOR,
      repositoryOwner: process.env.GITHUB_REPOSITORY_OWNER,
      repository: process.env.GITHUB_REPOSITORY,
      currentCommitSha: baseCommit,
      sourceText: originalSource,
      validateChanges: validatePreviewChanges,
    });
    patchHash = approved.patchSha256;
    backupBranch = approved.backupBranch;
    testBranch = approved.testBranch;

    if (remoteBranchSha("refs/heads/" + backupBranch)) {
      throw new Error("A backup branch for this exact Patch already exists; duplicate application is blocked");
    }
    if (remoteBranchSha("refs/heads/" + testBranch)) {
      throw new Error("A test branch for this exact Patch already exists; duplicate application is blocked");
    }

    // Create and verify a remote backup at the exact reviewed main commit before touching source.
    git(["push", "--force-with-lease=refs/heads/" + backupBranch + ":", "origin",
      baseCommit + ":refs/heads/" + backupBranch], { authenticated: true });
    const verifiedBackupSha = remoteBranchSha("refs/heads/" + backupBranch);
    if (verifiedBackupSha !== baseCommit) {
      throw new Error("Remote backup branch could not be verified against the exact base commit");
    }
    backupVerified = true;
    console.log("Verified backup branch: " + backupBranch + " @ " + verifiedBackupSha);

    // All subsequent source edits happen only on a new, deterministic test branch.
    git(["checkout", "-b", testBranch, baseCommit]);
    const updatedSource = applyChangesToSource(originalSource, approved.changes);
    const stat = fs.statSync(absoluteTarget);
    fs.writeFileSync(absoluteTarget, updatedSource, { encoding: "utf8", mode: stat.mode });

    const changedPaths = git(["diff", "--name-only"]).split("\n").filter(Boolean);
    if (changedPaths.length !== 1 || changedPaths[0] !== targetPath) {
      throw new Error("Patch changed a file outside the single approved target path");
    }
    git(["diff", "--check"]);

    run("node", ["--check", absoluteTarget], TARGET_ROOT, "target JavaScript syntax check");
    run("node", ["--test", "tests/ai-center-agent.test.cjs", "tests/ai-center-audit.test.cjs",
      "tests/ai-center-settings.test.cjs", "tests/ai-center-findings.test.cjs"],
      TARGET_ROOT, "30 existing AI Center regression tests");
    run("node", ["--test", "tests/ai-center-agent-patch-preview.test.mjs",
      "tests/ai-center-patch-approval.test.mjs"],
      AGENT_ROOT, "patch preview and owner-approval guard tests");

    git(["config", "user.name", "github-actions[bot]"]);
    git(["config", "user.email", "41898282+github-actions[bot]@users.noreply.github.com"]);
    git(["add", "--", targetPath]);
    git(["commit", "-m", "Apply owner-approved AI Center patch " + patchHash.slice(0, 12)]);
    const testCommit = git(["rev-parse", "HEAD"]);
    git(["push", "--force-with-lease=refs/heads/" + testBranch + ":", "origin",
      "HEAD:refs/heads/" + testBranch], { authenticated: true });
    const verifiedTestSha = remoteBranchSha("refs/heads/" + testBranch);
    if (!testCommit || verifiedTestSha !== testCommit) {
      throw new Error("Test branch push could not be verified against the tested commit");
    }
    pushedTestBranch = true;

    writeReport([
      "# گزارش اجرای Patch با تأیید مالک",
      "",
      "- نتیجه: **موفق؛ فقط شاخهٔ آزمایشی ساخته شد**",
      "- شناسهٔ اجرای پیش‌نمایش: " + approved.previewRunId,
      "- SHA-256 Patch: `" + patchHash + "`",
      "- Commit مبنا: `" + baseCommit + "`",
      "- فایل مجاز: `" + targetPath + "`",
      "- بکاپ تأییدشده: `" + backupBranch + "`",
      "- شاخهٔ آزمایشی: `" + testBranch + "`",
      "- Commit شاخهٔ آزمایشی: `" + testCommit + "`",
      "",
      "## آزمون‌ها",
      "",
      "- بررسی syntax فایل هدف: موفق",
      "- ۳۰ آزمون رگرسیون موجود AI Center: موفق",
      "- آزمون‌های پیش‌نمایش و گیت تأیید: موفق",
      "- بررسی `git diff --check` و محدودیت تک‌فایل: موفق",
      "",
      "## مرزهای اجرا",
      "",
      "- فقط شاخهٔ بکاپ و شاخهٔ آزمایشی در GitHub ایجاد شدند.",
      "- شاخهٔ `main` تغییر نکرد.",
      "- هیچ Pull Request، merge یا انتشار خودکاری انجام نشد.",
      "- هیچ Edge Function، پایگاه داده، دادهٔ مشتری یا Firebase Sync v3 تغییر نکرد.",
      "- تأیید و انتشار به مرحلهٔ جداگانه نیاز دارند.",
      "",
    ]);
    console.log("Patch applied and tested on isolated branch: " + testBranch);
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown error";
    writeReport([
      "# گزارش اجرای Patch با تأیید مالک",
      "",
      "- نتیجه: **متوقف شد؛ Patch به‌صورت کامل منتشر نشد**",
      "- دلیل: " + message.replace(/[\r\n]/g, " ").slice(0, 500),
      "- Commit مبنا: " + (baseCommit || "ثبت نشد"),
      "- SHA-256 Patch: " + (patchHash || "تأیید نشد"),
      "- بکاپ تأییدشده: " + (backupVerified ? backupBranch : "ایجاد/تأیید نشد"),
      "- شاخهٔ آزمایشی: " + (pushedTestBranch ? testBranch : "به GitHub ارسال نشد"),
      "- فایل هدف: " + (targetPath || "تأیید نشد"),
      "",
      "شاخهٔ main و نسخهٔ منتشرشده مستقیماً هدف این workflow نیستند.",
      "",
    ]);
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error("AI Center approved patch application failed:", error instanceof Error ? error.message : "unknown error");
    process.exitCode = 1;
  });
}
