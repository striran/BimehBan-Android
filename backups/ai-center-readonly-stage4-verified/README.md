# AI Center read-only sandbox stage 4 – verified snapshot

- Date: 2026-12-29
- Test branch: `test/ai-center-agent-readonly-sandbox-stage4-2026-12-29`
- Workflow run #1: `52562767181` (30/30 tests; first read-only AI loop).
- Workflow run #2: `52563478659` (30/30 tests; deterministic source-evidence cross-check enabled).
- Read-only target main commit: `f479c86cfb684cdd320ed125b4b21b1a8509efeb`.
- AI test processor: `ai-center-processor-test` v8, active.
- Final script blob SHA: `e796798d06b9bfb01343a25a9ba4532289358dcf`.
- Workflow blob SHA: `5925fa031b99693fd54c6955008536ef0c8952e7`.
- The workflow has contents:read only, checks out main with persist-credentials:false, and sends redacted excerpts to the isolated test processor.
- Runtime asserted: database_access=false; code_execution_enabled=false; project_writes_enabled=false.
- Deterministic source cross-checks: OIDC signature/claims verified; patch controls verified with limits; write permissions matched to backup/branch/draft PR/dispatch behavior; event history found; explicit rate limiter and replay cache not found by source scan.
- Production function SHA256 snapshots re-read and unchanged:
  - ai-center-processor: v11, 73e38f7a8e9db1d1564d9e3c3270c1d057c39a85846b1bb40305d1d2af05388f
  - ai-center-agent: v15, e1d4c760a29294d399545a96ed52f4b56bc7c1c68641fb75575c0d918c4f67dc
  - ai-center-processor-test: v8, 17bcffbc75e132791b94aee02ae5b9c297c6b953a20d9d396d12bfe5c04749c1
  - ai-center-agent-test: v5, 188b0a525719c042a12af9255dec9ec0686a3a25aa063958526c0c82ecc0f97c
- No production function, app source, real customer/policy data or Firebase Sync v3 was changed.
