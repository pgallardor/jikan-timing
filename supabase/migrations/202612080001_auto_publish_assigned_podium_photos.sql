-- Association is the operator's publication decision. The photo is used in
-- the overall and category podiums whenever the participant places in either.
update public.photo_evidence
set published = true,
    reviewed_at = coalesce(reviewed_at, now())
where participant_id is not null
  and (published is distinct from true or reviewed_at is null);

-- p_publish remains in the RPC signature for compatibility, but association
-- now controls publication automatically.
create or replace function public.review_photo_evidence(
  p_event_id uuid,
  p_photo_id uuid,
  p_participant_id uuid,
  p_rfid_audit_id bigint,
  p_publish boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_photo public.photo_evidence%rowtype;
begin
  if auth.uid() is null or not public.owns_event(p_event_id) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;

  perform 1 from public.events where id = p_event_id for update;
  if exists (
    select 1 from public.events
    where id = p_event_id and local_operation_status in ('prepared', 'active')
  ) then
    raise exception 'La operación local conserva la autoridad sobre el evento.' using errcode = '55000';
  end if;

  select * into v_photo
  from public.photo_evidence
  where event_id = p_event_id and id = p_photo_id
  for update;
  if not found then raise exception 'Foto no encontrada.'; end if;

  if p_participant_id is not null and not exists (
    select 1 from public.event_participants
    where event_id = p_event_id and id = p_participant_id
  ) then
    raise exception 'El corredor no pertenece al evento.';
  end if;

  if p_rfid_audit_id is not null and not exists (
    select 1 from public.timing_entry_audit
    where id = p_rfid_audit_id
      and event_id = p_event_id
      and participant_id = p_participant_id
      and stage = 'finish'
      and action = 'rfid_accepted'
  ) then
    raise exception 'La lectura RFID no corresponde al corredor.';
  end if;

  update public.photo_evidence
  set participant_id = p_participant_id,
      rfid_audit_id = p_rfid_audit_id,
      published = p_participant_id is not null,
      reviewed_by = auth.uid(),
      reviewed_at = now()
  where id = p_photo_id;
end;
$$;

revoke all on function public.review_photo_evidence(uuid, uuid, uuid, bigint, boolean) from public, anon;
grant execute on function public.review_photo_evidence(uuid, uuid, uuid, bigint, boolean) to authenticated;
