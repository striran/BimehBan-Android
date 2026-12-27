create or replace function public.create_ai_center_request(
  p_owner_uid text, p_title text, p_content text,
  p_source_device text default null, p_app_version text default null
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
  if p_owner_uid is null or length(p_owner_uid) < 10
     or p_content is null or pg_catalog.char_length(p_content) < 1
     or pg_catalog.char_length(p_content) > 1800
     or p_title is null or pg_catalog.char_length(p_title) < 1
     or pg_catalog.char_length(p_title) > 120 then
    raise exception 'invalid_request';
  end if;
  insert into public.ai_center_requests (owner_uid, title, source_device, app_version)
  values (p_owner_uid, p_title, p_source_device, p_app_version)
  returning * into request_row;
  insert into public.ai_center_messages (request_id, owner_uid, role, content)
  values (request_row.id, p_owner_uid, 'user', p_content)
  returning * into message_row;
  insert into public.ai_center_events (request_id, owner_uid, kind, status, message)
  values (request_row.id, p_owner_uid, 'request_created', 'queued', 'درخواست در صف بررسی ثبت شد.')
  returning * into event_row;
  return pg_catalog.jsonb_build_object(
    'request', pg_catalog.to_jsonb(request_row),
    'messages', pg_catalog.jsonb_build_array(pg_catalog.to_jsonb(message_row)),
    'events', pg_catalog.jsonb_build_array(pg_catalog.to_jsonb(event_row))
  );
end;
$$;

create or replace function public.append_ai_center_message(
  p_owner_uid text, p_request_id uuid, p_content text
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
  stamp timestamptz := pg_catalog.now();
begin
  if p_owner_uid is null or length(p_owner_uid) < 10
     or p_request_id is null
     or p_content is null or pg_catalog.char_length(p_content) < 1
     or pg_catalog.char_length(p_content) > 1800 then
    raise exception 'invalid_message';
  end if;
  select * into request_row
  from public.ai_center_requests
  where id = p_request_id and owner_uid = p_owner_uid
  for update;
  if not found then raise exception 'request_not_found'; end if;
  insert into public.ai_center_messages (request_id, owner_uid, role, content)
  values (request_row.id, p_owner_uid, 'user', p_content)
  returning * into message_row;
  update public.ai_center_requests
  set updated_at = stamp, latest_message_at = stamp
  where id = request_row.id
  returning * into request_row;
  insert into public.ai_center_events (request_id, owner_uid, kind, status, message)
  values (request_row.id, p_owner_uid, 'message_added', request_row.status, 'پیام جدید به درخواست اضافه شد.')
  returning * into event_row;
  return pg_catalog.jsonb_build_object(
    'request', pg_catalog.to_jsonb(request_row),
    'message', pg_catalog.to_jsonb(message_row),
    'event', pg_catalog.to_jsonb(event_row)
  );
end;
$$;

revoke all on function public.create_ai_center_request(text, text, text, text, text) from public;
revoke all on function public.create_ai_center_request(text, text, text, text, text) from anon, authenticated;
grant execute on function public.create_ai_center_request(text, text, text, text, text) to service_role;

revoke all on function public.append_ai_center_message(text, uuid, text) from public;
revoke all on function public.append_ai_center_message(text, uuid, text) from anon, authenticated;
grant execute on function public.append_ai_center_message(text, uuid, text) to service_role;
