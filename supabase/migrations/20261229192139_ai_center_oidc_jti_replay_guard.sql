-- One-time use guard for signed GitHub Actions OIDC tokens accepted by the AI Center agent.
-- Stores only a SHA-256 digest of the JWT jti claim; the raw JWT and raw jti are never persisted.

-- Keep the replay ledger outside the schemas exposed by Supabase's Data API.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to service_role;

create table if not exists private.ai_center_oidc_jti_uses (
  jti_hash text primary key
    check (jti_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  repository text not null,
  workflow_ref text not null,
  event_name text not null,
  used_at timestamptz not null default pg_catalog.now()
);

create index if not exists ai_center_oidc_jti_uses_expires_idx
  on private.ai_center_oidc_jti_uses (expires_at);

alter table private.ai_center_oidc_jti_uses enable row level security;

-- The Edge Function reaches this table only through the guarded RPC.
-- The invoker role receives only INSERT/DELETE; direct SELECT remains denied.
revoke all on table private.ai_center_oidc_jti_uses from public, anon, authenticated, service_role;
grant insert, delete on table private.ai_center_oidc_jti_uses to service_role;
-- Deletion is filtered by expiry; grant read access to that one column only.
grant select (expires_at, jti_hash) on table private.ai_center_oidc_jti_uses to service_role;

comment on table private.ai_center_oidc_jti_uses is
  'Private one-time-use ledger for GitHub Actions OIDC jti hashes accepted by the AI Center agent. Contains no raw tokens.';

create or replace function public.consume_ai_center_oidc_jti(
  p_jti_hash text,
  p_expires_at timestamptz,
  p_repository text,
  p_workflow_ref text,
  p_event_name text
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  inserted_count integer;
  v_now timestamptz := pg_catalog.now();
begin
  if p_jti_hash is null or p_jti_hash !~ '^[0-9a-f]{64}$'
     or p_expires_at is null
     or p_repository is distinct from 'striran/BimehBan-Android'
     or p_workflow_ref is null
     or p_event_name is null then
    return false;
  end if;

  if not (
    (p_workflow_ref = 'striran/BimehBan-Android/.github/workflows/ai-center-agent.yml@refs/heads/main'
      and p_event_name in ('schedule', 'workflow_dispatch'))
    or
    (p_workflow_ref = 'striran/BimehBan-Android/.github/workflows/ai-center-agent-ci.yml@refs/heads/main'
      and p_event_name = 'workflow_run')
    or
    (p_workflow_ref = 'striran/BimehBan-Android/.github/workflows/ai-center-audit.yml@refs/heads/main'
      and p_event_name in ('schedule', 'workflow_dispatch', 'push'))
  ) then
    return false;
  end if;

  -- GitHub Actions OIDC tokens are short-lived. Reject stale or unusually long
  -- expirations even if a caller reaches this function with a valid-looking hash.
  if p_expires_at <= v_now
     or p_expires_at > v_now + interval '15 minutes' then
    return false;
  end if;

  -- Keep expired digests briefly for diagnostics, then prune them safely.
  delete from private.ai_center_oidc_jti_uses
  where expires_at < v_now - interval '24 hours';

  -- The primary key is the atomic replay gate: concurrent requests using the
  -- same token digest can insert at most one row.
  insert into private.ai_center_oidc_jti_uses (
    jti_hash,
    expires_at,
    repository,
    workflow_ref,
    event_name
  )
  values (
    p_jti_hash,
    p_expires_at,
    p_repository,
    p_workflow_ref,
    p_event_name
  )
  on conflict (jti_hash) do nothing;

  get diagnostics inserted_count = row_count;
  return inserted_count = 1;
end;
$$;

revoke all on function public.consume_ai_center_oidc_jti(text, timestamptz, text, text, text) from public;
revoke all on function public.consume_ai_center_oidc_jti(text, timestamptz, text, text, text) from anon, authenticated;
grant execute on function public.consume_ai_center_oidc_jti(text, timestamptz, text, text, text) to service_role;

comment on function public.consume_ai_center_oidc_jti(text, timestamptz, text, text, text) is
  'Atomically consumes a SHA-256 hash of one signed GitHub Actions OIDC jti; duplicate or invalid token use returns false.';
