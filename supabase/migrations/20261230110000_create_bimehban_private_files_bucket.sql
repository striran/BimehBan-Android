insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('bimehban-private-files', 'bimehban-private-files', false, 8388608, null)
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = null;
