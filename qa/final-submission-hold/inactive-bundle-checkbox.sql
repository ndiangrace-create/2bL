-- Isolated additive checkbox bundle migration; keep all five prospective readiness flags disabled.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='45s';
DO $preflight$
BEGIN
 IF (SELECT count(*) FROM bl_agreement_private.final_submission_readiness WHERE tenant='tuibile' AND NOT enabled AND NOT native_enabled AND NOT bundle_enabled AND NOT duo_rep_enabled AND NOT cancel_enabled)<>1 OR (SELECT enabled FROM bl_agreement_private.production_readiness WHERE tenant='tuibile' AND revision='2bl-signing-production-v1-20261231') IS DISTINCT FROM true OR (SELECT enabled FROM public.coser_native_attendance_readiness WHERE (tenant_id,session_id)=('tuibile','SES_46f5567c897d42a181d6')) IS DISTINCT FROM true OR (SELECT accepting FROM public.coser_event_config WHERE (tenant_id,session_id)=('tuibile','SES_46f5567c897d42a181d6')) IS DISTINCT FROM true THEN RAISE EXCEPTION 'Prior or prospective readiness differs';END IF;
 IF EXISTS(SELECT 1 FROM bl_agreement_private.submission_groups) OR EXISTS(SELECT 1 FROM bl_agreement_private.duo_representative_receipt) OR EXISTS(SELECT 1 FROM bl_agreement_private.manual_registration_consent) OR EXISTS(SELECT 1 FROM bl_agreement_private.coser_rule_revision_history) OR to_regclass('bl_agreement_private.bundle_checkbox_receipts') IS NOT NULL OR to_regclass('bl_agreement_private.bundle_checkbox_consents') IS NOT NULL THEN RAISE EXCEPTION 'Prospective evidence or checkbox schema already present';END IF;
 IF md5(pg_get_functiondef(to_regprocedure('public.commit_market_registration(text,jsonb,jsonb,text,text)'))) IS DISTINCT FROM 'bf356854e82b8c7b194febbb6febb191' THEN RAISE EXCEPTION 'Existing atomic market registration core changed';END IF;
 PERFORM 1 FROM bl_agreement_private.final_submission_readiness WHERE tenant='tuibile' AND NOT enabled AND NOT native_enabled AND NOT bundle_enabled AND NOT duo_rep_enabled AND NOT cancel_enabled FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Prospective gate CAS conflict';END IF;
END $preflight$;
-- Prospective native bundle checkbox acceptance, distinct from an electronic signature; no retroactive evidence.
CREATE TABLE bl_agreement_private.bundle_checkbox_receipts(
 tenant text not null check(tenant='tuibile'),group_id text not null,actor_id uuid not null,
 proposal_digest text not null check(proposal_digest~'^[a-f0-9]{64}$'),
 consent_count integer not null check(consent_count between 0 and 40),accepted_at timestamptz not null default clock_timestamp(),
 primary key(tenant,group_id));
ALTER TABLE bl_agreement_private.bundle_checkbox_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON bl_agreement_private.bundle_checkbox_receipts FROM public,anon,authenticated,service_role;
CREATE TABLE bl_agreement_private.bundle_checkbox_consents(
 tenant text not null,group_id text not null,registration_id text not null,session_id text not null,
 actor_id uuid not null, document jsonb not null,source text not null check(source='member-checkbox-agreement'),
 leg_kind text not null check(leg_kind in ('new','merge')),accepted_at timestamptz not null,
 primary key(tenant,group_id,registration_id),foreign key(tenant,group_id) references bl_agreement_private.bundle_checkbox_receipts(tenant,group_id));
ALTER TABLE bl_agreement_private.bundle_checkbox_consents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON bl_agreement_private.bundle_checkbox_consents FROM public,anon,authenticated,service_role;
-- Bundle-enabled now means checkbox route, not an old signing hold. Existing dormant hold is never newly created.
CREATE OR REPLACE FUNCTION bl_agreement_private.assert_native_submission_hold_ready(t text,k text) returns void language plpgsql security definer set search_path='' as $f$
begin
 if k='bundle' then raise exception 'Bundle registration now uses checkbox consent' using errcode='42501';end if;
 perform 1 from bl_agreement_private.final_submission_readiness r where r.tenant=t and k='ordinary' and r.native_enabled for share;
 if not found then raise exception 'Native final submission hold not ready' using errcode='42501';end if;
