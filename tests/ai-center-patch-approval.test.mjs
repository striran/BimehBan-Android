import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import {
  APPROVAL_PHRASE,
  createPatchManifest,
  computePatchSha256,
  validateApprovedManifest,
  applyChangesToSource,
} from "../scripts/ai-center-patch-approval.mjs";
import { validatePreviewChanges } from "../scripts/ai-center-agent-patch-preview.mjs";

const source = [
  "function injectCard() {",
  "  return true;",
  "}",
  "",
  "function keepExisting() {",
  "  return false;",
  "}",
  "",
].join("\n");
const change = {
  path: "docs/ai-center-settings.js",
  find: "function injectCard() {\n  return true;\n}",
  replace: "function injectCard() {\n  // harmless approval-gated test comment\n  return true;\n}",
  reason: "Add a non-functional description comment",
  expected_occurrences: 1,
};
const sha = (value) => createHash("sha256").update(value, "utf8").digest("hex");

function makeManifest(overrides = {}) {
  const base = {
    repository: "striran/BimehBan-Android",
    preview_run_id: "52566133500",
    preview_run_attempt: 1,
    source_branch: "integration/ai-center-approval-infrastructure-stage6-2026-12-29",
    base_commit_sha: "f".repeat(40),
    target_path: "docs/ai-center-settings.js",
    source_sha256: sha(source),
    risk: "high",
    action: "approval_required",
    changes: [{ ...change }],
  };
  return createPatchManifest({ ...base, ...overrides, changes: overrides.changes || base.changes });
}

function validate(manifest, overrides = {}) {
  return validateApprovedManifest({
    manifest,
    expectedPatchSha256: manifest.patch_sha256,
    expectedPreviewRunId: "52566133500",
    approvalPhrase: APPROVAL_PHRASE,
    actor: "striran",
    repositoryOwner: "striran",
    repository: "striran/BimehBan-Android",
    currentCommitSha: "f".repeat(40),
    sourceText: source,
    validateChanges: validatePreviewChanges,
    ...overrides,
  });
}

