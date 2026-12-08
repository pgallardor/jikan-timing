create or replace function public.record_photo_manual_finish(p_event_id uuid, p_photo_id uuid, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_photo public.photo_evidence%rowtype;
  v_start timestamptz;
  v_finish_origin text;
  v_entry uuid;
  v_audit bigint;
begin
  if auth.uid() is null or not public.owns_event(p_event_id) then raise exception 'No autorizado' using errcode = '42501'; end if;
  perform 1 from public.events where id = p_event_id for update;
  if exists (select 1 from public.events where id = p_event_id and local_operation_status in ('prepared','active')) then
    raise exception 'La operación local conserva la autoridad sobre el evento.' using errcode = '55000';
  end if;
  select * into v_photo from public.photo_evidence where id = p_photo_id and event_id = p_event_id for update;
  if not found or v_photo.participant_id is null then raise exception 'Asocia la foto a un corredor.'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) not between 3 and 200 then raise exception 'Indica un motivo de 3 a 200 caracteres.'; end if;
  if exists (select 1 from public.event_participants where id = v_photo.participant_id and dnf_at is not null) then raise exception 'Quita el DNF antes de registrar la llegada.'; end if;

  select origin into v_finish_origin
  from public.timing_entries
  where event_id = p_event_id and participant_id = v_photo.participant_id and stage = 'finish'
  for update;
  if v_finish_origin = 'manual' then
    raise exception 'Ya existe una llegada manual final para este corredor; corrígela desde la edición manual de tiempos.' using errcode = '55000';
  end if;

  select captured_at into v_start from public.timing_entries where event_id = p_event_id and participant_id = v_photo.participant_id and stage = 'start' for update;
  if v_start is null or v_photo.captured_at <= v_start then raise exception 'La llegada debe ser posterior a la salida registrada.'; end if;
  v_entry := public.record_manual_entry(p_event_id, v_photo.participant_id, 'finish', v_photo.captured_at, p_reason);
  v_audit := currval(pg_get_serial_sequence('public.timing_entry_audit', 'id'));
  update public.timing_entry_audit set photo_evidence_id = p_photo_id where id = v_audit;
  return v_entry;
end;
$$;

revoke all on function public.record_photo_manual_finish(uuid,uuid,text) from public, anon;
grant execute on function public.record_photo_manual_finish(uuid,uuid,text) to authenticated;