end $f$;
CREATE FUNCTION public.bl_agreement_candidate_bundle_checkbox_readiness(p_t text) returns jsonb language sql stable security definer set search_path='' as $f$
 select jsonb_build_object('ready',exists(select 1 from bl_agreement_private.final_submission_readiness r where r.tenant=p_t and r.bundle_enabled),'tenant',p_t,'kind','bundle-checkbox')
$f$;
REVOKE ALL ON FUNCTION public.bl_agreement_candidate_bundle_checkbox_readiness(text) FROM public,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.bl_agreement_candidate_bundle_checkbox_readiness(text) TO service_role;
CREATE OR REPLACE FUNCTION public.bl_agreement_candidate_native_hold_readiness(p_t text,p_kind text) returns jsonb language sql stable security definer set search_path='' as $f$
 select jsonb_build_object('ready',p_kind='ordinary' and exists(select 1 from bl_agreement_private.final_submission_readiness r where r.tenant=p_t and r.native_enabled),'tenant',p_t,'kind',p_kind)
$f$;
-- Existing stale merge-only path has no INSERT; enforce exact transaction admission for a newly associated required-contract registration.
CREATE FUNCTION bl_agreement_private.guard_bundle_checkbox_merge() returns trigger language plpgsql security definer set search_path='' as $f$
declare ok boolean;required boolean;v text;
begin
 if new.tenant_id is distinct from 'tuibile' or nullif(new.bundle_group_id,'') is null or new.bundle_group_id is not distinct from old.bundle_group_id then return new;end if;
 select r.bundle_enabled or exists(select 1 from bl_agreement_private.bundle_checkbox_receipts x where x.tenant=new.tenant_id) into ok from bl_agreement_private.final_submission_readiness r where r.tenant=new.tenant_id;
 if not coalesce(ok,false) then return new;end if;
 select s.agreement_required into required from public.sessions s where (s.tenant_id,s.id)=(new.tenant_id,new.session_id);
 if not found then raise exception 'Bundle agreement session missing' using errcode='42501';end if;
 if required is false then return new;end if;
 v:=nullif(current_setting('bl.bundle_checkbox_admission',true),'');
 if v is null or not (v::jsonb @> jsonb_build_array(jsonb_build_array(new.tenant_id,new.session_id,new.id,new.bundle_group_id))) then raise exception 'Required bundle merge must use current checkbox consent' using errcode='42501';end if;
 return new;
