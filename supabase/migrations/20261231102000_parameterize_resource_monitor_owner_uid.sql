drop function if exists public.resource_monitor_snapshot();
create or replace function public.resource_monitor_snapshot(p_owner_uid text)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'database_size_bytes', pg_database_size(current_database()),
    'public_table_count', (
      select count(*) from pg_catalog.pg_tables where schemaname = 'public'
    ),
    'storage_bucket_count', (
      select count(*) from storage.buckets
    ),
    'storage_object_count', (
      select count(*) from storage.objects
    ),
    'storage_size_bytes', (
      select coalesce(sum(
        case when (metadata->>'size') ~ '^[0-9]+$' then (metadata->>'size')::bigint else 0 end
      ),0) from storage.objects
    ),
    'last_storage_object_at', (
      select max(created_at) from storage.objects
    ),
    'ai_requests', (
      select count(*) from public.ai_center_requests
      where owner_uid = p_owner_uid
    ),
    'provider_usage_events', (
      select count(*) from public.ai_center_provider_usage
      where owner_uid = p_owner_uid
    ),
    'last_provider_usage_at', (
      select max(created_at) from public.ai_center_provider_usage
      where owner_uid = p_owner_uid
    )
  );
$$;

revoke all on function public.resource_monitor_snapshot(text) from public, anon, authenticated;
grant execute on function public.resource_monitor_snapshot(text) to service_role;
