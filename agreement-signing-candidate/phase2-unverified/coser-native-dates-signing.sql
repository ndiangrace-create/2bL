-- Isolated current canonical Coser date-native signing wrapper. No legacy rows or receipt/payment changes.
-- Requires private-proof.sql + invite/app adapter migrations; apply only in synthetic fixture.
begin;
create function public.bl_agreement_candidate_coser_native_dates(
 p_t text,p_s text,p_m text,p_req uuid,p_h text,p_entries jsonb,p_price_revision uuid,
 p_availability jsonb,p_contract_sources jsonb,p_signing_plans jsonb,p_deliveries jsonb)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare saved jsonb; rid uuid; j jsonb; d jsonb; k text; role text; regid text; stamp timestamptz;
 want int; n int; expected_deliveries int; shared_document jsonb; source_version text;
begin
 if p_t is distinct from 'tuibile' or p_s is distinct from 'SES_46f5567c897d42a181d6'
 or jsonb_typeof(p_entries) is distinct from 'object' or p_entries='{}'::jsonb
 or jsonb_typeof(p_contract_sources) is distinct from 'object'
 or jsonb_typeof(p_signing_plans) is distinct from 'array'
 or jsonb_typeof(p_deliveries) is distinct from 'array'
 or jsonb_array_length(p_signing_plans)>6 or jsonb_array_length(p_deliveries)>5
 then raise exception 'Signing receipt plan invalid' using errcode='23514'; end if;
 -- Existing atomic dated receipt wrapper owns all selected-date validation, pricing, capacity, replay, and registration.
 saved:=public.coser_register_native_event_dates(p_t,p_s,p_m,p_req,p_h,p_entries,p_price_revision,p_availability);
 if saved->>'ok' is distinct from 'true' or saved->>'replayed'='true' then return saved; end if;
 rid:=(saved->>'receipt')::uuid;
 -- Same transaction retains the canonical native lock order; validate shared formal contract source across all roles.
 perform 1 from public.coser_event_option o where (o.tenant_id,o.session_id)=(p_t,p_s) and o.kind in ('solo','duo','talent','debut','photographer') order by o.kind for share;
 select count(*) into n from public.coser_event_option o
  where (o.tenant_id,o.session_id)=(p_t,p_s) and o.kind in ('solo','duo','talent','debut','photographer')
  and o.rule_version is not distinct from p_contract_sources->o.kind->>'version'
  and o.rule_text is not distinct from p_contract_sources->o.kind->>'rule';
 if n<>5 or (select count(*) from jsonb_object_keys(p_contract_sources))<>5 then
   raise exception 'Canonical group contract changed' using errcode='23514'; end if;
 if not exists(select 1 from public.coser_receipt r join public.coser_native_core_receipts c
  on (c.tenant_id,c.session_id,c.receipt_id,c.member_id)=(r.tenant_id,r.session_id,r.id,r.member_id)
  where (r.tenant_id,r.session_id,r.id,r.member_id,r.request_id,r.hmac)=(p_t,p_s,rid,p_m,p_req,p_h)) then
   raise exception 'Canonical receipt identity mismatch' using errcode='23514';end if;
 want:=(select count(*) from jsonb_object_keys(p_entries))+case when p_entries?'duo' then 1 else 0 end;
 if jsonb_array_length(p_signing_plans)<>want or
   (select count(distinct (v->>'kind',v->>'role')) from jsonb_array_elements(p_signing_plans) v)<>want then
   raise exception 'Each selected participant must have independent signing plan' using errcode='23514';end if;
 shared_document:=p_signing_plans->0->'agreement';
 for j in select value from jsonb_array_elements(p_signing_plans) loop
  k:=j->>'kind';role:=j->>'role';source_version:=j->>'sourceRuleVersion';
  if k is null or not p_entries?k or k not in ('solo','duo','talent','debut','photographer')
    or role is null or (case when k='duo' then role not in ('duo-1','duo-2') else role<>k end)
    or source_version is distinct from p_entries->k->>'rule_version'
    or source_version is distinct from p_contract_sources->k->>'version'
    or j->'agreement' is distinct from shared_document
    or jsonb_typeof(j->'isRepresentative') is distinct from 'boolean'
    or (j->>'paperRequiredReason' is not null and j->>'paperRequiredReason' not in ('guardian','identity-unverified','shared-contact'))
    or (j->>'adultEligibleOn' is not null and (j->>'paperRequiredReason' is distinct from 'guardian' or j->>'adultEligibleOn' !~ '^\\d{4}-\\d{2}-\\d{2}
  then raise exception 'Invalid scoped signed agreement plan' using errcode='23514';end if;
  regid:='REG-COSER-'||replace(rid::text,'-','')||'-'||k;
  if not exists(select 1 from jsonb_array_elements(saved->'registrations') x where x->>'kind'=k and x->>'registrationId'=regid) then
   raise exception 'Missing canonical native registration mapping' using errcode='23514';end if;
  select r.created_at into stamp from public.registrations r join public.coser_entry e
   on (r.tenant_id,r.session_id,r.coser_native_core_receipt_id,r.coser_native_core_kind)=(e.tenant_id,e.session_id,e.receipt_id,e.kind)
   where (r.tenant_id,r.session_id,r.id,r.coser_native_core_receipt_id,r.coser_native_core_kind)=(p_t,p_s,regid,rid,k)
     and e.member_id=p_m and e.rule_version=source_version and e.contest_native_reg_id=r.id;
  if not found or stamp is null then raise exception 'Missing actual canonical registration row' using errcode='23514';end if;
  insert into bl_agreement_private.signing_scopes(id,tenant,session_id,registration_id,role,signer_id,signer_label,document,enabled,source_registration_created_at,paper_required_reason,source_rule_version,adult_eligible_on)
  values((j->>'scopeId')::uuid,p_t,p_s,regid,role,(j->>'signerId')::uuid,j->>'signerLabel',shared_document,true,stamp,j->>'paperRequiredReason',source_version,(j->>'adultEligibleOn')::date);
 end loop;
 if p_entries?'duo' and (select count(distinct x.signer_id) from bl_agreement_private.signing_scopes x where x.tenant=p_t and x.session_id=p_s
 and x.registration_id='REG-COSER-'||replace(rid::text,'-','')||'-duo' and x.role in ('duo-1','duo-2'))<>2 then
  raise exception 'Duo signer identities must be distinct' using errcode='23514';end if;
 -- Every adult non-representative has exactly one private independent invitation; minor paper-only has no electronic invite.
 select count(*) into expected_deliveries from jsonb_array_elements(p_signing_plans) v
 where v->'isRepresentative'='false'::jsonb and v->>'paperRequiredReason' is null;
 if jsonb_array_length(p_deliveries)<>expected_deliveries or
  (select count(distinct v->>'scopeId') from jsonb_array_elements(p_deliveries) v)<>expected_deliveries then
   raise exception 'Independent signer invitation must commit with receipt' using errcode='23514';end if;
 for d in select value from jsonb_array_elements(p_deliveries) loop
  if d->>'tenant' is distinct from p_t or d->>'sessionId' is distinct from p_s
   or not exists(select 1 from jsonb_array_elements(p_signing_plans) v where v->>'scopeId'=d->>'scopeId'
     and v->>'role'=d->>'role' and v->>'signerId'=d->>'signerId' and v->'isRepresentative'='false'::jsonb and v->>'paperRequiredReason' is null)
   or not bl_agreement_private.queue_invite(d) then
   raise exception 'Invalid independent signer invitation' using errcode='23514';end if;
 end loop;
 return saved;
end $f$;
revoke all on function public.bl_agreement_candidate_coser_native_dates(text,text,text,uuid,text,jsonb,uuid,jsonb,jsonb,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.bl_agreement_candidate_coser_native_dates(text,text,text,uuid,text,jsonb,uuid,jsonb,jsonb,jsonb,jsonb) to service_role;
commit;
 or (j->>'adultEligibleOn')::date<=(statement_timestamp() at time zone 'Asia/Taipei')::date))
  then raise exception 'Invalid scoped signed agreement plan' using errcode='23514';end if;
  regid:='REG-COSER-'||replace(rid::text,'-','')||'-'||k;
  if not exists(select 1 from jsonb_array_elements(saved->'registrations') x where x->>'kind'=k and x->>'registrationId'=regid) then
   raise exception 'Missing canonical native registration mapping' using errcode='23514';end if;
  select r.created_at into stamp from public.registrations r join public.coser_entry e
   on (r.tenant_id,r.session_id,r.coser_native_core_receipt_id,r.coser_native_core_kind)=(e.tenant_id,e.session_id,e.receipt_id,e.kind)
   where (r.tenant_id,r.session_id,r.id,r.coser_native_core_receipt_id,r.coser_native_core_kind)=(p_t,p_s,regid,rid,k)
     and e.member_id=p_m and e.rule_version=source_version and e.contest_native_reg_id=r.id;
  if not found or stamp is null then raise exception 'Missing actual canonical registration row' using errcode='23514';end if;
  insert into bl_agreement_private.signing_scopes(id,tenant,session_id,registration_id,role,signer_id,signer_label,document,enabled,source_registration_created_at,paper_required_reason,source_rule_version)
  values((j->>'scopeId')::uuid,p_t,p_s,regid,role,(j->>'signerId')::uuid,j->>'signerLabel',shared_document,true,stamp,j->>'paperRequiredReason',source_version);
 end loop;
 if p_entries?'duo' and (select count(distinct x.signer_id) from bl_agreement_private.signing_scopes x where x.tenant=p_t and x.session_id=p_s
 and x.registration_id='REG-COSER-'||replace(rid::text,'-','')||'-duo' and x.role in ('duo-1','duo-2'))<>2 then
  raise exception 'Duo signer identities must be distinct' using errcode='23514';end if;
 -- Every adult non-representative has exactly one private independent invitation; minor paper-only has no electronic invite.
 select count(*) into expected_deliveries from jsonb_array_elements(p_signing_plans) v
 where v->'isRepresentative'='false'::jsonb and v->>'paperRequiredReason' is null;
 if jsonb_array_length(p_deliveries)<>expected_deliveries or
  (select count(distinct v->>'scopeId') from jsonb_array_elements(p_deliveries) v)<>expected_deliveries then
   raise exception 'Independent signer invitation must commit with receipt' using errcode='23514';end if;
 for d in select value from jsonb_array_elements(p_deliveries) loop
  if d->>'tenant' is distinct from p_t or d->>'sessionId' is distinct from p_s
   or not exists(select 1 from jsonb_array_elements(p_signing_plans) v where v->>'scopeId'=d->>'scopeId'
     and v->>'role'=d->>'role' and v->>'signerId'=d->>'signerId' and v->'isRepresentative'='false'::jsonb and v->>'paperRequiredReason' is null)
   or not bl_agreement_private.queue_invite(d) then
   raise exception 'Invalid independent signer invitation' using errcode='23514';end if;
 end loop;
 return saved;
end $f$;
revoke all on function public.bl_agreement_candidate_coser_native_dates(text,text,text,uuid,text,jsonb,uuid,jsonb,jsonb,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.bl_agreement_candidate_coser_native_dates(text,text,text,uuid,text,jsonb,uuid,jsonb,jsonb,jsonb,jsonb) to service_role;
commit;