end $f$;
CREATE TRIGGER bl_guard_bundle_checkbox_merge BEFORE UPDATE OF bundle_group_id ON public.registrations FOR EACH ROW EXECUTE FUNCTION bl_agreement_private.guard_bundle_checkbox_merge();
REVOKE ALL ON FUNCTION bl_agreement_private.guard_bundle_checkbox_merge() FROM public,anon,authenticated,service_role;
CREATE FUNCTION public.bl_agreement_candidate_commit_market_bundle_checkbox(p_tenant_id text,p_entries jsonb,p_merges jsonb,p_group_id text,p_email text,p_checkbox_consent jsonb) returns jsonb language plpgsql security definer set search_path='' as $f$
declare all_legs jsonb; j jsonb; c jsonb; sid text; rid text; bid text; leg_kind text; need boolean; n integer; actor uuid; common_actor uuid; fp text; oldr public.registrations%rowtype; prior bl_agreement_private.bundle_checkbox_receipts%rowtype; saved jsonb; stamp timestamptz; native_admit jsonb:='[]';bundle_admit jsonb:='[]';
begin
 if p_tenant_id is distinct from 'tuibile' or nullif(btrim(p_group_id),'') is null or length(p_group_id)>160 or nullif(btrim(p_email),'') is null or jsonb_typeof(p_entries) is distinct from 'array' or jsonb_typeof(p_merges) is distinct from 'array' or jsonb_typeof(p_checkbox_consent) is distinct from 'array' or jsonb_array_length(p_entries)+jsonb_array_length(p_merges) not between 1 and 40 or jsonb_array_length(p_checkbox_consent)>40 then raise exception 'Invalid bundle consent scope' using errcode='23514';end if;
 if exists(select 1 from jsonb_array_elements(p_entries) x where x ? 'manual' or x ? 'manualCapability') then raise exception 'Bundle consent cannot use manual registration' using errcode='23514';end if;
 select coalesce(jsonb_agg(x),'[]'::jsonb) into all_legs from (select jsonb_build_object('kind','new','reg',x->'row'->>'id','session',x->'row'->>'session_id','bundle',x->'row'->>'bundle_id','group',x->'row'->>'bundle_group_id','owner',lower(btrim(x->'row'->>'email')),'amount',x->'row'->'amount','total',x->'row'->'total_amount','payment',x->'row'->'payment_status','quantity',x->'row'->'stall_count','dates',x->'row'->'selected_dates_json','items',x->'row'->'custom_fields_json') x from jsonb_array_elements(p_entries) e(x)
 union all select jsonb_build_object('kind','merge','reg',x->>'id','session',x->>'_sessionId','bundle',x->>'bundle_id','group',x->>'bundle_group_id','owner',lower(btrim(p_email)),'amount',x->'amount','total',x->'total_amount','payment',x->'payment_status') from jsonb_array_elements(p_merges) e(x)) a;
 if exists(select 1 from jsonb_array_elements(all_legs) x where nullif(x->>'reg','') is null or nullif(x->>'session','') is null or x->>'session'='SES_46f5567c897d42a181d6' or nullif(x->>'bundle','') is null or x->>'group' is distinct from p_group_id or x->>'owner' is distinct from lower(btrim(p_email))) or (select count(distinct x->>'reg') from jsonb_array_elements(all_legs)x)<>jsonb_array_length(all_legs) or (select count(distinct x->>'bundle') from jsonb_array_elements(all_legs)x)<>1 then raise exception 'Bundle leg identity mismatch' using errcode='23514';end if;
 perform 1 from bl_agreement_private.final_submission_readiness r where r.tenant=p_tenant_id and r.bundle_enabled for share;
 if not found then raise exception 'Bundle checkbox consent unavailable' using errcode='42501';end if;
 perform 1 from public.sessions s where s.tenant_id=p_tenant_id and s.id in (select x->>'session' from jsonb_array_elements(all_legs)x) order by s.id for update;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_tenant_id||':'||lower(btrim(p_email)),0));
 -- Every submitted consent is explicitly scoped to an actual leg and the same verified member actor.
 for c in select value from jsonb_array_elements(p_checkbox_consent) loop
  actor:=(c->>'actorId')::uuid;
  if actor is null or c->>'tenant' is distinct from p_tenant_id or c->>'source' is distinct from 'member-checkbox-agreement' or c->'confirmed' is distinct from 'true'::jsonb or (c-array['tenant','sessionId','registrationId','actorId','agreement','source','confirmed'])<>'{}'::jsonb or not exists(select 1 from jsonb_array_elements(all_legs)x where (x->>'session',x->>'reg')=(c->>'sessionId',c->>'registrationId')) or (common_actor is not null and common_actor<>actor) then raise exception 'Invalid bundle checkbox evidence' using errcode='23514';end if;
  common_actor:=actor;
 end loop;
 -- Bind the entire meaningful leg quote and exact checked document set, not mutable server timestamps/snapshots.
 fp:=encode(sha256(convert_to(jsonb_build_array(p_tenant_id,p_group_id,lower(btrim(p_email)),(select jsonb_agg(x order by x->>'reg') from jsonb_array_elements(all_legs)x),coalesce((select jsonb_agg(x order by x->>'registrationId') from jsonb_array_elements(p_checkbox_consent)x),'[]'::jsonb))::text,'UTF8')),'hex');
 select * into prior from bl_agreement_private.bundle_checkbox_receipts x where (x.tenant,x.group_id)=(p_tenant_id,p_group_id) for update;
 if found then
  if prior.proposal_digest is distinct from fp or prior.actor_id is distinct from common_actor or prior.consent_count<>jsonb_array_length(p_checkbox_consent) then raise exception 'Bundle checkbox replay mismatch' using errcode='23514';end if;
  saved:=public.commit_market_registration(p_tenant_id,p_entries,p_merges,p_group_id,p_email);
  if saved->>'ok' is distinct from 'true' or saved->>'replayed' is distinct from 'true' then raise exception 'Bundle checkbox original receipt missing' using errcode='23514';end if;
  return saved||jsonb_build_object('submissionState','legacy','agreementSigningPending',false,'agreementSigningComplete',false,'bundleCheckboxConsentConfirmed',true,'checkboxConsentCount',prior.consent_count);
 end if;
 -- No-contract bundles retain original retry semantics, with zero invented evidence.
 if common_actor is null and not exists(select 1 from jsonb_array_elements(all_legs)x left join public.sessions s on (s.tenant_id,s.id)=(p_tenant_id,x->>'session') where s.id is null or s.agreement_required is distinct from false) then
  saved:=public.commit_market_registration(p_tenant_id,p_entries,p_merges,p_group_id,p_email);
  return saved||jsonb_build_object('submissionState','legacy','agreementSigningPending',false,'agreementSigningComplete',false,'bundleCheckboxConsentConfirmed',false,'checkboxConsentCount',0);
 end if;
 -- A new receipt never backfills historical bundle acceptance. Existing solo/market legs are eligible only for real merge requests.
 if exists(select 1 from public.registrations r where r.tenant_id=p_tenant_id and r.bundle_group_id=p_group_id) then raise exception 'Historical bundle cannot be reclassified' using errcode='23514';end if;
 for j in select value from jsonb_array_elements(all_legs) loop
  rid:=j->>'reg';sid:=j->>'session';leg_kind:=j->>'kind';
  select agreement_required is distinct from false into need from public.sessions s where (s.tenant_id,s.id)=(p_tenant_id,sid);
  if not found then raise exception 'Bundle consent session missing' using errcode='23514';end if;
  select count(*) into n from jsonb_array_elements(p_checkbox_consent)x where (x->>'registrationId',x->>'sessionId')=(rid,sid);
  if (need and n<>1) or (not need and n<>0) then raise exception 'Each required bundle leg needs its exact checkbox consent' using errcode='23514';end if;
  if need then
   select x into c from jsonb_array_elements(p_checkbox_consent)x where (x->>'registrationId',x->>'sessionId')=(rid,sid);
   if not bl_agreement_private.manual_current_document(p_tenant_id,sid,c->'agreement') then raise exception 'Bundle checkbox agreement changed before receipt commit' using errcode='23514';end if;
  end if;
  if leg_kind='new' then
   if exists(select 1 from public.registrations r where r.tenant_id=p_tenant_id and r.id=rid) then raise exception 'Historical registration cannot be new bundle leg' using errcode='23514';end if;
   if need then native_admit:=native_admit||jsonb_build_array(jsonb_build_array(p_tenant_id,sid,rid,encode(sha256(convert_to(lower(btrim(p_email)),'UTF8')),'hex')));end if;
  else
   select * into oldr from public.registrations r where (r.tenant_id,r.session_id,r.id)=(p_tenant_id,sid,rid) for update;
   if not found or lower(btrim(oldr.email)) is distinct from lower(btrim(p_email)) or nullif(oldr.bundle_group_id,'') is not null or oldr.final_submission_pending is true or oldr.coser_native_core_receipt_id is not null then raise exception 'Bundle merge target unavailable' using errcode='23514';end if;
   if need then bundle_admit:=bundle_admit||jsonb_build_array(jsonb_build_array(p_tenant_id,sid,rid,p_group_id));end if;
  end if;
 end loop;
 if common_actor is null then raise exception 'Missing bundle checkbox actor' using errcode='23514';end if;
 perform set_config('bl.final_native_admission',native_admit::text,true);perform set_config('bl.bundle_checkbox_admission',bundle_admit::text,true);
 saved:=public.commit_market_registration(p_tenant_id,p_entries,p_merges,p_group_id,p_email);
 perform set_config('bl.final_native_admission','',true);perform set_config('bl.bundle_checkbox_admission','',true);
 if saved->>'ok' is distinct from 'true' then return saved;end if;
 if saved->>'replayed'='true' then raise exception 'Bundle receipt replay lacks actual consent' using errcode='23514';end if;
 for j in select value from jsonb_array_elements(all_legs) loop
  if not exists(select 1 from public.registrations r where (r.tenant_id,r.session_id,r.id,r.bundle_group_id)=(p_tenant_id,j->>'session',j->>'reg',p_group_id) and lower(btrim(r.email))=lower(btrim(p_email)) and r.final_submission_pending is distinct from true) then raise exception 'Bundle checkbox committed mapping mismatch' using errcode='23514';end if;
 end loop;
 insert into bl_agreement_private.bundle_checkbox_receipts(tenant,group_id,actor_id,proposal_digest,consent_count) values(p_tenant_id,p_group_id,common_actor,fp,jsonb_array_length(p_checkbox_consent)) returning accepted_at into stamp;
 for c in select value from jsonb_array_elements(p_checkbox_consent) loop
  select x->>'kind' into leg_kind from jsonb_array_elements(all_legs)x where x->>'reg'=c->>'registrationId';
  insert into bl_agreement_private.bundle_checkbox_consents(tenant,group_id,registration_id,session_id,actor_id,document,source,leg_kind,accepted_at) values(p_tenant_id,p_group_id,c->>'registrationId',c->>'sessionId',common_actor,c->'agreement','member-checkbox-agreement',leg_kind,stamp);
 end loop;
 return saved||jsonb_build_object('submissionState','legacy','agreementSigningPending',false,'agreementSigningComplete',false,'bundleCheckboxConsentConfirmed',true,'checkboxConsentCount',jsonb_array_length(p_checkbox_consent));
