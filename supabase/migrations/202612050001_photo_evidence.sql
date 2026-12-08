-- Photo evidence is private until an operator explicitly selects it for publication.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photo-evidence', 'photo-evidence', false, 20971520,
  array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create table public.photo_evidence (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  device_id text not null check (char_length(btrim(device_id)) between 1 and 200),
  capture_id text not null check (char_length(btrim(capture_id)) between 1 and 200),
  captured_at timestamptz not null check (isfinite(captured_at)),
  received_at timestamptz not null default now(),
  original_path text not null unique,
  display_path text not null unique,
  content_sha256 text not null,
  participant_id uuid,
  rfid_audit_id bigint references public.timing_entry_audit(id) on delete set null,
  published boolean not null default false,
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  unique (event_id, device_id, capture_id),
  unique (event_id, participant_id),
  foreign key (event_id, participant_id) references public.event_participants(event_id, id) deferrable initially deferred,
  check (not published or (participant_id is not null and reviewed_at is not null)),
  check (rfid_audit_id is null or participant_id is not null)
);
create index photo_evidence_event_received_idx on public.photo_evidence(event_id, received_at desc);
alter table public.photo_evidence enable row level security;
revoke all on public.photo_evidence from public, anon, authenticated;
grant select on public.photo_evidence to authenticated;
create policy "Owners read photo evidence" on public.photo_evidence for select to authenticated
  using (public.owns_event(event_id));

alter table public.timing_entry_audit add column photo_evidence_id uuid references public.photo_evidence(id) deferrable initially deferred;

