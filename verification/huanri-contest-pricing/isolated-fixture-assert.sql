\set ON_ERROR_STOP on
begin;
do $$
declare
 t constant text := 'tuibile'; s constant text := 'SES_46f5567c897d42a181d6';
 actor constant text := 'synthetic_fixture';
 oldrid uuid; rid uuid; v uuid; a jsonb; refs uuid; item jsonb; last uuid;
 marker constant jsonb := '{"keyId":"synthetic","expiry":1,"iv":"fixture","cipher":"fixture"}';
 legacy_req constant uuid:='ec686ed4-730b-43f6-90b5-e21ee8703401';
 duo_req constant uuid:='ec686ed4-730b-43f6-90b5-e21ee8703402';
 solo_req constant uuid:='ec686ed4-730b-43f6-90b5-e21ee8703403';
 test_req constant uuid:='ec686ed4-730b-43f6-90b5-e21ee8703404';
 photo constant text:='https://fixture.example.org/photo';
begin
 if current_database()<>'huanri_fixture' then raise exception 'fixture only';end if;
 if exists(select 1 from public.coser_receipt) then raise exception 'fixture already in use';end if;
 insert into public.coser_native_settings(tenant_id,session_id,approved,public_enabled,private_until)
 values(t,s,true,true,clock_timestamp()+interval '2 days');
 update public.coser_event_config set accepting=true,start_at=clock_timestamp()-interval '1 day',end_at=clock_timestamp()+interval '1 day'
 where (tenant_id,session_id)=(t,s);
 update public.coser_event_option set accepting=true,capacity=20,rule_text='Fixture rule',rule_version='fixture-rule'
 where (tenant_id,session_id)=(t,s) and kind in ('duo','solo');
 refs:=public.coser_wire_team_once_stage(t,s,'fixture-old',legacy_req,repeat('a',64),'fixture-rule',gen_random_uuid(),
 jsonb_build_object('performance','Fixture','photoMode','now','externalPhotoUrl',photo),marker,clock_timestamp()+interval '1 day',null);
 if refs is null then raise exception 'legacy staged ref missing';end if;
 a:=public.coser_wire_team_once_submit(t,s,'fixture-old',legacy_req,repeat('a',64),
  jsonb_build_object('duo',jsonb_build_object('rule_version','fixture-rule','summary','Fixture legacy','protected_ref',refs,'duo_pair_hmac',repeat('1',64))));
 if a->>'ok' is distinct from 'true' then raise exception 'legacy free submit %',a;end if;
 oldrid:=(a->>'receipt')::uuid;
 if public.coser_pricing_read_public(t,s)?'competitionPricing' then raise exception 'price exposed before flag';end if;
 update public.coser_event_config set contest_solo_fee=150,contest_duo_fee=300,contest_pricing_live=true
 where (tenant_id,session_id)=(t,s) returning settings_revision into v;
 if (public.coser_pricing_read_public(t,s)->'competitionPricing'->>'duo')::int is distinct from 300 then raise exception 'price not visible';end if;
 refs:=public.coser_wire_team_once_stage(t,s,'fixture-duo',duo_req,repeat('b',64),'fixture-rule',gen_random_uuid(),
 jsonb_build_object('performance','Fixture','photoMode','now','externalPhotoUrl',photo),marker,clock_timestamp()+interval '1 day',null);
 if refs is null then raise exception 'new duo staged ref missing';end if;
 item:=jsonb_build_object('duo',jsonb_build_object('rule_version','fixture-rule','summary','Fixture new duo','protected_ref',refs,'duo_pair_hmac',repeat('2',64)));
 a:=public.coser_wire_team_once_submit(t,s,'fixture-duo',duo_req,repeat('b',64),item);
 if a->>'code' is distinct from 'price-changed' then raise exception 'missing price did not stop legacy route %',a;end if;
 a:=public.coser_priced_receive(t,s,'fixture-duo',duo_req,repeat('b',64),item,v);
 if (a->>'contestTotal')::int is distinct from 300 then raise exception 'new duo submit %',a;end if;
 rid:=(a->>'receipt')::uuid;
 refs:=public.coser_stage_solo_protected(t,s,'fixture-solo',solo_req,repeat('c',64),
  jsonb_build_object('stageName','Fixture single','externalPhotoUrl',photo),marker,clock_timestamp()+interval '1 day');
 if refs is null then raise exception 'solo staged ref missing';end if;
 a:=public.coser_priced_receive(t,s,'fixture-solo',solo_req,repeat('c',64),
  jsonb_build_object('solo',jsonb_build_object('rule_version','fixture-rule','summary','Fixture single','protected_ref',refs)),v);
 if (a->>'contestTotal')::int is distinct from 150 then raise exception 'new solo submit %',a;end if;
 if (select count(*) from public.coser_entry) is distinct from 3::bigint or
  (select sum(case when kind='duo' then 2 else 1 end) from public.coser_entry) is distinct from 5::bigint or
  (select sum(contest_fee_twd) from public.coser_entry) is distinct from 450::bigint or
  exists(select 1 from public.coser_entry where receipt_id=oldrid and contest_fee_twd is not null)
  then raise exception 'new/legacy price counts incorrect';end if;
 a:=public.coser_wire_staff_roster(t,s,false);
 if not jsonb_path_exists(a,'$.entries[*] ? (@.kind == "solo" && @.contestFeeTwd == 150)') or a::text like '%solo_private_profile%'
 then raise exception 'review projection missing or too broad';end if;
 update public.coser_event_config set contest_duo_fee=310,settings_revision=gen_random_uuid()
 where (tenant_id,session_id)=(t,s) returning settings_revision into last;
 a:=public.coser_priced_receive(t,s,'fixture-duo',duo_req,repeat('b',64),item,v);
 if (a->>'receipt')::uuid is distinct from rid or (a->>'contestTotal')::int is distinct from 300 or a->>'replayed' is distinct from 'true'
 then raise exception 'repeat lost historical snapshot %',a;end if;
 a:=public.coser_priced_receive(t,s,'fixture-next',test_req,repeat('d',64),item,v);
 if a->>'code' is distinct from 'price-changed' or last=v then raise exception 'stale price allowed %',a;end if;
end $$;
rollback;
