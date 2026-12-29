import { createHash } from "node:crypto";

export const APPROVAL_PHRASE = "I APPROVE THIS EXACT PATCH FOR TEST BRANCH ONLY";
export const EXPECTED_REPOSITORY = "striran/BimehBan-Android";
export const EXPECTED_PREVIEW_BRANCH = "integration/ai-center-approval-infrastructure-stage6-2026-12-29";
export const ALLOWED_PATCH_PATHS = new Set([
  "docs/ai-health-center.js",
  "docs/ai-center-settings.js",
  "docs/performance-diagnostics.js",
]);

function sha256(value) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function manifestPayload(manifest) {
  return {
    schema_version: manifest.schema_version,
    repository: manifest.repository,
    preview_run_id: String(manifest.preview_run_id),
    preview_run_attempt: manifest.preview_run_attempt,
    source_branch: manifest.source_branch,
    base_commit_sha: manifest.base_commit_sha,
    target_path: manifest.target_path,
    source_sha256: manifest.source_sha256,
    risk: manifest.risk,
    action: manifest.action,
    changes: manifest.changes,
  };
}

export function computePatchSha256(manifest) {
  return sha256(JSON.stringify(manifestPayload(manifest)));
}

export function createPatchManifest(input) {
  const manifest = {
    schema_version: 1,
    repository: String(input.repository || ""),
    preview_run_id: String(input.preview_run_id || ""),
    preview_run_attempt: Number(input.preview_run_attempt),
    source_branch: String(input.source_branch || ""),
    base_commit_sha: String(input.base_commit_sha || ""),
    target_path: String(input.target_path || ""),
    source_sha256: String(input.source_sha256 || ""),
    risk: String(input.risk || ""),
    action: String(input.action || ""),
    changes: Array.isArray(input.changes) ? input.changes : [],
  };
  return { ...manifest, patch_sha256: computePatchSha256(manifest) };
}

export function validateApprovedManifest({
  manifest,
  expectedPatchSha256,
  expectedPreviewRunId,
  approvalPhrase,
  actor,
  repositoryOwner,
  repository,
  currentCommitSha,
  sourceText,
  validateChanges,
}) {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw new Error("Approved preview manifest is missing or invalid");
  }
  const exactKeys = [
    "schema_version", "repository", "preview_run_id", "preview_run_attempt",
    "source_branch", "base_commit_sha", "target_path", "source_sha256",
    "risk", "action", "changes", "patch_sha256",
  ].sort();
  if (Object.keys(manifest).sort().join("|") !== exactKeys.join("|")) {
    throw new Error("Preview manifest contains missing or unexpected fields");
  }
  if (manifest.schema_version !== 1 || manifest.repository !== EXPECTED_REPOSITORY ||
      repository !== EXPECTED_REPOSITORY) {
    throw new Error("Preview manifest repository or schema is not trusted");
  }
  if (!/^\d{1,20}$/.test(String(manifest.preview_run_id)) ||
      String(manifest.preview_run_id) !== String(expectedPreviewRunId) ||
      !Number.isInteger(manifest.preview_run_attempt) || manifest.preview_run_attempt < 1) {
    throw new Error("Preview workflow run identity is invalid");
  }
  if (manifest.source_branch !== EXPECTED_PREVIEW_BRANCH) {
    throw new Error("Preview was not created by the approved test workflow branch");
  }
  if (actor !== repositoryOwner || repositoryOwner !== "striran") {
    throw new Error("Only the repository owner may approve a patch application");
  }
  if (approvalPhrase !== APPROVAL_PHRASE) {
    throw new Error("The explicit patch-approval phrase does not match");
  }
  if (!/^[0-9a-f]{40}$/i.test(manifest.base_commit_sha) ||
      currentCommitSha !== manifest.base_commit_sha) {
    throw new Error("Preview is stale: the main-branch base commit has changed");
  }
  if (!ALLOWED_PATCH_PATHS.has(manifest.target_path)) {
    throw new Error("Preview target path is not on the patch-apply allowlist");
  }
  if (!/^[0-9a-f]{64}$/.test(manifest.source_sha256) ||
      sha256(sourceText) !== manifest.source_sha256) {
    throw new Error("Target source file differs from the exact previewed source");
  }
  if (!Array.isArray(manifest.changes) || manifest.changes.length < 1 ||
      manifest.changes.length > 4 || manifest.risk !== "high" ||
      manifest.action !== "approval_required") {
    throw new Error("Only a non-empty, high-risk, approval-gated preview can enter this workflow");
  }
  const calculatedHash = computePatchSha256(manifest);
  if (!/^[0-9a-f]{64}$/.test(String(manifest.patch_sha256)) ||
      calculatedHash !== manifest.patch_sha256 ||
      String(expectedPatchSha256).toLowerCase() !== calculatedHash) {
    throw new Error("Patch SHA-256 does not match the preview artifact and owner input");
  }
  if (typeof validateChanges !== "function") {
    throw new Error("Patch safety validator is unavailable");
  }
  validateChanges(
    { changes: manifest.changes, risk: manifest.risk, action: manifest.action },
    manifest.target_path,
    sourceText,
  );
  return {
    patchSha256: calculatedHash,
    previewRunId: String(manifest.preview_run_id),
    baseCommitSha: manifest.base_commit_sha,
    targetPath: manifest.target_path,
    changes: manifest.changes,
    backupBranch: "backup/ai-center-patch-apply-" + calculatedHash.slice(0, 12),
    testBranch: "test/ai-center-patch-apply-" + calculatedHash.slice(0, 12),
  };
}

export function applyChangesToSource(sourceText, changes) {
  if (typeof sourceText !== "string" || !Array.isArray(changes) || changes.length < 1) {
    throw new Error("Source or patch change list is invalid");
  }
  const located = changes.map((change) => {
    const index = sourceText.indexOf(change.find);
    if (index < 0 || sourceText.indexOf(change.find, index + change.find.length) >= 0) {
      throw new Error("Patch anchor must occur exactly once before application");
    }
    const after = index + change.find.length;
    if ((index > 0 && sourceText[index - 1] !== "\n") ||
        (after < sourceText.length && sourceText[after] !== "\n")) {
      throw new Error("Patch anchor must start and end on complete source lines");
    }
    return { index, end: after, find: change.find, replace: change.replace };
  }).sort((a, b) => a.index - b.index);

  for (let i = 1; i < located.length; i++) {
    if (located[i].index < located[i - 1].end) {
      throw new Error("Patch anchors overlap; refusing ambiguous application");
    }
  }
  let output = sourceText;
  for (const change of [...located].reverse()) {
    output = output.slice(0, change.index) + change.replace + output.slice(change.end);
  }
  return output;
}
