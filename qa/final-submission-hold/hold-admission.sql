-- Prospective database admission guard: failed/old Worker cannot insert new contract-required records outside atomic hold.
BEGIN;
create function bl_agreement_private.assert_required_native_plans(t text,entries jsonb,plans jsonb) returns jsonb language plpgsql security definer set search_path='' as $f$
declare j jsonb;s public.sessions%rowtype;n int;allowed jsonb:='[]'::jsonb;
begin
 if t<>'tuibile' or jsonb_typeof(entries) is distinct from 'array' or jsonb_array_length(entries) not between 1 and 40 or jsonb_typeof(plans) is distinct from 'array' then raise exception 'Invalid native admission scope' using errcode='23514';end if;
 perform 1 from public.sessions x where x.tenant_id=t and x.id in (select a->'row'->>'session_id' from jsonb_array_elements(entries)a) order by x.id for update;
 for j in select a->'row' from jsonb_array_elements(entries)a loop
  select * into s from public.sessions x where x.tenant_id=t and x.id=j->>'session_id';
  if not found or j->>'tenant_id' is distinct from t or nullif(j->>'id','') is null or nullif(btrim(j->>'email'),'') is null then raise exception 'Invalid native admission row' using errcode='23514';end if;
  select count(*) into n from jsonb_array_elements(plans)x where x->>'tenant'=t and x->>'sessionId'=s.id and x->>'registrationId'=j->>'id' and lower(btrim(x->>'expectedEmail'))=lower(btrim(j->>'email'));
  if (s.agreement_required is distinct from false and n<>1) or (s.agreement_required is false and n<>0) then raise exception 'Each required new registration must have its exact signature plan' using errcode='23514';end if;
  allowed:=allowed||jsonb_build_array(jsonb_build_array(t,s.id,j->>'id',encode(sha256(convert_to(lower(btrim(j->>'email')),'UTF8')),'hex')));
 end loop;
 return allowed;
end $f$;
create function bl_agreement_private.guard_final_submission_insert() returns trigger language plpgsql security definer set search_path='' as $f$
declare g bl_agreement_private.final_submission_readiness%rowtype;sid public.sessions%rowtype;r public.coser_receipt%rowtype;allowed jsonb;admit text;sticky boolean;
begin
 if new.final_submission_pending is not null then raise exception 'Submission marker must be initialized by the exact hold transaction' using errcode='42501';end if;
 if new.tenant_id is distinct from 'tuibile' then return new;end if;
 if new.session_id='SES_46f5567c897d42a181d6' then
  -- Coser core already holds event_config; activation locks readiness then that same config.
  -- A pre-switch core completes before activation, avoiding inverse config/readiness lock order.
  select * into g from bl_agreement_private.final_submission_readiness x where x.tenant=new.tenant_id;
 else
  select * into g from bl_agreement_private.final_submission_readiness x where x.tenant=new.tenant_id for share;
 end if;
 if not found then return new;end if;
 sticky:=exists(select 1 from bl_agreement_private.submission_groups x where x.tenant=new.tenant_id) or exists(select 1 from bl_agreement_private.duo_representative_receipt x where x.tenant=new.tenant_id);
 if new.session_id='SES_46f5567c897d42a181d6' and (g.enabled or g.duo_rep_enabled or sticky) then
  if new.coser_native_core_receipt_id is null then raise exception 'New Coser intake requires current canonical admission' using errcode='42501';end if;
  select * into r from public.coser_receipt x where (x.tenant_id,x.session_id,x.id)=(new.tenant_id,new.session_id,new.coser_native_core_receipt_id);
  if not found or current_setting('bl.final_coser_admission',true) is distinct from jsonb_build_array(r.tenant_id,r.session_id,r.member_id,r.request_id,r.hmac)::text then raise exception 'New Coser intake requires the current contract admission transaction' using errcode='42501';end if;
  return new;
 end if;
 if not (g.native_enabled or g.bundle_enabled or sticky) then return new;end if;
 select * into sid from public.sessions x where (x.tenant_id,x.id)=(new.tenant_id,new.session_id) for share;
 if not found then raise exception 'New held registration session unavailable' using errcode='42501';end if;
 if sid.agreement_required is false then return new;end if;
 admit:=nullif(current_setting('bl.final_native_admission',true),'');
 if admit is not null then allowed:=admit::jsonb;end if;
 if allowed is null or not (allowed @> jsonb_build_array(jsonb_build_array(new.tenant_id,new.session_id,new.id,encode(sha256(convert_to(lower(btrim(new.email)),'UTF8')),'hex'))))
 then raise exception 'New required-contract registration must use the current signature hold' using errcode='42501';end if;
 return new;
