#!/usr/bin/env bash
set -euo pipefail

export PGHOST="${PGHOST:-localhost}"
export PGPORT="${PGPORT:-5432}"
export PGUSER="${PGUSER:-postgres}"
export PGPASSWORD="${PGPASSWORD:-postgres}"
export PGDATABASE="${PGDATABASE:-postgres}"

psql -X -q -v ON_ERROR_STOP=1 <<'SQL'
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'service_role') THEN
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
  ELSE
    ALTER ROLE service_role BYPASSRLS;
  END IF;
END
$$;
GRANT USAGE ON SCHEMA public TO service_role, anon, authenticated;
SQL

psql -X -q -v ON_ERROR_STOP=1 -f supabase/migrations/20261229192139_ai_center_oidc_jti_replay_guard.sql

call_rpc() {
  local digest="$1"
  local expiry="$2"
  local workflow="$3"
  local event="$4"
  psql -X -qAt -v ON_ERROR_STOP=1 -c "SET ROLE service_role; SELECT public.consume_ai_center_oidc_jti('${digest}', ${expiry}, 'striran/BimehBan-Android', '${workflow}', '${event}');"
}

agent_workflow="striran/BimehBan-Android/.github/workflows/ai-center-agent.yml@refs/heads/main"

first="$(call_rpc "$(printf 'a%.0s' {1..64})" "pg_catalog.now() + interval '5 minutes'" "$agent_workflow" "schedule")"
second="$(call_rpc "$(printf 'a%.0s' {1..64})" "pg_catalog.now() + interval '5 minutes'" "$agent_workflow" "schedule")"
[[ "$first" == "t" ]]
[[ "$second" == "f" ]]

expired="$(call_rpc "$(printf 'c%.0s' {1..64})" "pg_catalog.now() - interval '1 minute'" "$agent_workflow" "schedule")"
too_long="$(call_rpc "$(printf 'd%.0s' {1..64})" "pg_catalog.now() + interval '16 minutes'" "$agent_workflow" "schedule")"
wrong_workflow="$(call_rpc "$(printf 'e%.0s' {1..64})" "pg_catalog.now() + interval '5 minutes'" "attacker/repo/.github/workflows/unknown.yml@refs/heads/main" "schedule")"
[[ "$expired" == "f" ]]
[[ "$too_long" == "f" ]]
[[ "$wrong_workflow" == "f" ]]
null_scope="$(psql -X -qAt -v ON_ERROR_STOP=1 -c "SET ROLE service_role; SELECT public.consume_ai_center_oidc_jti('$(printf 'g%.0s' {1..64})', pg_catalog.now() + interval '5 minutes', 'striran/BimehBan-Android', null, null);")"
[[ "$null_scope" == "f" ]]

tmpdir="$(mktemp -d)"
trap 'rm -rf "$tmpdir"' EXIT
concurrent_digest="$(printf 'b%.0s' {1..64})"
pids=()
for i in $(seq 1 16); do
  psql -X -qAt -v ON_ERROR_STOP=1 -c "SET ROLE service_role; SELECT public.consume_ai_center_oidc_jti('$concurrent_digest', pg_catalog.now() + interval '5 minutes', 'striran/BimehBan-Android', '$agent_workflow', 'schedule');" > "$tmpdir/$i.out" &
  pids+=("$!")
done
for pid in "${pids[@]}"; do
  wait "$pid"
done
cat "$tmpdir"/*.out > "$tmpdir/concurrent-results.txt"

true_count="$(awk '$1 == "t" {n++} END {print n+0}' "$tmpdir/concurrent-results.txt")"
false_count="$(awk '$1 == "f" {n++} END {print n+0}' "$tmpdir/concurrent-results.txt")"
[[ "$true_count" == "1" ]]
[[ "$false_count" == "15" ]]

if psql -X -qAt -v ON_ERROR_STOP=1 -c "SET ROLE service_role; SELECT repository FROM private.ai_center_oidc_jti_uses LIMIT 1;" >"$tmpdir/table-access.txt" 2>&1; then
  echo "ERROR: service_role unexpectedly has direct access to workflow metadata" >&2
  exit 1
fi

column_grants="$(psql -X -qAt -v ON_ERROR_STOP=1 -c "SELECT has_column_privilege('service_role', 'private.ai_center_oidc_jti_uses', 'expires_at', 'SELECT') AND has_column_privilege('service_role', 'private.ai_center_oidc_jti_uses', 'jti_hash', 'SELECT') AND NOT has_column_privilege('service_role', 'private.ai_center_oidc_jti_uses', 'repository', 'SELECT') AND NOT has_column_privilege('service_role', 'private.ai_center_oidc_jti_uses', 'workflow_ref', 'SELECT') AND NOT has_column_privilege('service_role', 'private.ai_center_oidc_jti_uses', 'event_name', 'SELECT');")"
[[ "$column_grants" == "t" ]]

if psql -X -qAt -v ON_ERROR_STOP=1 -c "SET ROLE anon; SELECT public.consume_ai_center_oidc_jti(repeat('f',64), pg_catalog.now() + interval '5 minutes', 'striran/BimehBan-Android', '$agent_workflow', 'schedule');" >"$tmpdir/anon-access.txt" 2>&1; then
  echo "ERROR: anon unexpectedly has RPC execute permission" >&2
  exit 1
fi

echo "OIDC replay PostgreSQL tests passed:"
echo "- first use accepted; same-token reuse rejected"
echo "- expired and >15-minute expiry values rejected"
echo "- non-allowlisted workflow rejected"
echo "- 16 simultaneous requests produced exactly 1 accepted use and 15 rejections"
echo "- service_role can read only expiry metadata and the replay-key digest; workflow metadata stays unreadable"
echo "- anon cannot execute the replay RPC"
