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
    (jsonb_build_array(a,b||'{"payment_status":"已繳費"}'::jsonb),'new-row-finance-invalid'),
    (jsonb_build_array(a,b||'{"payment_status":"免費"}'::jsonb),'new-row-finance-invalid'),
    (jsonb_build_array(a,b||'{"review_status":"已取消"}'::jsonb),'new-row-finance-invalid'),
    (jsonb_build_array(a,b||'{"amount":-1,"total_amount":-1}'::jsonb),'new-row-finance-invalid'),
    (jsonb_build_array(a,b||'{"total_amount":1151}'::jsonb),'new-row-finance-invalid'),
    (jsonb_build_array(a,b||'{"deposit":-1}'::jsonb),'new-row-finance-invalid'),
    (jsonb_build_array(a,b||'{"addon_amount":-1}'::jsonb),'new-row-finance-invalid'),
    (jsonb_build_array(a,b||'{"deposit":1000,"addon_amount":200}'::jsonb),'new-row-finance-invalid'),
    (jsonb_build_array(a,b||'{"amount":"NaN"}'::jsonb),'new-row-finance-invalid'),
    (jsonb_build_array(a,b-'total_amount'),'new-row-finance-invalid'),
    (jsonb_build_array(a,b||'{"paid_amount":"0"}'::jsonb),'new-row-finance-invalid'),
    (jsonb_build_array(a,b||'{"event_id":"WRONG"}'::jsonb),'event-binding-changed'),
    (jsonb_build_array(a,b||'{"checkin_status":"已報到"}'::jsonb),'new-row-lifecycle-invalid'),
    (jsonb_build_array(a,b||'{"clear_status":"已清場"}'::jsonb),'new-row-lifecycle-invalid'),
    (jsonb_build_array(a,b||'{"deposit_refunded":"已退押金"}'::jsonb),'new-row-lifecycle-invalid'),
    (jsonb_build_array(a,b||'{"stall_number":"A01"}'::jsonb),'new-row-lifecycle-invalid'),
    (jsonb_build_array(a,b||'{"seat_choice_status":"locked"}'::jsonb),'new-row-lifecycle-invalid'),
    (jsonb_build_array(a,b||'{"seat_choice_intent":"unknown"}'::jsonb),'new-row-lifecycle-invalid'),
    (jsonb_build_array(a,b||'{"invoice_status":"已開立"}'::jsonb),'new-row-lifecycle-invalid'),
    (jsonb_build_array(a,b||'{"reminder_sent":true}'::jsonb),'new-row-lifecycle-invalid'),
    (jsonb_build_array(a,b||'{"checkin_status":null}'::jsonb),'new-row-lifecycle-invalid'),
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
  update public.sessions set event_id='EVENT_NEW' where id='B';
  result:=public.create_bundle_registrations_atomic_v2_candidate('fixture','G1',rows,'[]');
  if result->>'code' is distinct from 'event-binding-changed' or exists(select 1 from public.registrations)
     or exists(select 1 from public.sessions where current_count<>0) then raise exception 'Changed event binding accepted: %',result;end if;n:=n+1;
  update public.sessions set event_id=' null ' where id='B';
  -- Force second insert NOT NULL failure: first insert and both capacity writes must roll back.
  result:=public.create_bundle_registrations_atomic_v2_candidate('fixture','G1',jsonb_build_array(a,b-'equipment_json'),'[]');
  if result->>'code' is distinct from 'transaction-rejected' or exists(select 1 from public.registrations)
     or exists(select 1 from public.sessions where current_count<>0) then raise exception 'Partial transaction';end if;n:=n+1;
  result:=public.create_bundle_registrations_atomic_v2_candidate('fixture','G1',rows,'[]');
  if result->>'ok' is distinct from 'true' or (select count(*) from public.registrations)<>2
     or exists(select 1 from public.registrations where payment_terms_snapshot<>'{}'::jsonb
        or event_id is not null or checkin_status is distinct from '未報到'
        or clear_status is distinct from '未清場' or deposit_refunded is distinct from '未退押金'
        or stall_number is distinct from '' or seat_choice_status is distinct from 'pending'
        or seat_choice_intent is distinct from 'auto' or invoice_status is distinct from '' or reminder_sent is distinct from false)
     or (select sum(current_count) from public.sessions)<>2 then raise exception 'Valid bundle failed: %',result;end if;n:=n+1;
  result:=public.create_bundle_registrations_atomic_v2_candidate('fixture','G2',
     jsonb_build_array(a||'{"id":"R3","bundle_group_id":"G2"}',b||'{"id":"R4","bundle_group_id":"G2"}'),'[]');
  if result->>'code' is distinct from 'duplicate-registration' or (select count(*) from public.registrations)<>2
     or (select sum(current_count) from public.sessions)<>2 then raise exception 'Duplicate retry changed data: %',result;end if;n:=n+1;
  -- Different email, different bundle, disjoint sessions: group reuse must still fail.
  insert into public.sessions(id,tenant_id,max_stalls) values ('D','fixture',2),('E','fixture',2);
  insert into public.session_bundles values ('OTHERPAIR','fixture','D,E',true);
  variant:=jsonb_build_array(a||'{"id":"R5","session_id":"D","bundle_id":"OTHERPAIR","email":"other@example.invalid","member_id":"other@example.invalid"}'::jsonb,
    b||'{"id":"R6","session_id":"E","bundle_id":"OTHERPAIR","email":"other@example.invalid","member_id":"other@example.invalid"}'::jsonb);
  result:=public.create_bundle_registrations_atomic_v2_candidate('fixture','G1',variant,'[]');
  if result->>'code' is distinct from 'bundle-group-already-used' or (select count(*) from public.registrations)<>2
     or (select sum(current_count) from public.sessions)<>2 then raise exception 'Disjoint group reuse: %',result;end if;n:=n+1;
  update public.registrations set review_status='已取消',transfer_status='已退款',bundle_group_id=' G1 ' where tenant_id='fixture';
  result:=public.create_bundle_registrations_atomic_v2_candidate('fixture','G1',variant,'[]');
  if result->>'code' is distinct from 'bundle-group-already-used' or (select count(*) from public.registrations)<>2
     or (select sum(current_count) from public.sessions)<>2 then raise exception 'Historical group reuse: %',result;end if;n:=n+1;
  result:=public.create_bundle_registrations_atomic_v2_candidate('fixture',' G1 ',variant,'[]');
  if result->>'code' is distinct from 'identity-required' then raise exception 'Uncanonical group accepted: %',result;end if;n:=n+1;
  -- A separate tenant with the same group key must not be blocked.
  insert into public.sessions(id,tenant_id,max_stalls) values ('F','other',2);
  insert into public.session_bundles values ('OTHER_TENANT','other','C,F',true);
  result:=public.create_bundle_registrations_atomic_v2_candidate('other','G1',
    jsonb_build_array(a||'{"id":"R7","tenant_id":"other","session_id":"C","bundle_id":"OTHER_TENANT"}'::jsonb,
                     b||'{"id":"R8","tenant_id":"other","session_id":"F","bundle_id":"OTHER_TENANT"}'::jsonb),'[]');
  if result->>'ok' is distinct from 'true' or (select count(*) from public.registrations where tenant_id='other')<>2
     or (select count(*) from public.registrations where tenant_id='fixture')<>2 then raise exception 'Tenant isolation failed: %',result;end if;n:=n+1;
  -- Day limit may be full while overall capacity remains.
  insert into public.sessions(id,tenant_id,max_stalls,dates_json) values
    ('DAY_A','dayfixture',20,'[{"date":"2027-01-16","limit":2},{"date":"2027-01-17","limit":2}]'),
    ('DAY_B','dayfixture',20,'[{"date":"2027-01-18","limit":2}]');
  insert into public.session_bundles values ('DAYPAIR','dayfixture','DAY_A,DAY_B',true);
  a:=a||'{"id":"DAY1","tenant_id":"dayfixture","bundle_id":"DAYPAIR","bundle_group_id":"DAYG","session_id":"DAY_A","selected_dates_json":["2027-01-16"]}';
  b:=b||'{"id":"DAY2","tenant_id":"dayfixture","bundle_id":"DAYPAIR","bundle_group_id":"DAYG","session_id":"DAY_B","selected_dates_json":["2027-01-18"]}';
  rows:=jsonb_build_array(a,b);
  for variant,expected in select * from (values
    (jsonb_build_array(a||'{"selected_dates_json":["2027-01-16","2027-01-16"]}',b),'day-selection-invalid'),
    (jsonb_build_array(a||'{"selected_dates_json":["2027-01-19"]}',b),'day-selection-invalid'),
    (jsonb_build_array(a||'{"selected_dates_json":{}}',b),'day-config-invalid')
  ) cases(v,e) loop
    result:=public.create_bundle_registrations_atomic_v2_candidate('dayfixture','DAYG',variant,'[]');
    if result->>'code' is distinct from expected then raise exception 'Day case expected %, got %',expected,result;end if;n:=n+1;
  end loop;
  insert into public.registrations(id,tenant_id,session_id,email,stall_count,selected_dates_json)
    values ('DAYOLD','dayfixture','DAY_A','old@example.invalid',2,'[]');
  update public.sessions set current_count=2 where id='DAY_A';
  result:=public.create_bundle_registrations_atomic_v2_candidate('dayfixture','DAYG',rows,'[]');
  if result->>'code' is distinct from 'day-capacity-exceeded' or
     (select count(*) from public.registrations where tenant_id='dayfixture')<>1 or
     (select sum(current_count) from public.sessions where tenant_id='dayfixture')<>2 then
    raise exception 'Legacy day capacity or atomicity failed: %',result;end if;n:=n+1;
  update public.registrations set selected_dates_json='["2027-01-17"]' where id='DAYOLD';
  result:=public.create_bundle_registrations_atomic_v2_candidate('dayfixture','DAYG',jsonb_build_array(a||'{"selected_dates_json":[]}',b),'[]');
  if result->>'code' is distinct from 'day-capacity-exceeded' then raise exception 'All-day capacity failed: %',result;end if;n:=n+1;
  result:=public.create_bundle_registrations_atomic_v2_candidate('dayfixture','DAYG',rows,'[]');
  if result->>'ok' is distinct from 'true' or
     (select count(*) from public.registrations where tenant_id='dayfixture')<>3 or
     (select sum(current_count) from public.sessions where tenant_id='dayfixture')<>4 then
    raise exception 'Independent day incorrectly blocked: %',result;end if;n:=n+1;
  if has_function_privilege('anon','public.create_bundle_registrations_atomic_v2_candidate(text,text,jsonb,jsonb)','execute')
     or has_function_privilege('authenticated','public.create_bundle_registrations_atomic_v2_candidate(text,text,jsonb,jsonb)','execute')
     or not has_function_privilege('service_role','public.create_bundle_registrations_atomic_v2_candidate(text,text,jsonb,jsonb)','execute') then
     raise exception 'RPC grant unsafe';end if;n:=n+1;
  raise notice '% candidate cases passed',n;
end $test$;
