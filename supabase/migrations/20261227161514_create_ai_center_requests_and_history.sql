-- AI Center: private request queue, conversation history, audit timeline and atomic rate limiting.
-- All reads/writes are handled by the authenticated Edge Function; browser roles get no table access.

create table if not exists public.ai_center_requests (
  id uuid primary key default gen_random_uuid(),
  owner_uid text not null,
  title varchar(120) not null,
  status text not null default 'queued'
    check (status in ('queued','reviewing','awaiting_approval','approved','in_progress','testing','completed','failed','cancelled')),
  source_device text,
  app_version text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  latest_message_at timestamptz not null default now()
);

create index if not exists ai_center_requests_owner_updated_idx
  on public.ai_center_requests (owner_uid, updated_at desc);

create table if not exists public.ai_center_messages (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.ai_center_requests(id) on delete cascade,
  owner_uid text not null,
  role text not null check (role in ('user','assistant','system')),
  content varchar(1800) not null check (char_length(content) between 1 and 1800),
  created_at timestamptz not null default now()
);

create index if not exists ai_center_messages_request_created_idx
  on public.ai_center_messages (request_id, created_at asc);

create index if not exists ai_center_messages_owner_request_idx
  on public.ai_center_messages (owner_uid, request_id);

create table if not exists public.ai_center_events (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.ai_center_requests(id) on delete cascade,
  owner_uid text not null,
  kind text not null
    check (kind in ('request_created','message_added','status_changed','approval_requested','approved','release_published','agent_note')),
  status text,
  message varchar(600) not null,
  created_at timestamptz not null default now()
);

create index if not exists ai_center_events_request_created_idx
  on public.ai_center_events (request_id, created_at asc);

create table if not exists public.ai_center_rate_limits (
  id bigint generated always as identity primary key,
  owner_uid text not null,
  source_hash text not null,
  created_at timestamptz not null default now()
);

create index if not exists ai_center_rate_limits_owner_created_idx
  on public.ai_center_rate_limits (owner_uid, created_at desc);

alter table public.ai_center_requests enable row level security;
alter table public.ai_center_messages enable row level security;
alter table public.ai_center_events enable row level security;
alter table public.ai_center_rate_limits enable row level security;

revoke all on table public.ai_center_requests from anon, authenticated;
revoke all on table public.ai_center_messages from anon, authenticated;
revoke all on table public.ai_center_events from anon, authenticated;
revoke all on table public.ai_center_rate_limits from anon, authenticated;
grant select, insert, update, delete on table public.ai_center_requests to service_role;
grant select, insert, update, delete on table public.ai_center_messages to service_role;
grant select, insert, update, delete on table public.ai_center_events to service_role;
grant select, insert, update, delete on table public.ai_center_rate_limits to service_role;

revoke all on sequence public.ai_center_rate_limits_id_seq from anon, authenticated;
grant usage, select, update on sequence public.ai_center_rate_limits_id_seq to service_role;

create or replace function public.allow_ai_center_request(p_owner_uid text, p_source_hash text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  request_count integer;
begin
  if p_owner_uid is null or length(p_owner_uid) < 10 or p_source_hash is null or length(p_source_hash) <> 64 then
    return false;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_owner_uid, 0));
  delete from public.ai_center_rate_limits
  where created_at < pg_catalog.now() - interval '24 hours';
  select count(*) into request_count
  from public.ai_center_rate_limits
  where owner_uid = p_owner_uid and created_at >= pg_catalog.now() - interval '1 hour';
  if request_count >= 20 then return false; end if;
  insert into public.ai_center_rate_limits (owner_uid, source_hash)
  values (p_owner_uid, p_source_hash);
  return true;
end;
$$;

revoke all on function public.allow_ai_center_request(text, text) from public;
revoke all on function public.allow_ai_center_request(text, text) from anon, authenticated;
grant execute on function public.allow_ai_center_request(text, text) to service_role;