end $f$;
create trigger bl_guard_final_submission_insert before insert on public.registrations for each row execute function bl_agreement_private.guard_final_submission_insert();
create function bl_agreement_private.guard_final_coser_entry_insert() returns trigger language plpgsql security definer set search_path='' as $f$
declare r public.coser_receipt%rowtype;
begin
 if new.tenant_id='tuibile' and new.session_id='SES_46f5567c897d42a181d6' and (exists(select 1 from bl_agreement_private.final_submission_readiness g where g.tenant=new.tenant_id and (g.enabled or g.duo_rep_enabled)) or exists(select 1 from bl_agreement_private.submission_groups x where x.tenant=new.tenant_id) or exists(select 1 from bl_agreement_private.duo_representative_receipt x where x.tenant=new.tenant_id)) then
  select * into r from public.coser_receipt x where (x.tenant_id,x.session_id,x.id,x.member_id)=(new.tenant_id,new.session_id,new.receipt_id,new.member_id);
  if not found or current_setting('bl.final_coser_admission',true) is distinct from jsonb_build_array(r.tenant_id,r.session_id,r.member_id,r.request_id,r.hmac)::text then raise exception 'New Coser receipt requires the current contract admission transaction' using errcode='42501';end if;
 end if;
 return new;
end $f$;
create trigger bl_guard_final_coser_entry_insert before insert on public.coser_entry for each row execute function bl_agreement_private.guard_final_coser_entry_insert();
create function bl_agreement_private.guard_hold_readiness_rollback() returns trigger language plpgsql security definer set search_path='' as $f$
begin
 if exists(select 1 from bl_agreement_private.submission_groups g where g.tenant=old.tenant and g.finalized_at is null and (to_jsonb(g)->>'cancelled_at') is null
  and ((g.source_kind='coser' and old.enabled and not new.enabled) or (g.source_kind='ordinary' and old.native_enabled and not new.native_enabled) or (g.source_kind='bundle' and old.bundle_enabled and not new.bundle_enabled)))
 then raise exception 'Pending signature evidence requires its current finalization route; stop new Worker intake instead' using errcode='55000';end if;
 return new;
end $f$;
create trigger bl_guard_hold_readiness_rollback before update of enabled,native_enabled,bundle_enabled on bl_agreement_private.final_submission_readiness for each row execute function bl_agreement_private.guard_hold_readiness_rollback();
revoke all on function bl_agreement_private.guard_hold_readiness_rollback(),bl_agreement_private.assert_required_native_plans(text,jsonb,jsonb),bl_agreement_private.guard_final_submission_insert(),bl_agreement_private.guard_final_coser_entry_insert() from public,anon,authenticated,service_role;

