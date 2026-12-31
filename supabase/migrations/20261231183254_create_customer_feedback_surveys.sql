-- Customer feedback surveys, invitations, responses, preferences, cases and audit history.
-- Tables are reachable only through the server-side Edge Function; no anon/authenticated policies are created.

create table if not exists public.customer_feedback_campaigns (
  id uuid primary key default gen_random_uuid(),
  owner_uid text not null,
  name text not null,
  status text not null default 'draft' check (status in ('draft','active','paused','completed','archived')),
  message_template text not null,
  survey_title text not null,
  survey_intro text not null default '',
  questions jsonb not null default '[]'::jsonb,
  target_filters jsonb not null default '{}'::jsonb,
  provider_snapshot text not null default 'unconfigured',
  total_target integer not null default 0 check (total_target >= 0),
  eligible_target integer not null default 0 check (eligible_target >= 0),
  excluded_no_consent integer not null default 0 check (excluded_no_consent >= 0),
  excluded_no_mobile integer not null default 0 check (excluded_no_mobile >= 0),
  reminder_after_hours integer not null default 72 check (reminder_after_hours between 0 and 8760),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.customer_feedback_invitations (
  id uuid primary key default gen_random_uuid(),
  owner_uid text not null,
  campaign_id uuid not null references public.customer_feedback_campaigns(id) on delete cascade,
  customer_id text not null,
  customer_name text not null default '',
  phone_e164 text not null default '',
  policy_id text,
  policy_type_id text,
  policy_type_name text not null default '',
  insurer text not null default '',
  send_status text not null default 'queued' check (send_status in ('queued','sent','delivered','failed','skipped')),
  response_status text not null default 'pending' check (response_status in ('pending','completed')),
  provider text not null default 'unconfigured',
  provider_message_id text,
  provider_pack_id text,
  provider_delivery_state integer,
  attempt_count integer not null default 0 check (attempt_count >= 0),
  last_error text not null default '',
  sent_at timestamptz,
  delivered_at timestamptz,
  responded_at timestamptz,
  last_reminder_at timestamptz,
  is_test boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint customer_feedback_invitations_campaign_id_customer_id_key unique (campaign_id, customer_id)
);

create table if not exists public.customer_feedback_invitation_tokens (
  id uuid primary key default gen_random_uuid(),
  invitation_id uuid not null references public.customer_feedback_invitations(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  used_at timestamptz
);

create table if not exists public.customer_feedback_responses (
  id uuid primary key default gen_random_uuid(),
  owner_uid text not null,
  campaign_id uuid not null references public.customer_feedback_campaigns(id) on delete cascade,
  invitation_id uuid not null unique references public.customer_feedback_invitations(id) on delete cascade,
  overall_rating smallint not null check (overall_rating between 1 and 5),
  consultation_rating smallint check (consultation_rating between 1 and 5),
  followup_rating smallint check (followup_rating between 1 and 5),
  nps_score smallint check (nps_score between 0 and 10),
  comment text not null default '' check (char_length(comment) <= 2000),
  answers jsonb not null default '{}'::jsonb,
  is_test boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.customer_feedback_cases (
  id uuid primary key default gen_random_uuid(),
  owner_uid text not null,
  campaign_id uuid not null references public.customer_feedback_campaigns(id) on delete cascade,
  invitation_id uuid not null unique references public.customer_feedback_invitations(id) on delete cascade,
  response_id uuid references public.customer_feedback_responses(id) on delete set null,
  priority text not null default 'normal' check (priority in ('low','normal','high','urgent')),
  category text not null default 'general',
  status text not null default 'open' check (status in ('open','in_progress','resolved','closed')),
  assigned_to text not null default '',
  internal_notes text not null default '' check (char_length(internal_notes) <= 5000),
  due_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz
);

create table if not exists public.customer_feedback_sms_preferences (
  owner_uid text not null,
  customer_id text not null,
  customer_name text not null default '',
  phone_e164 text not null default '',
  consent_status text not null default 'unknown' check (consent_status in ('unknown','opted_in','opted_out')),
  consent_source text not null default '',
  consent_note text not null default '',
  consent_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (owner_uid, customer_id)
);

create table if not exists public.customer_feedback_audit (
  id bigint generated always as identity primary key,
  owner_uid text not null,
  campaign_id uuid references public.customer_feedback_campaigns(id) on delete set null,
  invitation_id uuid references public.customer_feedback_invitations(id) on delete set null,
  event_type text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists customer_feedback_audit_owner_created_idx
  on public.customer_feedback_audit (owner_uid, created_at desc);
create index if not exists customer_feedback_campaigns_owner_created_idx
  on public.customer_feedback_campaigns (owner_uid, created_at desc);
create index if not exists customer_feedback_cases_owner_status_idx
  on public.customer_feedback_cases (owner_uid, status, created_at desc);
create index if not exists customer_feedback_tokens_expiry_idx
  on public.customer_feedback_invitation_tokens (expires_at);
create index if not exists customer_feedback_invitations_customer_idx
  on public.customer_feedback_invitations (owner_uid, customer_id);
create index if not exists customer_feedback_invitations_owner_campaign_idx
  on public.customer_feedback_invitations (owner_uid, campaign_id, created_at desc);
create index if not exists customer_feedback_invitations_status_idx
  on public.customer_feedback_invitations (owner_uid, send_status, response_status);
create index if not exists customer_feedback_responses_campaign_idx
  on public.customer_feedback_responses (owner_uid, campaign_id, created_at desc);
create index if not exists customer_feedback_responses_owner_created_idx
  on public.customer_feedback_responses (owner_uid, created_at desc);
create index if not exists customer_feedback_preferences_owner_status_idx
  on public.customer_feedback_sms_preferences (owner_uid, consent_status, customer_id);

alter table public.customer_feedback_campaigns enable row level security;
alter table public.customer_feedback_invitations enable row level security;
alter table public.customer_feedback_invitation_tokens enable row level security;
alter table public.customer_feedback_responses enable row level security;
alter table public.customer_feedback_cases enable row level security;
alter table public.customer_feedback_sms_preferences enable row level security;
alter table public.customer_feedback_audit enable row level security;

revoke all on table public.customer_feedback_campaigns from anon, authenticated;
revoke all on table public.customer_feedback_invitations from anon, authenticated;
revoke all on table public.customer_feedback_invitation_tokens from anon, authenticated;
revoke all on table public.customer_feedback_responses from anon, authenticated;
revoke all on table public.customer_feedback_cases from anon, authenticated;
revoke all on table public.customer_feedback_sms_preferences from anon, authenticated;
revoke all on table public.customer_feedback_audit from anon, authenticated;

grant all on table public.customer_feedback_campaigns to service_role;
grant all on table public.customer_feedback_invitations to service_role;
grant all on table public.customer_feedback_invitation_tokens to service_role;
grant all on table public.customer_feedback_responses to service_role;
grant all on table public.customer_feedback_cases to service_role;
grant all on table public.customer_feedback_sms_preferences to service_role;
grant all on table public.customer_feedback_audit to service_role;
grant usage, select on sequence public.customer_feedback_audit_id_seq to service_role;
