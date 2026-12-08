create policy "Event owners delete photo evidence files" on storage.objects for delete to authenticated
  using (bucket_id = 'photo-evidence' and exists (
    select 1 from public.events e
    where e.id::text = (storage.foldername(storage.objects.name))[1]
      and e.owner_id = auth.uid()
      and coalesce(e.local_operation_status, '') not in ('prepared','active')));

create function public.delete_photo_evidence(p_event_id uuid, p_photo_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.owns_event(p_event_id) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;

  perform 1 from public.events where id = p_event_id for update;
  if exists (
    select 1 from public.events
    where id = p_event_id and local_operation_status in ('prepared','active')) then
    raise exception 'La operación local conserva la autoridad sobre el evento.' using errcode = '55000';
  end if;

  perform 1 from public.photo_evidence
    where event_id = p_event_id and id = p_photo_id for update;
  if not found then raise exception 'Captura no encontrada.'; end if;

  update public.timing_entry_audit
    set photo_evidence_id = null
    where event_id = p_event_id and photo_evidence_id = p_photo_id;

  delete from public.photo_evidence where event_id = p_event_id and id = p_photo_id;
end;
$$;

revoke all on function public.delete_photo_evidence(uuid,uuid) from public, anon;
grant execute on function public.delete_photo_evidence(uuid,uuid) to authenticated;
