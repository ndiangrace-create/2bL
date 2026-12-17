-- Runs in disposable PostgreSQL only, as the test DB administrator.
do $test$
declare
  a jsonb; b jsonb; rows jsonb; result jsonb; n integer:=0;
  variant jsonb; expected text; code text;
begin
  a:=jsonb_build_object('id','R1','tenant_id','fixture','bundle_id','PAIR','bundle_group_id','G1',
    'session_id','A','email','synthetic@example.invalid','member_id','synthetic@example.invalid','phone','0912345678',
    'equipment_json','{}'::jsonb,'custom_fields_json','[]'::jsonb,'participants_json','{}'::jsonb,
    'stall_count',1,'deposit',500,'review_status','待審核','payment_status','未繳費',
    'amount',1150,'total_amount',1150,'addon_amount',0,'paid_amount',0,
    'selected_dates_json','[]'::jsonb,'addon_qty_json','{}'::jsonb,'reminder_sent',false,
    'created_at','2027-01-01T00:00:00Z','agreement_accepted',true,'agreement_viewed',true);
  b:=a||'{"id":"R2","session_id":"B"}'::jsonb;
  rows:=jsonb_build_array(a,b);
  for variant,expected in select * from (values
    (jsonb_build_array(a,b||'{"tenant_id":"other"}'::jsonb),'row-identity-invalid'),
    (jsonb_build_array(a,b||'{"bundle_group_id":"OTHER"}'::jsonb),'row-identity-invalid'),
    (jsonb_build_array(a,b||'{"email":"other@example.invalid"}'::jsonb),'row-identity-invalid'),
    (jsonb_build_array(a,b||'{"member_id":"OTHER"}'::jsonb),'row-identity-invalid'),
    (jsonb_build_array(a,b||'{"phone":"0987654321"}'::jsonb),'row-identity-invalid'),
    (jsonb_build_array(a,b||'{"paid_amount":1}'::jsonb),'row-identity-invalid'),
    (jsonb_build_array(a,b||'{"stall_count":0}'::jsonb),'row-identity-invalid'),
    (jsonb_build_array(a,b||'{"session_id":"A"}'::jsonb),'duplicate-input'),
    (jsonb_build_array(a,b||'{"id":"R1"}'::jsonb),'duplicate-input'),
    (jsonb_build_array(a,b||'{"session_id":"C"}'::jsonb),'bundle-session-changed'),
    (jsonb_build_array(a),'two-new-rows-required'),
    ('{}'::jsonb,'rows-required')
  ) cases(v,e) loop
    result:=public.create_bundle_registrations_atomic_v2_candidate('fixture','G1',variant,'[]');
    if result->>'code' is distinct from expected then raise exception 'Expected %, got %',expected,result;end if;
    if exists(select 1 from public.registrations) or exists(select 1 from public.sessions where current_count<>0)
      then raise exception 'Rejected case changed data';end if;
    n:=n+1;
  end loop;
  result:=public.create_bundle_registrations_atomic_v2_candidate('fixture','G1',rows,'[{"id":"old"}]');
  if result->>'code' is distinct from 'merge-review-required' then raise exception 'Merge accepted';end if;n:=n+1;
  update public.sessions set status='已截止' where id='B';
  result:=public.create_bundle_registrations_atomic_v2_candidate('fixture','G1',rows,'[]');
  if result->>'code' is distinct from 'session-closed' then raise exception 'Closed session accepted';end if;n:=n+1;
  update public.sessions set status='報名中',current_count=2 where id='B';
  result:=public.create_bundle_registrations_atomic_v2_candidate('fixture','G1',rows,'[]');
  if result->>'code' is distinct from 'capacity-exceeded' then raise exception 'Capacity exceeded';end if;n:=n+1;
  update public.sessions set current_count=0 where id='B';
  update public.session_bundles set active=false;
  result:=public.create_bundle_registrations_atomic_v2_candidate('fixture','G1',rows,'[]');
  if result->>'code' is distinct from 'bundle-inactive' then raise exception 'Inactive bundle accepted';end if;n:=n+1;
  update public.session_bundles set active=true;
  -- Force second insert NOT NULL failure: first insert and both capacity writes must roll back.
  result:=public.create_bundle_registrations_atomic_v2_candidate('fixture','G1',jsonb_build_array(a,b-'equipment_json'),'[]');
  if result->>'code' is distinct from 'transaction-rejected' or exists(select 1 from public.registrations)
     or exists(select 1 from public.sessions where current_count<>0) then raise exception 'Partial transaction';end if;n:=n+1;
  result:=public.create_bundle_registrations_atomic_v2_candidate('fixture','G1',rows,'[]');
  if result->>'ok' is distinct from 'true' or (select count(*) from public.registrations)<>2
     or exists(select 1 from public.registrations where payment_terms_snapshot<>'{}'::jsonb)
     or (select sum(current_count) from public.sessions)<>2 then raise exception 'Valid bundle failed: %',result;end if;n:=n+1;
  result:=public.create_bundle_registrations_atomic_v2_candidate('fixture','G2',
     jsonb_build_array(a||'{"id":"R3","bundle_group_id":"G2"}',b||'{"id":"R4","bundle_group_id":"G2"}'),'[]');
  if result->>'code' is distinct from 'duplicate-registration' or (select count(*) from public.registrations)<>2
     or (select sum(current_count) from public.sessions)<>2 then raise exception 'Duplicate retry changed data: %',result;end if;n:=n+1;
  if has_function_privilege('anon','public.create_bundle_registrations_atomic_v2_candidate(text,text,jsonb,jsonb)','execute')
     or has_function_privilege('authenticated','public.create_bundle_registrations_atomic_v2_candidate(text,text,jsonb,jsonb)','execute')
     or not has_function_privilege('service_role','public.create_bundle_registrations_atomic_v2_candidate(text,text,jsonb,jsonb)','execute') then
     raise exception 'RPC grant unsafe';end if;n:=n+1;
  raise notice '% candidate cases passed',n;
end $test$;
