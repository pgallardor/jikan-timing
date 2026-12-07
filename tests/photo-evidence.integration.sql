insert into auth.users(id,email) values ('11111111-1111-4111-8111-111111111111','photo-test@example.invalid'),('22222222-2222-4222-8222-222222222222','other-test@example.invalid');
insert into public.events(id,owner_id,name,slug,status) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111','Photo test','photo-test-transaction','open');
insert into public.event_distances(event_id,distance,award_policy_configured) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','10K',true);
insert into public.event_participants(id,event_id,first_name,bib,sex,distance,age_bracket) values
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Test','1','F','10K','30 a 39 años');
insert into public.timing_entries(event_id,participant_id,stage,captured_at,origin) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','start','2026-12-05T10:00:00Z','manual');
insert into storage.objects(bucket_id,name) values
 ('photo-evidence','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/'||repeat('a',64)||'/original'),
 ('photo-evidence','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/'||repeat('a',64)||'/display.jpg');
insert into public.timing_entry_audit(event_id,participant_id,stage,action,actor_type,after_entry)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','finish','rfid_accepted','device','{"captured_at":"2026-12-05T10:59:59Z"}'::jsonb);
insert into public.photo_evidence(id,event_id,device_id,capture_id,captured_at,original_path,display_path,content_sha256)
values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','camera','capture-2','2026-12-05T11:00:02Z','second-original','second-display',repeat('d',64));
set local role authenticated;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
-- Exercise the real storage RLS policy as the event owner, not as postgres.
insert into storage.objects(bucket_id,name) values ('photo-evidence','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/owner-policy-test/original');
do $$ begin
 if not exists(select 1 from storage.objects where bucket_id='photo-evidence' and name='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/owner-policy-test/original') then raise exception 'Owner cannot read uploaded object'; end if;
end $$;
do $$
declare v_id uuid; v_again uuid; v_result uuid; v_rfid bigint; v_failed boolean := false;
begin
 v_id := public.register_photo_evidence('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','camera','capture-1','2026-12-05T11:00:00Z','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/'||repeat('a',64)||'/original','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/'||repeat('a',64)||'/display.jpg',repeat('b',64));
 v_again := public.register_photo_evidence('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','camera','capture-1','2026-12-05T11:00:00Z','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/'||repeat('a',64)||'/original','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/'||repeat('a',64)||'/display.jpg',repeat('b',64));
 if v_id <> v_again then raise exception 'Retry is not idempotent'; end if;
 begin perform public.register_photo_evidence('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','camera','capture-1','2026-12-05T11:00:01Z','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/'||repeat('a',64)||'/original','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/'||repeat('a',64)||'/display.jpg',repeat('b',64)); exception when unique_violation then v_failed := true; end;
 if not v_failed then raise exception 'Conflicting retry accepted'; end if;
 select id into v_rfid from public.timing_entry_audit where event_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and action='rfid_accepted';
 perform public.review_photo_evidence('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',v_id,'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',v_rfid,true);
 v_failed := false;
 begin perform public.review_photo_evidence('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cccccccc-cccc-4ccc-8ccc-cccccccccccc','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',null,false); exception when unique_violation then v_failed := true; end;
 if not v_failed then raise exception 'One-to-one constraint not enforced'; end if;
 if public.photo_is_public(v_id) then raise exception 'Unranked photo is public'; end if;
 v_result := public.record_photo_manual_finish('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',v_id,'Chip falló');
 if not exists(select 1 from public.timing_entries where id=v_result and origin='manual' and captured_at='2026-12-05T11:00:00Z') then raise exception 'Manual finish missing'; end if;
 if not exists(select 1 from public.timing_entry_audit where photo_evidence_id=v_id and after_entry->>'id'=v_result::text) then raise exception 'Audit is not linked'; end if;
 if not public.photo_is_public(v_id) then raise exception 'Podium photo not public'; end if;
 if not exists(select 1 from public.photo_evidence where id=v_id and rfid_audit_id=v_rfid) then raise exception 'RFID history link lost'; end if;
end $$;
set local role anon;
do $$ declare v_id uuid; begin
 select photo_id into v_id from public.get_public_event_standing('photo-test-transaction') where bib = '1';
 if v_id is null then raise exception 'Photo missing from standing'; end if;
 if public.visible_photo_path(v_id) is null then raise exception 'Public photo path missing'; end if;
 if not exists(select 1 from storage.objects where bucket_id='photo-evidence' and name = public.visible_photo_path(v_id)) then raise exception 'Public display blocked by RLS'; end if;
 if exists(select 1 from storage.objects where bucket_id='photo-evidence' and name like '%/original') then raise exception 'Original exposed'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
do $$ begin
 if exists (select 1 from public.photo_evidence where event_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') then raise exception 'Other owner sees photos'; end if;
 begin
   perform public.record_photo_manual_finish('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',(select photo_id from public.get_public_event_standing('photo-test-transaction') where bib='1'),'No autorizado');
   raise exception 'Unauthorized finish accepted';
 exception when insufficient_privilege then null; end;
end $$;

reset role;
delete from public.events where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
set constraints all immediate;