create function public.review_photo_evidence(p_event_id uuid, p_photo_id uuid, p_participant_id uuid, p_rfid_audit_id bigint, p_publish boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_photo public.photo_evidence%rowtype;
begin
  if auth.uid() is null or not public.owns_event(p_event_id) then raise exception 'No autorizado' using errcode = '42501'; end if;
  perform 1 from public.events where id = p_event_id for update;
  if exists (select 1 from public.events where id = p_event_id and local_operation_status in ('prepared','active')) then
    raise exception 'La operación local conserva la autoridad sobre el evento.' using errcode = '55000';
  end if;
  select * into v_photo from public.photo_evidence where event_id = p_event_id and id = p_photo_id for update;
  if not found then raise exception 'Foto no encontrada.'; end if;
  if p_participant_id is not null and not exists (select 1 from public.event_participants where event_id = p_event_id and id = p_participant_id) then
    raise exception 'El corredor no pertenece al evento.';
  end if;
  if p_rfid_audit_id is not null and not exists (select 1 from public.timing_entry_audit where id = p_rfid_audit_id and event_id = p_event_id and participant_id = p_participant_id and stage = 'finish' and action = 'rfid_accepted') then
    raise exception 'La lectura RFID no corresponde al corredor.';
  end if;
  update public.photo_evidence set participant_id = p_participant_id, rfid_audit_id = p_rfid_audit_id,
    published = coalesce(p_publish, false), reviewed_by = auth.uid(), reviewed_at = now() where id = p_photo_id;
end;
$$;
revoke all on function public.review_photo_evidence(uuid,uuid,uuid,bigint,boolean) from public, anon;
grant execute on function public.review_photo_evidence(uuid,uuid,uuid,bigint,boolean) to authenticated;

create function public.record_photo_manual_finish(p_event_id uuid, p_photo_id uuid, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_photo public.photo_evidence%rowtype; v_start timestamptz; v_entry uuid; v_audit bigint;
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

-- The upload identity is scoped to an event and operator account. A retry can
-- register the same immutable capture, while a changed payload is rejected.
create function public.register_photo_evidence(p_event_id uuid, p_device_id text, p_capture_id text,
  p_captured_at timestamptz, p_original_path text, p_display_path text, p_sha256 text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_photo public.photo_evidence%rowtype; v_id uuid;
begin
  if auth.uid() is null or not public.owns_event(p_event_id) then raise exception 'No autorizado' using errcode = '42501'; end if;
  perform 1 from public.events where id = p_event_id for update;
  if not exists (select 1 from public.events where id = p_event_id and status = 'open' and coalesce(local_operation_status, '') not in ('prepared','active')) then
    raise exception 'El evento no permite recibir fotografías.' using errcode = '55000';
  end if;
  if char_length(btrim(coalesce(p_device_id,''))) not between 1 and 200 or char_length(btrim(coalesce(p_capture_id,''))) not between 1 and 200
    or p_captured_at is null or not isfinite(p_captured_at) or p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$'
    or p_original_path is null or p_display_path is null
    or p_original_path !~ ('^' || p_event_id::text || '/[0-9a-f]{64}/original$')
    or p_display_path <> regexp_replace(p_original_path, '/original$', '/display.jpg') then
    raise exception 'Datos de captura inválidos.' using errcode = '22023';
  end if;
  select * into v_photo from public.photo_evidence where event_id = p_event_id and device_id = p_device_id and capture_id = p_capture_id;
  if found then
    if v_photo.captured_at <> p_captured_at or v_photo.content_sha256 <> p_sha256 or v_photo.original_path <> p_original_path then
      raise exception 'El identificador de captura ya corresponde a otros datos.' using errcode = '23505';
    end if;
    return v_photo.id;
  end if;
  if not exists (select 1 from storage.objects where bucket_id = 'photo-evidence' and name = p_original_path)
    or not exists (select 1 from storage.objects where bucket_id = 'photo-evidence' and name = p_display_path) then
    raise exception 'Faltan archivos de la captura.';
  end if;
  insert into public.photo_evidence(event_id,device_id,capture_id,captured_at,original_path,display_path,content_sha256)
    values(p_event_id,p_device_id,p_capture_id,p_captured_at,p_original_path,p_display_path,p_sha256) returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.register_photo_evidence(uuid,text,text,timestamptz,text,text,text) from public, anon;
grant execute on function public.register_photo_evidence(uuid,text,text,timestamptz,text,text,text) to authenticated;

create function public.photo_is_public(p_photo_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.photo_evidence p
    cross join lateral public.calculate_event_participant_places(p.event_id) place
    where p.id = p_photo_id and p.published and p.reviewed_at is not null
      and place.participant_id = p.participant_id
      and (place.overall_place between 1 and 3 or place.category_place between 1 and 3)
  );
$$;
revoke all on function public.photo_is_public(uuid) from public;
grant execute on function public.photo_is_public(uuid) to anon, authenticated;

create function public.visible_photo_path(p_photo_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select p.display_path from public.photo_evidence p
  where p.id = p_photo_id and (public.owns_event(p.event_id) or public.photo_is_public(p.id));
$$;
revoke all on function public.visible_photo_path(uuid) from public;
grant execute on function public.visible_photo_path(uuid) to anon, authenticated;

create policy "Event owners upload photo evidence" on storage.objects for insert to authenticated
  with check (bucket_id = 'photo-evidence' and exists (
    select 1 from public.events e where e.id::text = (storage.foldername(name))[1]
      and e.owner_id = auth.uid() and e.status = 'open' and coalesce(e.local_operation_status, '') not in ('prepared','active')));
create policy "Event owners read photo evidence files" on storage.objects for select to authenticated
  using (bucket_id = 'photo-evidence' and exists (
    select 1 from public.events e where e.id::text = (storage.foldername(name))[1] and e.owner_id = auth.uid()));
create function public.is_public_photo_path(p_path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.photo_evidence p where p.display_path = p_path and public.photo_is_public(p.id));
$$;
revoke all on function public.is_public_photo_path(text) from public;
grant execute on function public.is_public_photo_path(text) to anon, authenticated;

create policy "Read selected podium photo displays" on storage.objects for select to anon, authenticated
  using (bucket_id = 'photo-evidence' and public.is_public_photo_path(name));

-- Add the selected podium photo to the existing public standing.
drop function public.get_public_event_standing(text);
create function public.get_public_event_standing(p_event_slug text)
returns table (
  event_name text,
  event_slug text,
  event_status text,
  event_timezone text,
  participant_exists boolean,
  participant_name text,
  bib text,
  category text,
  result_status text,
  start_at timestamptz,
  finish_at timestamptz,
  elapsed_seconds numeric,
  overall_place bigint,
  category_place bigint,
  distance text,
  sex text,
  category_key text,
  age_bracket text,
  photo_id uuid
)
language sql
volatile
security definer
set search_path = ''
as $$
  with base as (
    select
      e.id as event_id,
      e.name as event_name,
      e.slug as event_slug,
      e.status as event_status,
      e.timezone as event_timezone,
      e.qr_show_name,
      e.qr_show_bib,
      e.qr_show_category,
      p.id as participant_id,
      p.first_name,
      p.last_name,
      p.bib,
      public.result_category_label(p.sex,p.age_bracket) as category,
      public.result_category_key(p.sex,p.age_bracket) as category_key,
      public.result_age_group(p.age_bracket) as age_bracket,
      p.distance,
      p.sex,
      public.participant_result_status(p.chip, s.captured_at, f.captured_at, p.dnf_at) as result_status,
      s.captured_at as start_at,
      f.captured_at as finish_at,
      case when s.captured_at is not null and f.captured_at is not null
        then extract(epoch from (f.captured_at - s.captured_at)) end as elapsed_seconds
    from public.events e
    left join public.event_participants p on p.event_id = e.id
    left join public.timing_entries s on s.event_id = e.id and s.participant_id = p.id and s.stage = 'start'
    left join public.timing_entries f on f.event_id = e.id and f.participant_id = p.id and f.stage = 'finish'
    where e.slug = p_event_slug
  ),
  ranked as materialized (
    select places.*
    from (select distinct event_id from base where event_id is not null) events
    cross join lateral public.get_cached_event_participant_places(events.event_id) places
  )
  select
    b.event_name,
    b.event_slug,
    b.event_status,
    b.event_timezone,
    b.participant_id is not null,
    case when b.qr_show_name then concat_ws(' ', b.first_name, b.last_name) else null end,
    case when b.qr_show_bib then b.bib else null end,
    case when b.qr_show_category then b.category else null end,
    b.result_status,
    b.start_at,
    b.finish_at,
    case when b.result_status='DNF' then null else b.elapsed_seconds end,
    place.overall_place,
    place.category_place,
    b.distance,
    b.sex,
    case when b.qr_show_category then b.category_key else null end,
    case when b.qr_show_category then b.age_bracket else null end,
    (select photo.id from public.photo_evidence photo where photo.event_id = b.event_id and photo.participant_id = b.participant_id and photo.published and photo.reviewed_at is not null and (place.overall_place between 1 and 3 or place.category_place between 1 and 3))
  from base b
  left join ranked place on place.participant_id = b.participant_id
  order by public.result_distance_key(b.distance) nulls last,
    case b.sex when 'F' then 1 when 'M' then 2 when 'otro' then 3 when 'no_informado' then 4 else 5 end,
    place.overall_place nulls last, b.bib nulls last, b.first_name nulls last;
$$;
revoke all on function public.get_public_event_standing(text) from public;
grant execute on function public.get_public_event_standing(text) to anon, authenticated;
