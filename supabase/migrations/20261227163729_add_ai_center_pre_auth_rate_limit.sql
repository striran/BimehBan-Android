create or replace function public.allow_ai_center_pre_auth(p_source_hash text)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  request_count integer;
  bucket_uid text;
begin
  if p_source_hash is null or length(p_source_hash) <> 64 then
    return false;
  end if;

  bucket_uid := 'preauth:' || pg_catalog.left(p_source_hash, 40);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(bucket_uid, 0));

  delete from public.ai_center_rate_limits
  where created_at < pg_catalog.now() - interval '24 hours';

  select count(*) into request_count
  from public.ai_center_rate_limits
  where owner_uid = bucket_uid
    and created_at >= pg_catalog.now() - interval '1 hour';

  if request_count >= 120 then
    return false;
  end if;

  insert into public.ai_center_rate_limits (owner_uid, source_hash)
  values (bucket_uid, p_source_hash);

  return true;
end;
$$;

revoke all on function public.allow_ai_center_pre_auth(text) from public;
revoke all on function public.allow_ai_center_pre_auth(text) from anon, authenticated;
grant execute on function public.allow_ai_center_pre_auth(text) to service_role;