end $f$;
CREATE FUNCTION public.bl_agreement_candidate_bundle_checkbox_status(t text,s text,r text) returns jsonb language sql stable security definer set search_path='' as $f$
 select jsonb_build_object('bundleCheckboxConsentConfirmed',true,'checkboxConsentSource',x.source,'checkboxConsentAcceptedAt',x.accepted_at,'agreementVersion',x.document->>'version','agreementRevision',x.document->>'revision','agreementSigningComplete',false) from bl_agreement_private.bundle_checkbox_consents x where (x.tenant,x.session_id,x.registration_id)=(t,s,r) order by accepted_at desc limit 1
$f$;
REVOKE ALL ON FUNCTION public.bl_agreement_candidate_commit_market_bundle_checkbox(text,jsonb,jsonb,text,text,jsonb),public.bl_agreement_candidate_bundle_checkbox_status(text,text,text) FROM public,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.bl_agreement_candidate_commit_market_bundle_checkbox(text,jsonb,jsonb,text,text,jsonb),public.bl_agreement_candidate_bundle_checkbox_status(text,text,text) TO service_role;
create or replace function bl_agreement_private.guard_final_submission_insert() returns trigger language plpgsql security definer set search_path='' as $f$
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
 sticky:=exists(select 1 from bl_agreement_private.submission_groups x where x.tenant=new.tenant_id) or exists(select 1 from bl_agreement_private.duo_representative_receipt x where x.tenant=new.tenant_id) or exists(select 1 from bl_agreement_private.manual_registration_consent x where x.tenant=new.tenant_id) or exists(select 1 from bl_agreement_private.bundle_checkbox_receipts x where x.tenant=new.tenant_id);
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
DO $postflight$
BEGIN
 IF (SELECT count(*) FROM bl_agreement_private.final_submission_readiness WHERE tenant='tuibile' AND NOT enabled AND NOT native_enabled AND NOT bundle_enabled AND NOT duo_rep_enabled AND NOT cancel_enabled)<>1 OR EXISTS(SELECT 1 FROM bl_agreement_private.bundle_checkbox_receipts) OR EXISTS(SELECT 1 FROM bl_agreement_private.bundle_checkbox_consents) THEN RAISE EXCEPTION 'Prospective readiness or checkbox evidence changed';END IF;
 IF (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='bl_agreement_private' AND c.relname IN ('bundle_checkbox_receipts','bundle_checkbox_consents') AND c.relrowsecurity AND NOT has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE') AND NOT has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE') AND NOT has_table_privilege('service_role',c.oid,'SELECT,INSERT,UPDATE,DELETE'))<>2 THEN RAISE EXCEPTION 'Checkbox evidence permissions must remain private';END IF;
 IF (SELECT count(*) FROM pg_proc r JOIN pg_namespace n ON n.oid=r.pronamespace WHERE n.nspname='public' AND r.proname IN ('bl_agreement_candidate_commit_market_bundle_checkbox','bl_agreement_candidate_bundle_checkbox_readiness','bl_agreement_candidate_bundle_checkbox_status') AND has_function_privilege('service_role',r.oid,'execute') AND NOT has_function_privilege('anon',r.oid,'execute') AND NOT has_function_privilege('authenticated',r.oid,'execute'))<>3 THEN RAISE EXCEPTION 'Checkbox RPC permissions must remain service-only';END IF;
END $postflight$;
COMMIT;
