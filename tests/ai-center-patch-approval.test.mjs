import test from "node:test";
import assert from "node:assert/strict";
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
    source_branch: "test/ai-center-agent-patch-preview-stage4-2026-12-29",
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
