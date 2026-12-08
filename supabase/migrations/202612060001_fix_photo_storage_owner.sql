-- Qualify the object name: events also has a name column, so an unqualified
-- reference inside the policy subquery resolves to the event name instead.
drop policy "Event owners upload photo evidence" on storage.objects;
create policy "Event owners upload photo evidence" on storage.objects for insert to authenticated
  with check (bucket_id = 'photo-evidence' and exists (
    select 1 from public.events e where e.id::text = (storage.foldername(storage.objects.name))[1]
      and e.owner_id = auth.uid() and e.status = 'open' and coalesce(e.local_operation_status, '') not in ('prepared','active')));

drop policy "Event owners read photo evidence files" on storage.objects;
create policy "Event owners read photo evidence files" on storage.objects for select to authenticated
  using (bucket_id = 'photo-evidence' and exists (
    select 1 from public.events e where e.id::text = (storage.foldername(storage.objects.name))[1] and e.owner_id = auth.uid()));
