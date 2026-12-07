-- Images for the invitations (flyers) the team makes in the meeting's "שיווק" tab (owner, 7 Dec 2026): sponsors' and
-- suppliers' logos for the "בתודה ל…" row, and extra photographs. A public Storage bucket `marketing`, the same pattern as
-- `people` (20261106002500_meeting_details.sql): anyone may read a single file by its public path (the invitation is
-- published anyway), only admins and coordinators list, upload, replace or delete. Images are cropped and compressed
-- in the browser before upload: logos as PNG (transparency kept), photographs as WebP/JPEG.
--
--   logos/<uuid>.png      a logo (transparent PNG)
--   photos/<uuid>.<ext>   a photograph for the photo layout
--
-- Additive only; safe to run more than once. Skipped where Storage is not installed (plain Postgres test databases).

do $$
begin
  if to_regclass('storage.buckets') is null or to_regclass('storage.objects') is null then
    raise notice 'storage schema not present: marketing bucket skipped';
    return;
  end if;

  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('marketing', 'marketing', true, 5242880, array['image/webp', 'image/jpeg', 'image/png'])
  on conflict (id) do update
    set public = excluded.public,
        file_size_limit = excluded.file_size_limit,
        allowed_mime_types = excluded.allowed_mime_types;

  drop policy if exists marketing_staff_read on storage.objects;
  create policy marketing_staff_read on storage.objects for select to authenticated
    using (bucket_id = 'marketing' and (select private.has_role('admin', 'coordinator')));
  drop policy if exists marketing_staff_insert on storage.objects;
  create policy marketing_staff_insert on storage.objects for insert to authenticated
    with check (bucket_id = 'marketing' and (select private.has_role('admin', 'coordinator')));
  drop policy if exists marketing_staff_update on storage.objects;
  create policy marketing_staff_update on storage.objects for update to authenticated
    using (bucket_id = 'marketing' and (select private.has_role('admin', 'coordinator')))
    with check (bucket_id = 'marketing' and (select private.has_role('admin', 'coordinator')));
  drop policy if exists marketing_staff_delete on storage.objects;
  create policy marketing_staff_delete on storage.objects for delete to authenticated
    using (bucket_id = 'marketing' and (select private.has_role('admin', 'coordinator')));
end $$;
