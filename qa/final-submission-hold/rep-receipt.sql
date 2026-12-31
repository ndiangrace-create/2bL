-- Isolated representative v3 canonical receipt. No legacy backfill, partner signatures, invite or payment changes.
-- Requires private-proof.sql + invite/app adapter migrations; apply only in synthetic fixture.
begin;
create function public.bl_agreement_candidate_coser_native_dates_rep(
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
 -- Existing atomic dated receipt wrapper owns all selected-date validation, pricing, capacity, replay, and registration.
 saved:=public.coser_register_native_event_dates(p_t,p_s,p_m,p_req,p_h,p_entries,p_price_revision,p_availability);
 perform set_config('bl.duo_rep_receipt','',true);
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
revoke all on function public.bl_agreement_candidate_coser_native_dates_rep(text,text,text,uuid,text,jsonb,uuid,jsonb,jsonb,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.bl_agreement_candidate_coser_native_dates_rep(text,text,text,uuid,text,jsonb,uuid,jsonb,jsonb,jsonb,jsonb) to service_role;
commit;