create or replace function public.bl_agreement_candidate_commit_market_hold(p_tenant_id text,p_entries jsonb,p_merges jsonb,p_group_id text,p_email text,p_signing_plans jsonb,p_hold_kind text,p_deferred_notices jsonb)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare saved jsonb;gid uuid;rows jsonb;normalized jsonb;merge_plan jsonb;merge_digest text;prior_digest text;admission jsonb;
begin
 if p_signing_plans='[]'::jsonb then
  -- Agreement-free registrations retain existing behavior.
  saved:=public.bl_agreement_candidate_commit_market(p_tenant_id,p_entries,p_merges,p_group_id,p_email,p_signing_plans);
  return saved||jsonb_build_object('submissionState','legacy','state','legacy','agreementSigningPending',false,'agreementSigningComplete',false);
 end if;
 perform bl_agreement_private.assert_native_submission_hold_ready(p_tenant_id,p_hold_kind);
 if jsonb_typeof(p_entries) is distinct from 'array' or exists(select 1 from jsonb_array_elements(p_entries)x where x->'manual' is not null) then raise exception 'Held native manual operation excluded' using errcode='23514';end if;
 if jsonb_typeof(p_merges) is distinct from 'array' then raise exception 'Invalid held merge input' using errcode='23514';end if;
 if p_merges<>'[]'::jsonb then
  if p_hold_kind<>'bundle' or nullif(btrim(p_group_id),'') is null then raise exception 'Invalid mixed held bundle' using errcode='23514';end if;
  -- Exact replay binds all old merge input, without disturbing prior accepted/payment rows.
  merge_digest:=bl_agreement_private.deferred_bundle_digest(p_merges);
  perform bl_agreement_private.lock_deferred_bundle_inputs(p_tenant_id,p_email,p_entries,p_merges);
  select g.id,d.request_digest into gid,prior_digest from bl_agreement_private.submission_groups g left join bl_agreement_private.deferred_bundle_merges d on d.group_id=g.id where (g.tenant,g.source_kind,g.source_key)=(p_tenant_id,p_hold_kind,p_group_id);
  if found and prior_digest is distinct from merge_digest then raise exception 'Mixed held bundle replay mismatch' using errcode='23514';end if;
  if not found then merge_plan:=bl_agreement_private.prepare_deferred_bundle_merge(p_tenant_id,p_email,p_group_id,p_entries,p_merges);end if;
 end if;
 select jsonb_agg(x->'row' order by ord),jsonb_agg(x||jsonb_build_object('row',bl_agreement_private.normalize_held_native_row(x->'row')) order by ord) into rows,normalized from jsonb_array_elements(p_entries) with ordinality as e(x,ord);
 admission:=bl_agreement_private.assert_required_native_plans(p_tenant_id,p_entries,p_signing_plans);
 perform set_config('bl.final_native_admission',admission::text,true);
 saved:=public.bl_agreement_candidate_commit_market(p_tenant_id,normalized,'[]'::jsonb,p_group_id,p_email,p_signing_plans);
 perform set_config('bl.final_native_admission','',true);
 if saved->>'ok' is distinct from 'true' then return saved;end if;
 if saved->>'replayed'='true' then
  select id into gid from bl_agreement_private.submission_groups where (tenant,source_kind,source_key)=(p_tenant_id,p_hold_kind,p_group_id);
  if not found then
   if p_merges<>'[]'::jsonb then raise exception 'Mixed replay is not a held submission' using errcode='23514';end if;
   return saved||jsonb_build_object('submissionState','legacy','state','legacy','agreementSigningPending',false,'agreementSigningComplete',false);
  end if;
  if exists(select 1 from bl_agreement_private.deferred_bundle_merges d where d.group_id=gid and d.request_digest is distinct from merge_digest) then raise exception 'Mixed held bundle replay mismatch' using errcode='23514';end if;
 else
  gid:=bl_agreement_private.open_native_submission_hold(p_tenant_id,p_hold_kind,p_group_id,rows,p_signing_plans,p_deferred_notices);
  if p_merges<>'[]'::jsonb then
   if merge_plan is null then raise exception 'Mixed held bundle missing quote' using errcode='23514';end if;
   insert into bl_agreement_private.deferred_bundle_merges(group_id,request_digest,proposals) values(gid,merge_digest,merge_plan);
  end if;
 end if;
 return saved||bl_agreement_private.submission_group_projection(gid);
end $f$;
create or replace function public.bl_agreement_candidate_coser_native_dates_hold(
 p_t text,p_s text,p_m text,p_req uuid,p_h text,p_entries jsonb,p_price_revision uuid,
 p_availability jsonb,p_contract_sources jsonb,p_signing_plans jsonb,p_deliveries jsonb)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare saved jsonb;gid uuid;rid uuid;
begin
 perform bl_agreement_private.assert_submission_hold_ready(p_t);
 perform set_config('bl.final_coser_admission',jsonb_build_array(p_t,p_s,p_m,p_req,p_h)::text,true);
 saved:=public.bl_agreement_candidate_coser_native_dates(p_t,p_s,p_m,p_req,p_h,p_entries,p_price_revision,p_availability,p_contract_sources,p_signing_plans,p_deliveries);
 perform set_config('bl.final_coser_admission','',true);
 if saved->>'ok' is distinct from 'true' then return saved;end if;
 rid:=(saved->>'receipt')::uuid;
 if saved->>'replayed'='true' then
  select id into gid from bl_agreement_private.submission_groups where (tenant,source_kind,source_key)=(p_t,'coser',rid::text);
  if not found then return saved||jsonb_build_object('submissionState','legacy','state','legacy','agreementSigningPending',false,'agreementSigningComplete',false);end if;
 else gid:=bl_agreement_private.open_coser_submission_hold(p_t,p_s,rid,saved->'registrations',p_signing_plans);end if;
 return saved||bl_agreement_private.submission_group_projection(gid);
