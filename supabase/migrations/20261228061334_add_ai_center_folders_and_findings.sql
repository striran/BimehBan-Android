create table public.ai_center_folders (
  id uuid primary key default gen_random_uuid(),
  owner_uid text not null,
  name varchar(80) not null check (char_length(btrim(name)) between 2 and 80),
  kind text not null default 'custom' check (kind in ('system','custom')),
  color text not null default 'teal' check (color in ('teal','blue','violet','amber','slate')),
  sort_order integer not null default 100 check (sort_order between 0 and 10000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ai_center_folders_owner_id_unique unique (owner_uid, id)
);

create unique index ai_center_folders_owner_name_unique
  on public.ai_center_folders (owner_uid, lower(name));

alter table public.ai_center_requests
  add column folder_id uuid,
  add column request_type text not null default 'general'
    check (request_type in ('general','audit','performance','repair'));

alter table public.ai_center_requests
  add constraint ai_center_requests_owner_id_unique unique (owner_uid, id),
  add constraint ai_center_requests_owner_folder_fk
    foreign key (owner_uid, folder_id)
    references public.ai_center_folders (owner_uid, id)
    on update restrict on delete restrict;

create index ai_center_requests_owner_folder_updated_idx
  on public.ai_center_requests (owner_uid, folder_id, updated_at desc);

create index ai_center_requests_owner_type_updated_idx
  on public.ai_center_requests (owner_uid, request_type, updated_at desc);

create table public.ai_center_findings (
  id uuid primary key default gen_random_uuid(),
  owner_uid text not null,
  request_id uuid not null,
  severity text not null check (severity in ('high','medium','low')),
  confidence text not null check (confidence in ('high','medium','low')),
  file_path varchar(220) not null,
  line_number integer not null check (line_number >= 0),
  protected_area boolean not null default false,
  issue varchar(180) not null,
  evidence varchar(260) not null,
  recommendation varchar(260) not null,
  status text not null default 'detected'
    check (status in ('detected','deferred','repair_requested','in_progress','testing','completed','failed','archived')),
  repair_request_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ai_center_findings_request_owner_fk
    foreign key (owner_uid, request_id)
    references public.ai_center_requests (owner_uid, id)
    on update restrict on delete restrict,
  constraint ai_center_findings_repair_owner_fk
    foreign key (owner_uid, repair_request_id)
    references public.ai_center_requests (owner_uid, id)
    on update restrict on delete restrict,
  constraint ai_center_findings_request_source_unique
    unique (request_id, file_path, line_number, issue)
);

create index ai_center_findings_owner_status_updated_idx
  on public.ai_center_findings (owner_uid, status, updated_at desc);

create index ai_center_findings_owner_request_idx
  on public.ai_center_findings (owner_uid, request_id);

create index ai_center_findings_owner_repair_request_idx
  on public.ai_center_findings (owner_uid, repair_request_id);

alter table public.ai_center_folders enable row level security;
alter table public.ai_center_findings enable row level security;

revoke all on table public.ai_center_folders from public, anon, authenticated;
revoke all on table public.ai_center_findings from public, anon, authenticated;
grant select, insert, update, delete on table public.ai_center_folders to service_role;
grant select, insert, update, delete on table public.ai_center_findings to service_role;

create or replace function public.create_ai_center_request_v2(
  p_owner_uid text,
  p_title text,
  p_content text,
  p_source_device text,
  p_app_version text,
  p_folder_id uuid,
  p_request_type text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  request_row public.ai_center_requests%rowtype;
  message_row public.ai_center_messages%rowtype;
  event_row public.ai_center_events%rowtype;
begin
  if p_owner_uid is null or pg_catalog.length(p_owner_uid) < 10
     or p_content is null or pg_catalog.char_length(p_content) < 1
     or pg_catalog.char_length(p_content) > 1800
     or p_title is null or pg_catalog.char_length(p_title) < 1
     or pg_catalog.char_length(p_title) > 120
     or p_request_type is null
     or p_request_type not in ('general','audit','performance','repair') then
    raise exception 'invalid_request';
  end if;

  if p_folder_id is not null and not exists (
    select 1
    from public.ai_center_folders f
    where f.id = p_folder_id and f.owner_uid = p_owner_uid
  ) then
    raise exception 'folder_not_found';
  end if;

  insert into public.ai_center_requests (
    owner_uid, title, source_device, app_version, folder_id, request_type
  ) values (
    p_owner_uid, p_title, p_source_device, p_app_version, p_folder_id, p_request_type
  ) returning * into request_row;

  insert into public.ai_center_messages (request_id, owner_uid, role, content)
  values (request_row.id, p_owner_uid, 'user', p_content)
  returning * into message_row;

  insert into public.ai_center_events (request_id, owner_uid, kind, status, message)
  values (request_row.id, p_owner_uid, 'request_created', 'queued', 'درخواست در پوشهٔ انتخاب‌شده ثبت شد.')
  returning * into event_row;

  return pg_catalog.jsonb_build_object(
    'request', pg_catalog.to_jsonb(request_row),
    'messages', pg_catalog.jsonb_build_array(pg_catalog.to_jsonb(message_row)),
    'events', pg_catalog.jsonb_build_array(pg_catalog.to_jsonb(event_row))
  );
end;
$$;

revoke all on function public.create_ai_center_request_v2(text,text,text,text,text,uuid,text) from public, anon, authenticated;
grant execute on function public.create_ai_center_request_v2(text,text,text,text,text,uuid,text) to service_role;