test("manifest binds repository, workflow run, base commit, source hash, and exact patch bytes", () => {
  const manifest = makeManifest();
  assert.match(manifest.patch_sha256, /^[0-9a-f]{64}$/);
  assert.equal(computePatchSha256(manifest), manifest.patch_sha256);
  const approved = validate(manifest);
  assert.equal(approved.targetPath, "docs/ai-center-settings.js");
  assert.match(approved.backupBranch, /^backup\//);
  assert.match(approved.testBranch, /^test\//);
  assert.equal(approved.backupBranch.includes("main"), false);
});

test("manifest hash changes when patch content or base identity changes", () => {
  const original = makeManifest();
  const changedText = makeManifest({
    changes: [{ ...change, replace: change.replace.replace("true", "false") }],
  });
  const changedBase = makeManifest({ base_commit_sha: "a".repeat(40) });
  assert.notEqual(original.patch_sha256, changedText.patch_sha256);
  assert.notEqual(original.patch_sha256, changedBase.patch_sha256);
});

test("owner approval must match exact phrase and authenticated repository owner", () => {
  const manifest = makeManifest();
  assert.throws(() => validate(manifest, { approvalPhrase: "yes" }), /approval phrase/);
  assert.throws(() => validate(manifest, { actor: "another-user" }), /repository owner/);
  assert.throws(() => validate(manifest, { repositoryOwner: "another-user" }), /repository owner/);
});

test("rejects altered hash, wrong run identity, stale main commit, and changed source", () => {
  const manifest = makeManifest();
  assert.throws(() => validate(manifest, { expectedPatchSha256: "0".repeat(64) }), /SHA-256/);
  assert.throws(() => validate(manifest, { expectedPreviewRunId: "52566133501" }), /workflow run identity/);
  assert.throws(() => validate(manifest, { currentCommitSha: "a".repeat(40) }), /stale/);
  assert.throws(() => validate(manifest, { sourceText: source + "// changed\n" }), /differs/);
});

test("rejects manifests from an unapproved branch, repository, or path", () => {
  const wrongBranch = makeManifest({ source_branch: "main" });
  assert.throws(() => validate(wrongBranch), /approved test workflow branch/);
  const wrongRepo = makeManifest({ repository: "someone/else" });
  assert.throws(() => validate(wrongRepo), /repository or schema/);
  const wrongPath = makeManifest({ target_path: "docs/index.html" });
  assert.throws(() => validate(wrongPath), /allowlist/);
});

test("applies only exact unique whole-line anchors in memory", () => {
  const output = applyChangesToSource(source, [change]);
  assert.ok(output.includes("// harmless approval-gated test comment"));
  assert.ok(source.includes("return true;"));
  assert.ok(!source.includes("harmless approval-gated test comment"));
});

test("rejects duplicate, partial-line, or overlapping patch anchors", () => {
  const duplicate = source + source;
  assert.throws(() => applyChangesToSource(duplicate, [change]), /exactly once/);
  const partial = { ...change, find: "function injectCard() {\n  return true;" };
  assert.throws(() => applyChangesToSource(source.replace("  return true;", "  return true; extra;"), [partial]), /complete source lines/);
  const overlap = [
    change,
    { ...change, find: "  return true;", replace: "  return false;" },
  ];
  assert.throws(() => applyChangesToSource(source, overlap), /exactly once|overlap/);
});

test("caps manifest schema and disallows unexpected fields", () => {
  const manifest = { ...makeManifest(), extra: "untrusted" };
  assert.throws(() => validate(manifest), /unexpected fields/);
});


const testRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const applyRunnerSource = fs.readFileSync(path.join(testRoot, "scripts/ai-center-agent-patch-apply.mjs"), "utf8");
const applyWorkflowSource = fs.readFileSync(path.join(testRoot, ".github/workflows/ai-center-patch-apply-test.yml"), "utf8");

test("apply runner verifies owner identity, workflow provenance, and explicit patch approval", () => {
  for (const token of [
    'process.env.GITHUB_ACTOR !== "striran"',
    'process.env.GITHUB_REPOSITORY_OWNER !== "striran"',
    'process.env.PATCH_APPROVAL_PHRASE !== APPROVAL_PHRASE',
    'run.conclusion !== "success"',
    'run.path !== ".github/workflows/ai-center-patch-preview-test.yml"',
    'run.head_branch !== "integration/ai-center-approval-infrastructure-stage6-2026-12-29"',
    'run.run_attempt !== manifest.preview_run_attempt',
  ]) assert.ok(applyRunnerSource.includes(token), "missing apply guard: " + token);
});

test("remote backup is verified before source mutation; test branch is pushed only after all tests", () => {
  const backupPush = applyRunnerSource.indexOf('git(["push", "--force-with-lease=refs/heads/" + backupBranch + ":", "origin",');
  const backupVerify = applyRunnerSource.indexOf('if (verifiedBackupSha !== baseCommit)');
  const sourceWrite = applyRunnerSource.indexOf('fs.writeFileSync(absoluteTarget, updatedSource');
  const testRun = applyRunnerSource.indexOf('run("node", ["--test", "tests/ai-center-agent.test.cjs"');
  const testPush = applyRunnerSource.indexOf('git(["push", "--force-with-lease=refs/heads/" + testBranch + ":", "origin",');
  assert.ok(backupPush >= 0 && backupVerify > backupPush && sourceWrite > backupVerify);
  assert.ok(testRun >= 0 && testPush > testRun);
  assert.ok(applyRunnerSource.includes('git(["checkout", "-b", testBranch, baseCommit])'));
  assert.ok(applyRunnerSource.includes('--force-with-lease=refs/heads/" + backupBranch + ":"'));
  assert.ok(applyRunnerSource.includes('--force-with-lease=refs/heads/" + testBranch + ":"'));
  assert.ok(!applyRunnerSource.includes('refs/heads/main'));
});

test("apply workflow requires manual dispatch, exact prior artifact, owner-only runtime checks, and uploads a report", () => {
  assert.ok(applyWorkflowSource.includes("workflow_dispatch:"));
  assert.ok(applyWorkflowSource.includes("if: github.actor == 'striran'"));
  const applyAgentRefs = applyWorkflowSource.split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("ref: "))
    .map((line) => line.slice("ref: ".length).trim())
    .filter((value) => /^[0-9a-f]{40}$/i.test(value));
  assert.equal(applyAgentRefs.length, 1, "apply workflow must use exactly one immutable agent SHA");
  assert.ok(applyWorkflowSource.includes("actions: read"));
  assert.ok(applyWorkflowSource.includes("contents: write"));
  assert.ok(applyWorkflowSource.includes("actions/download-artifact@v4"));
  assert.ok(applyWorkflowSource.includes("ai-center-patch-preview-report"));
  assert.ok(applyWorkflowSource.includes("patch_sha256"));
  assert.ok(applyWorkflowSource.includes("approval_phrase"));
  assert.ok(applyWorkflowSource.includes("ai-center-patch-apply-report"));
  const targetCheckout = applyWorkflowSource.split("Checkout current production source as read-only base")[1]?.split("Setup Node.js")[0] || "";
  assert.ok(targetCheckout.includes("persist-credentials: false"));
  assert.ok(!targetCheckout.includes("persist-credentials: true"));
  assert.ok(!applyWorkflowSource.includes("pull-requests: write"));
});


test("git, syntax and regression child processes never inherit GitHub or Supabase credentials", () => {
  const helperStart = applyRunnerSource.indexOf("function sanitizedChildEnv() {");
  const gitStart = applyRunnerSource.indexOf("function git(args, options = {}) {");
  const runStart = applyRunnerSource.indexOf("function run(command, args, cwd, label) {");
  const writeReportStart = applyRunnerSource.indexOf("function writeReport", runStart);
  assert.ok(helperStart >= 0 && gitStart > helperStart && runStart > gitStart && writeReportStart > runStart,
    "credential sanitizer, git runner and test runner must remain explicit");

  const helperSource = applyRunnerSource.slice(helperStart, gitStart);
  const gitSource = applyRunnerSource.slice(gitStart, runStart);
  const runSource = applyRunnerSource.slice(runStart, writeReportStart);
  assert.ok(helperSource.includes("const childEnv = { ...process.env };"));
  assert.ok(helperSource.includes("delete childEnv[name];"));
  assert.ok(gitSource.includes("const childEnv = sanitizedChildEnv();"));
  assert.ok(gitSource.includes("if (options.authenticated === true)"));
  assert.ok(gitSource.includes('process.env.GH_TOKEN || ""'));
  assert.ok(gitSource.includes('childEnv.GIT_CONFIG_COUNT = "1"'));
  assert.ok(gitSource.includes('childEnv.GIT_CONFIG_KEY_0 = "http.https://github.com/.extraheader"'));
  assert.ok(gitSource.includes('childEnv.GIT_CONFIG_VALUE_0 = "AUTHORIZATION: basic " + basic'));
  assert.ok(gitSource.includes("env: childEnv,"));
  assert.ok(runSource.includes("env: sanitizedChildEnv(),"));
  assert.equal((applyRunnerSource.match(/\\{ authenticated: true \\}/g) || []).length, 2,
    "only the backup and test-branch pushes may receive one-shot authentication");
  assert.ok(!runSource.includes("authenticated: true"));

  for (const credential of [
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
    assert.ok(helperSource.includes('"' + credential + '"'), "missing child-process credential scrub: " + credential);
  }
});