end $f$;
create or replace function public.bl_agreement_candidate_coser_native_dates_rep(
 p_t text,p_s text,p_m text,p_req uuid,p_h text,p_entries jsonb,p_price_revision uuid,
 p_availability jsonb,p_contract_sources jsonb,p_signing_plans jsonb,p_deliveries jsonb)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare saved jsonb; rid uuid; staged bl_agreement_private.duo_representative_stage%rowtype; gid uuid; marker jsonb; reg_ref text; j jsonb; d jsonb; k text; role text; regid text; stamp timestamptz;
 want int; n int; expected_deliveries int; shared_document jsonb; source_version text;
begin
 if p_t is distinct from 'tuibile' or p_s is distinct from 'SES_46f5567c897d42a181d6'
 or jsonb_typeof(p_entries) is distinct from 'object' or p_entries='{}'::jsonb
 or jsonb_typeof(p_contract_sources) is distinct from 'object'
 or jsonb_typeof(p_signing_plans) is distinct from 'array'
 or jsonb_typeof(p_deliveries) is distinct from 'array'
 or jsonb_array_length(p_signing_plans)>6 or jsonb_array_length(p_deliveries)>5
 then raise exception 'Signing receipt plan invalid' using errcode='23514'; end if;
 perform 1 from bl_agreement_private.final_submission_readiness where tenant=p_t and duo_rep_enabled for share;
 if not found or not bl_agreement_private.duo_rep_ready(p_t,p_s) or not (p_entries?'duo') or p_entries?'solo' then raise exception 'Representative receipt unavailable' using errcode='42501';end if;
 perform 1 from public.coser_native_settings where (tenant_id,session_id)=(p_t,p_s) for share;
 perform 1 from public.coser_event_config where (tenant_id,session_id)=(p_t,p_s) for update;
 perform 1 from public.sessions where (tenant_id,id)=(p_t,p_s) for share;
 perform 1 from public.coser_event_option o where (o.tenant_id,o.session_id)=(p_t,p_s) order by o.kind for share;
 select * into staged from bl_agreement_private.duo_representative_stage x where (x.stage_ref,x.tenant,x.session_id,x.member_id,x.request_id,x.hash,x.rule_version)=((p_entries->'duo'->>'protected_ref')::uuid,p_t,p_s,p_m,p_req,p_h,p_entries->'duo'->>'rule_version') for update;
 if not found or not bl_agreement_private.duo_rep_doc_matches(p_t,p_s,staged.declaration->'agreement') then raise exception 'Duo representative consent missing or changed' using errcode='23514';end if;
 if p_deliveries<>'[]'::jsonb then raise exception 'Duo representative submission must not send invitations' using errcode='23514';end if;
 if exists(select 1 from jsonb_each(p_entries) x where x.key<>'duo' and x.value ? 'performer_member_id' and x.value->>'performer_member_id' is distinct from p_m) then raise exception 'Other activity roles must be the verified representative' using errcode='23514';end if;
 perform set_config('bl.duo_rep_receipt',staged.stage_ref::text,true);
 perform set_config('bl.final_coser_admission',jsonb_build_array(p_t,p_s,p_m,p_req,p_h)::text,true);
 -- Existing atomic dated receipt wrapper owns all selected-date validation, pricing, capacity, replay, and registration.
 saved:=public.coser_register_native_event_dates(p_t,p_s,p_m,p_req,p_h,p_entries,p_price_revision,p_availability);
 perform set_config('bl.duo_rep_receipt','',true);
 perform set_config('bl.final_coser_admission','',true);
 if saved->>'ok' is distinct from 'true' then return saved;end if;
 rid:=(saved->>'receipt')::uuid;
 reg_ref:='REG-COSER-'||replace(rid::text,'-','')||'-duo';
 if saved->>'replayed'='true' then
  if not exists(select 1 from bl_agreement_private.duo_representative_receipt x where (x.tenant,x.session_id,x.receipt_id,x.registration_id,x.rule_version,x.declaration)=(p_t,p_s,rid,reg_ref,staged.rule_version,staged.declaration)) then raise exception 'Historical duo cannot be reclassified' using errcode='23514';end if;
  marker:=public.bl_agreement_candidate_duo_rep_status(p_t,p_s,rid);
  select id into gid from bl_agreement_private.submission_groups where (tenant,source_kind,source_key)=(p_t,'coser',rid::text);
  return saved||jsonb_build_object('duoRepresentativeAccepted',true,'duoRepresentativeConsent',marker)||case when gid is null then jsonb_build_object('submissionState','legacy','state','legacy','agreementSigningPending',false,'agreementSigningComplete',false) else bl_agreement_private.submission_group_projection(gid) end;
 end if;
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
 want:=(select count(*) from jsonb_object_keys(p_entries))-1;
 if jsonb_array_length(p_signing_plans)<>want or
   (select count(distinct (v->>'kind',v->>'role')) from jsonb_array_elements(p_signing_plans) v)<>want then
   raise exception 'Each selected participant must have independent signing plan' using errcode='23514';end if;
 shared_document:=staged.declaration->'agreement';
 for j in select value from jsonb_array_elements(p_signing_plans) loop
  k:=j->>'kind';role:=j->>'role';source_version:=j->>'sourceRuleVersion';
  if k is null or not p_entries?k or k not in ('talent','debut','photographer')
    or role is null or role<>k
    or source_version is distinct from p_entries->k->>'rule_version'
    or source_version is distinct from p_contract_sources->k->>'version'
    or j->'agreement' is distinct from shared_document
    or j->'isRepresentative' is distinct from 'true'::jsonb or (j->>'signerId')::uuid is distinct from (staged.declaration->>'actorId')::uuid
    or (j->>'paperRequiredReason' is not null and j->>'paperRequiredReason' not in ('guardian','identity-unverified','shared-contact'))
    or (j->>'adultEligibleOn' is not null and (j->>'paperRequiredReason' is distinct from 'guardian' or j->>'adultEligibleOn' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or (j->>'adultEligibleOn')::date<=(statement_timestamp() at time zone 'Asia/Taipei')::date))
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
 -- Actual duo canonical mapping retained; zero online participant scopes for the duo itself.
 if not exists(select 1 from public.registrations r join public.coser_entry e on (r.tenant_id,r.session_id,r.coser_native_core_receipt_id,r.coser_native_core_kind)=(e.tenant_id,e.session_id,e.receipt_id,e.kind)
  where (r.tenant_id,r.session_id,r.id,r.coser_native_core_receipt_id,r.coser_native_core_kind)=(p_t,p_s,reg_ref,rid,'duo') and e.member_id=p_m and e.rule_version=staged.rule_version and e.protected_ref=staged.stage_ref and e.contest_native_reg_id=r.id)
 then raise exception 'Missing actual representative native registration' using errcode='23514';end if;
 if exists(select 1 from bl_agreement_private.signing_scopes x where (x.tenant,x.session_id,x.registration_id)=(p_t,p_s,reg_ref)) then raise exception 'Duo representative flow must not create signature scopes' using errcode='23514';end if;
 insert into bl_agreement_private.duo_representative_receipt(receipt_id,tenant,session_id,registration_id,rule_version,accepted_at,declaration)
 values(rid,p_t,p_s,reg_ref,staged.rule_version,staged.accepted_at,staged.declaration);
 marker:=public.bl_agreement_candidate_duo_rep_status(p_t,p_s,rid);
 if want>0 then
  perform bl_agreement_private.assert_submission_hold_ready(p_t);
  gid:=bl_agreement_private.open_coser_submission_hold(p_t,p_s,rid,saved->'registrations',p_signing_plans);
 end if;
 return saved||jsonb_build_object('duoRepresentativeAccepted',true,'duoRepresentativeConsent',marker)||case when gid is null then jsonb_build_object('submissionState','legacy','state','legacy','agreementSigningPending',false,'agreementSigningComplete',false) else bl_agreement_private.submission_group_projection(gid) end;
end $f$;
COMMIT;
