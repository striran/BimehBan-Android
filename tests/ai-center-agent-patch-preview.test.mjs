import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ALLOWED_PATCH_PATHS,
  validatePreviewChanges,
  renderUnifiedDiff,
} from "../scripts/ai-center-agent-patch-preview.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const functionSource = fs.readFileSync(
  path.join(root, "supabase/functions/ai-center-patch-preview-test/index.ts"),
  "utf8"
);
const runnerSource = fs.readFileSync(
  path.join(root, "scripts/ai-center-agent-patch-preview.mjs"),
  "utf8"
);
const readonlyRunnerSource = fs.readFileSync(
  path.join(root, "scripts/ai-center-agent-readonly.mjs"),
  "utf8"
);
const workflowSource = fs.readFileSync(
  path.join(root, ".github/workflows/ai-center-patch-preview-test.yml"),
  "utf8"
);
const readonlyWorkflowSource = fs.readFileSync(
  path.join(root, ".github/workflows/ai-center-agent-readonly.yml"),
  "utf8"
);

function makePreview(changes) {
  return {
    summary: "پیشنهاد آزمایشی",
    risk: changes.length ? "high" : "low",
    action: changes.length ? "approval_required" : "no_change",
    changes,
    tests: ["node --check docs/ai-center-settings.js"],
    warnings: [],
  };
}

test("patch-preview endpoint only accepts the dedicated preview mode and allowlisted request fields", () => {
  assert.ok(functionSource.includes('const ALLOWED_REQUEST_FIELDS = new Set(["mode", "messages"])'));
  assert.ok(functionSource.includes('if (body.mode !== "patch_preview")'));
  assert.ok(functionSource.includes('"docs/ai-health-center.js"'));
  assert.ok(functionSource.includes('"docs/ai-center-settings.js"'));
  assert.ok(functionSource.includes('"docs/performance-diagnostics.js"'));
  assert.ok(functionSource.includes("if (!TEST_RUNNER_KEY)"));
  assert.ok(functionSource.includes("constantTimeEqual(suppliedTestRunnerKey, TEST_RUNNER_KEY)"));
});

test("preview endpoint has no database, filesystem, branch, PR, or execution path", () => {
  for (const token of ["PROJECT_URL", "SERVICE_KEY", "async function rest(", "Deno.Command", "Deno.writeTextFile", "createPullRequest"]) {
    assert.ok(!functionSource.includes(token), "unexpected privileged capability: " + token);
  }
  assert.ok(functionSource.includes("database_access: false"));
  assert.ok(functionSource.includes("code_execution_enabled: false"));
  assert.ok(functionSource.includes("project_writes_enabled: false"));
  assert.ok(functionSource.includes("patch_applied: false"));
  assert.ok(functionSource.includes("branch_created: false"));
  assert.ok(functionSource.includes("pull_request_created: false"));
});

test("server-side validator caps patches and requires high risk plus approval for every non-empty proposal", () => {
  assert.ok(functionSource.includes("value.changes.length > 4"));
  assert.ok(functionSource.includes('value.action !== "approval_required" || value.risk !== "high"'));
  assert.ok(functionSource.includes("change.expected_occurrences !== 1"));
  assert.ok(functionSource.includes("patch_preview_path_not_allowed"));
  assert.ok(functionSource.includes("patch_preview_protected_code_blocked"));
});

test("client-side validator accepts only an exact, unique whole-line anchor in the selected file", () => {
  const source = "function sample() {\n  return true;\n}\n";
  const find = "function sample() {\n  return true;\n}";
  const change = {
    path: "docs/ai-center-settings.js",
    find,
    replace: "function sample() {\n  // توضیح بی‌اثر\n  return true;\n}",
    reason: "افزودن توضیح",
    expected_occurrences: 1,
  };
  const preview = makePreview([change]);
  assert.equal(validatePreviewChanges(preview, change.path, source).length, 1);
});

test("client-side validator rejects duplicate or partial-line anchors", () => {
  const duplicateSource = "function sample() {\n  return true;\n}\n\nfunction sample() {\n  return true;\n}\n";
  const find = "function sample() {\n  return true;\n}";
  const change = {
    path: "docs/ai-center-settings.js",
    find,
    replace: "function sample() {\n  return false;\n}",
    reason: "test",
    expected_occurrences: 1,
  };
  assert.throws(() => validatePreviewChanges(makePreview([change]), change.path, duplicateSource), /exactly once/);
  const partial = { ...change, find: "function sample() {\n  return true;" };
  const partialSource = "function sample() {\n  return true; trailing;\n}\n";
  assert.throws(() => validatePreviewChanges(makePreview([partial]), change.path, partialSource), /complete source lines/);
});

