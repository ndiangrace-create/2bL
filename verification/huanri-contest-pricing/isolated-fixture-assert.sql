\set ON_ERROR_STOP on
begin;
do $$
declare
 t constant text := 'tuibile'; s constant text := 'SES_46f5567c897d42a181d6';
 actor constant text := 'synthetic_fixture';
 oldrid uuid; rid uuid; singlerid uuid; v uuid; a jsonb; refs uuid; item jsonb; last uuid; opts jsonb;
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
 singlerid:=(a->>'receipt')::uuid;
 if (select count(*) from public.coser_entry) is distinct from 3::bigint or
  (select sum(case when kind='duo' then 2 else 1 end) from public.coser_entry) is distinct from 5::bigint or
  (select sum(contest_fee_twd) from public.coser_entry) is distinct from 450::bigint or
  exists(select 1 from public.coser_entry where receipt_id=oldrid and contest_fee_twd is not null)
  then raise exception 'new/legacy price counts incorrect';end if;
 a:=public.coser_wire_staff_roster(t,s,false);
 if not jsonb_path_exists(a,'$.entries[*] ? (@.kind == "solo" && @.contestFeeTwd == 150)') or a::text like '%solo_private_profile%'
 then raise exception 'review projection missing or too broad';end if;
 if has_function_privilege('anon','public.coser_priced_receive(text,text,text,uuid,text,jsonb,uuid)','EXECUTE')
 or has_function_privilege('service_role','public.coser_team_once_submit_core(text,text,text,uuid,text,jsonb)','EXECUTE')
 then raise exception 'private route became broadly executable';end if;
 if public.coser_open_solo_door_profile(t,s,singlerid,actor) is not null
 then raise exception 'nonaccepted solo details exposed';end if;
 a:=public.coser_review(t,s,singlerid,'solo','pending','accepted',actor,'');
 if a->>'ok' is distinct from 'true' then raise exception 'solo accepted failed %',a;end if;
 a:=public.coser_open_solo_door_profile(t,s,singlerid,actor);
 if a->>'memberId' is distinct from 'fixture-solo' or a->'sealed' is distinct from marker
 or public.coser_open_solo_door_profile('other',s,singlerid,actor) is not null
 then raise exception 'onsite accepted projection missing tenant scope';end if;
 if public.coser_review_open_photo(t,s,singlerid,'solo',actor)->>'externalPhotoUrl' is distinct from photo
 then raise exception 'native solo review link missing';end if;
 a:=public.coser_solo_checkin(t,s,singlerid,true,true,false);
 if a->>'code' is distinct from 'solo_door_required' then raise exception 'solo signature gate missing';end if;
 a:=public.coser_solo_checkin(t,s,singlerid,true,true,true);
 if a->>'ok' is distinct from 'true' then raise exception 'one confirmed solo player should check in';end if;
 a:=public.coser_review(t,s,rid,'duo','pending','accepted',actor,'');
 if a->>'ok' is distinct from 'true' then raise exception 'duo accepted failed %',a;end if;
 a:=public.coser_duo_door_confirm(t,s,rid,1,true);
 if a->>'ok' is distinct from 'true' then raise exception 'duo first player confirm failed %',a;end if;
 a:=public.coser_update_stage_or_checkin(t,s,rid,'duo','checkin',null,true);
 if a->>'code' is distinct from 'duo_door_required' then raise exception 'duo second confirmation missing %',a;end if;
 a:=public.coser_duo_door_confirm(t,s,rid,2,true);
 a:=public.coser_update_stage_or_checkin(t,s,rid,'duo','checkin',null,true);
 if a->>'ok' is distinct from 'true' then raise exception 'duo confirmations failed %',a;end if;
 a:=public.coser_wire_staff_roster(t,s,true);
 if a::text like '%contestFeeTwd%' then raise exception 'onsite must omit financial data';end if;
 opts:=(public.coser_pricing_settings_read(t,s)->'options')-'photographer';
 a:=public.coser_pricing_settings_save(t,s,v,true,clock_timestamp()-interval '1 day',clock_timestamp()+interval '1 day',
  (select jsonb_object_agg(key,value-'availableDates') from jsonb_each(opts)), '{"solo":180,"duo":300}');
 if a->>'ok' is distinct from 'true' then raise exception 'original organizer settings update failed %',a;end if;
 last:=(a->>'revision')::uuid;
 if (public.coser_pricing_read_public(t,s)->'competitionPricing'->>'solo')::int is distinct from 180
 then raise exception 'changed solo price was not visible';end if;
 a:=public.coser_priced_receive(t,s,'fixture-duo',duo_req,repeat('b',64),item,v);
 if (a->>'receipt')::uuid is distinct from rid or (a->>'contestTotal')::int is distinct from 300 or a->>'replayed' is distinct from 'true'
 then raise exception 'repeat lost historical snapshot %',a;end if;
 a:=public.coser_priced_receive(t,s,'fixture-next',test_req,repeat('d',64),item,v);
 if a->>'code' is distinct from 'price-changed' or last=v then raise exception 'stale price allowed %',a;end if;
 refs:=public.coser_stage_solo_protected(t,s,'fixture-next',test_req,repeat('d',64),
  jsonb_build_object('stageName','New price fixture','externalPhotoUrl',photo),marker,clock_timestamp()+interval '1 day');
 a:=public.coser_priced_receive(t,s,'fixture-next',test_req,repeat('d',64),
  jsonb_build_object('solo',jsonb_build_object('rule_version','fixture-rule','summary','New price fixture','protected_ref',refs)),last);
 if (a->>'contestTotal')::int is distinct from 180 then raise exception 'new solo amount bad %',a;end if;
 if (select contest_fee_twd from public.coser_entry where receipt_id=singlerid and kind='solo') is distinct from 150
 then raise exception 'previous solo was repriced';end if; 
 -- Native ledger fixture: these are original finance table names and record shapes,
 -- with no production profile/contact data or bank connection.
 declare
  charge text; duo_charge text; test_tx constant uuid:='e65b6a56-6f08-42a3-9bbd-43d0b0aa1881';
  cost_profile constant jsonb:='{"payment_profile_id":"PROFILE-FIXTURE","allowed_methods":{"bank":true},"bank_account":{"name":"Synthetic"}}';
  wrong_profile constant jsonb:='{"payment_profile_id":"PROFILE-WRONG","allowed_methods":{"bank":true}}';
 begin
  insert into public.members(tenant_id,member_id,email,phone,name) values(t,'fixture-solo','solo@example.invalid','0900000000','Fixture'),(t,'fixture-duo','duo@example.invalid','0900000001','Fixture duo'),(t,'fixture-old','old@example.invalid','0900000002','Fixture old');
  insert into public.payment_profiles values('PROFILE-FIXTURE',t,'{"bank":true}',true,true), ('PROFILE-WRONG',t,'{"bank":true}',true,false);
  update public.sessions set payment_profile_id='PROFILE-FIXTURE' where (tenant_id,id)=(t,s);
  a:=public.coser_prepare_native_transfer(t,s,singlerid,'solo','fixture-solo','PROFILE-WRONG',wrong_profile);
  if a->>'code' is distinct from 'profile-changed' then raise exception 'wrong merchant allowed %',a;end if;
  a:=public.coser_review_native_transfer(t,s,singlerid,'solo','accepted','accepted',actor,'','PROFILE-WRONG',wrong_profile);
  if a->>'code' is distinct from 'finance-not-ready' or exists(select 1 from public.registrations)
  then raise exception 'review was not atomic when owner profile mismatched %',a;end if;
  a:=public.coser_review_native_transfer(t,s,singlerid,'solo','accepted','accepted',actor,'','PROFILE-FIXTURE',cost_profile);
  if a->>'ok' is distinct from 'true' then raise exception 'original review and balance failed %',a;end if;
  charge:=(public.coser_read_native_charge(t,s,singlerid,'solo','fixture-solo'))->>'id';
  if charge is null then raise exception 'original balance was not linked';end if;
  a:=public.coser_read_owned_contest_fee(t,s,singlerid,'solo','other');
  if a is not null then raise exception 'other owner could read amount';end if;
  a:=public.coser_prepare_native_transfer(t,s,singlerid,'solo','fixture-solo','PROFILE-FIXTURE',cost_profile);
  if a->>'id' is distinct from charge or (select count(*) from public.registrations)<>1
  then raise exception 'repeated balance opened duplicate %',a;end if;
  if exists(select 1 from public.registrations where id=charge and (stall_count<>0 or deposit<>0))
  then raise exception 'contest ledger touched stall or deposit';end if;
  a:=public.coser_confirm_native_transfer(t,s,charge);
  if a->>'code' is distinct from 'not-reported' then raise exception 'confirmed with no report';end if;
  a:=public.coser_report_native_transfer(t,s,singlerid,'solo','other-member',test_tx,'12345');
  if a->>'ok'='true' then raise exception 'wrong owner was allowed';end if;
  a:=public.coser_report_native_transfer(t,s,singlerid,'solo','fixture-solo',test_tx,'12345');
  if a->>'status' is distinct from 'reported' then raise exception 'original transfer report failed %',a;end if;
  a:=public.coser_report_native_transfer(t,s,singlerid,'solo','fixture-solo',test_tx,'12345');
  if a->>'replayed' is distinct from 'true' or (select count(*) from public.payments)<>1
  then raise exception 'transfer retry duplicated %',a;end if;
  a:=public.coser_read_native_charge(t,s,singlerid,'solo','fixture-solo');
  if a->>'reportStatus' is distinct from 'pending' or (a->>'settledTwd')::int is distinct from 0
  then raise exception 'reported money misclassified as settled %',a;end if;
  a:=public.coser_confirm_native_transfer(t,s,charge);
  if a->>'ok' is distinct from 'true' then raise exception 'original reconciliation failed %',a;end if;
  a:=public.coser_read_native_charge(t,s,singlerid,'solo','fixture-solo');
  if (a->>'settledTwd')::int is distinct from 150 or (select count(*) from public.payments where status='已確認' and amount=150)<>1
  then raise exception 'reconciliation values wrong %',a;end if;
  a:=public.coser_confirm_native_transfer(t,s,charge);
  if a->>'replayed' is distinct from 'true' then raise exception 'confirmed retry duplicated %',a;end if;
  a:=public.coser_review_native_transfer(t,s,singlerid,'solo','accepted','rejected',actor,'','PROFILE-FIXTURE',cost_profile);
  if a->>'code' is distinct from 'finance-review-required'
  then raise exception 'review status overwrote the confirmed payment %',a;end if;
  a:=public.coser_review_native_transfer(t,s,oldrid,'duo','pending','accepted',actor,'','PROFILE-FIXTURE',cost_profile);
  if a->>'ok' is distinct from 'true' or exists(select 1 from public.coser_entry where receipt_id=oldrid and contest_native_reg_id is not null)
   then raise exception 'legacy free entry was charged %',a;end if;
  a:=public.coser_review_native_transfer(t,s,rid,'duo','accepted','accepted',actor,'','PROFILE-FIXTURE',cost_profile);
  if a->>'ok' is distinct from 'true' then raise exception 'duo payment registration failed %',a;end if;
  duo_charge:=(public.coser_read_native_charge(t,s,rid,'duo','fixture-duo'))->>'id';
  if duo_charge is null or duo_charge=charge then raise exception 'duo and solo payments collided';end if;
  a:=public.coser_report_native_transfer(t,s,rid,'duo','fixture-duo',test_tx,'12345');
  if a->>'status' is distinct from 'reported' then raise exception 'duo transfer failed %',a;end if;
  a:=public.coser_confirm_native_transfer(t,s,duo_charge);
  if a->>'ok' is distinct from 'true' or (select count(*) from public.payments where status='已確認')<>2
     or (select sum(amount) from public.payments where status='已確認')<>450
  then raise exception 'native sum incorrectly combines charges or old free %',a;end if;
 end;
end $$;
rollback;
