-- SIM-backed SMS gateway for Customer Voice.
-- Additive only: no existing customer, policy, sync, or feedback rows are modified.

create table if not exists public.customer_feedback_sms_gateways (
  owner_uid text primary key,
  token_hash text not null unique,
  active boolean not null default true,
  device_label text not null default 'android',
  last_seen_at timestamptz,
  network_state text not null default 'unknown',
  sim_state text not null default 'unknown',
  sms_permission boolean not null default false,
  last_error text not null default '',
  paired_at timestamptz not null default now(),
  last_test_sent_at timestamptz,
  test_confirmed_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.customer_feedback_sms_gateways
  add column if not exists last_test_sent_at timestamptz,
  add column if not exists test_confirmed_at timestamptz;

create table if not exists public.customer_feedback_sms_pair_codes (
  id uuid primary key default gen_random_uuid(),
  owner_uid text not null,
  code_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  attempts integer not null default 0 check (attempts >= 0),
  created_at timestamptz not null default now()
);

create index if not exists customer_feedback_sms_pair_codes_owner_created_idx
  on public.customer_feedback_sms_pair_codes (owner_uid, created_at desc);

create table if not exists public.customer_feedback_sms_jobs (
  id uuid primary key default gen_random_uuid(),
  owner_uid text not null,
  campaign_id uuid references public.customer_feedback_campaigns(id) on delete cascade,
  invitation_id uuid references public.customer_feedback_invitations(id) on delete cascade,
  idempotency_key text not null unique,
  phone_e164 text not null,
  message_body text not null check (char_length(message_body) between 1 and 1200),
  is_gateway_test boolean not null default false,
  status text not null default 'queued'
    check (status in ('queued','claimed','sent','failed','cancelled')),
  attempts integer not null default 0 check (attempts >= 0),
  claim_token text,
  claim_expires_at timestamptz,
  submitted_at timestamptz,
  last_error text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists customer_feedback_sms_jobs_queue_idx
  on public.customer_feedback_sms_jobs (owner_uid, status, created_at);

create index if not exists customer_feedback_sms_jobs_invitation_idx
  on public.customer_feedback_sms_jobs (invitation_id, created_at desc);

alter table public.customer_feedback_sms_gateways enable row level security;
alter table public.customer_feedback_sms_pair_codes enable row level security;
alter table public.customer_feedback_sms_jobs enable row level security;

revoke all on table public.customer_feedback_sms_gateways from anon, authenticated;
revoke all on table public.customer_feedback_sms_pair_codes from anon, authenticated;
revoke all on table public.customer_feedback_sms_jobs from anon, authenticated;

grant all on table public.customer_feedback_sms_gateways to service_role;
grant all on table public.customer_feedback_sms_pair_codes to service_role;
grant all on table public.customer_feedback_sms_jobs to service_role;

create or replace function public.customer_feedback_claim_sms_jobs(
  p_owner_uid text,
  p_limit integer default 5,
  p_gateway_test_only boolean default false
)
returns setof public.customer_feedback_sms_jobs
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  -- Expired claims are failed, never silently re-queued: this avoids duplicate SMS
  -- when a handset sent a message but lost its acknowledgement.
  with expired as (
    update public.customer_feedback_sms_jobs
       set status = 'failed',
           last_error = 'gateway_ack_missing_manual_review',
           claim_token = null,
           claim_expires_at = null,
           updated_at = now()
     where owner_uid = p_owner_uid
       and status = 'claimed'
       and claim_expires_at < now()
    returning invitation_id
  )
  update public.customer_feedback_invitations i
     set send_status = 'failed',
         last_error = 'gateway_ack_missing_manual_review',
         updated_at = now()
    from expired e
   where i.id = e.invitation_id;

  return query
  with picked as (
    select j.id
      from public.customer_feedback_sms_jobs j
     where j.owner_uid = p_owner_uid
       and j.status = 'queued'
       and (not p_gateway_test_only or j.is_gateway_test)
     order by j.created_at
     for update skip locked
     limit greatest(1, least(coalesce(p_limit, 5), 10))
  )
  update public.customer_feedback_sms_jobs j
     set status = 'claimed',
         claim_token = gen_random_uuid()::text,
         claim_expires_at = now() + interval '3 minutes',
         attempts = j.attempts + 1,
         updated_at = now()
    from picked
   where j.id = picked.id
  returning j.*;
end;
$$;

revoke all on function public.customer_feedback_claim_sms_jobs(text, integer, boolean) from public, anon, authenticated;
grant execute on function public.customer_feedback_claim_sms_jobs(text, integer, boolean) to service_role;