test("client-side validator rejects paths outside the allowlist and protected synchronization anchors", () => {
  assert.equal(ALLOWED_PATCH_PATHS.has("docs/index.html"), false);
  const badPath = {
    path: "docs/index.html",
    find: "function sample() {\n  return true;\n}",
    replace: "function sample() {\n  return false;\n}",
    reason: "test",
    expected_occurrences: 1,
  };
  assert.throws(() => validatePreviewChanges(makePreview([badPath]), badPath.path, badPath.find + "\n"));
  const protectedChange = {
    path: "docs/ai-center-settings.js",
    find: "const sync-v3-marker = true;",
    replace: "const sync-v3-marker = false;",
    reason: "test",
    expected_occurrences: 1,
  };
  assert.throws(() => validatePreviewChanges(makePreview([protectedChange]), protectedChange.path, protectedChange.find + "\n"), /protected/);
});

test("unified diff is rendered in memory without applying or writing the patch", () => {
  const source = "function sample() {\n  return true;\n}\n";
  const change = {
    path: "docs/ai-center-settings.js",
    find: "function sample() {\n  return true;\n}",
    replace: "function sample() {\n  // توضیح بی‌اثر\n  return true;\n}",
    reason: "توضیح",
    expected_occurrences: 1,
  };
  const diff = renderUnifiedDiff(change.path, source, change);
  assert.match(diff, /^--- a\/docs\/ai-center-settings\.js/m);
  assert.match(diff, /^\+\+\+ b\/docs\/ai-center-settings\.js/m);
  assert.ok(diff.includes("+  // توضیح بی‌اثر"));
  assert.ok(source.includes("return true;"));
  assert.ok(!source.includes("توضیح بی‌اثر"));
  assert.ok(!runnerSource.includes('git", ["push'));
  assert.ok(!runnerSource.includes("writeFileSync(sourcePath"));
});

test("workflow is read-only and writes only the report artifact", () => {
  assert.ok(workflowSource.includes("contents: read"));
  assert.ok(workflowSource.includes("if: github.actor == 'striran'"));
  const pinnedAgentSha = (source, label) => {
    const refs = source.split("\n")
      .map((line) => line.trim())
      .filter((line) => line.startsWith("ref: "))
      .map((line) => line.slice("ref: ".length).trim())
      .filter((value) => /^[0-9a-f]{40}$/i.test(value));
    assert.equal(refs.length, 1, label + " must contain exactly one immutable 40-character agent SHA");
    return refs[0];
  };
  assert.equal(
    pinnedAgentSha(workflowSource, "patch-preview workflow"),
    pinnedAgentSha(readonlyWorkflowSource, "read-only workflow"),
    "read-only and preview workflows must use the same pinned agent revision",
  );
  assert.ok(readonlyWorkflowSource.includes("if: github.actor == 'striran'"));

  assert.ok(!workflowSource.includes("contents: write"));
  assert.ok(!workflowSource.includes("pull-requests: write"));
  assert.ok(workflowSource.includes("persist-credentials: false"));
  assert.ok(workflowSource.includes("ref: main"));
  assert.ok(workflowSource.includes("actions/upload-artifact@v4"));
  assert.ok(workflowSource.includes("SUPABASE_PUBLISHABLE_KEY"));
  assert.ok(!workflowSource.includes("SUPABASE_SERVICE_ROLE_KEY"));
  assert.ok(readonlyWorkflowSource.includes("SUPABASE_PUBLISHABLE_KEY"));
  assert.ok(!readonlyWorkflowSource.includes("SUPABASE_SERVICE_ROLE_KEY"));
  for (const source of [runnerSource, readonlyRunnerSource]) {
    assert.ok(source.includes("process.env.SUPABASE_PUBLISHABLE_KEY"));
    assert.ok(!source.includes("SUPABASE_SERVICE_ROLE_KEY"));
    assert.ok(source.includes("apikey: apiKey"));
  }
  assert.ok(workflowSource.includes("AI_CENTER_TEST_RUNNER_KEY"));
  assert.ok(readonlyWorkflowSource.includes("AI_CENTER_TEST_RUNNER_KEY"));
  assert.ok(workflowSource.includes("PATCH_PREVIEW_SOURCE_BRANCH"));
  assert.ok(workflowSource.includes("ai-center-patch-preview.json"));
  assert.ok(runnerSource.includes("createPatchManifest"));
  assert.ok(runnerSource.includes("source_sha256"));
  assert.ok(runnerSource.includes("manifest.patch_sha256"));
});

test("report wording distinguishes executed safety tests from non-executed generated patches", () => {
  assert.ok(runnerSource.includes("هیچ کد تولیدشده یا Patch اجرا نشد؛ فقط کنترل‌ها و آزمون‌های محافظتی اجرا شدند."));
  assert.ok(!runnerSource.includes("- هیچ کدی اجرا نشد."));
});
