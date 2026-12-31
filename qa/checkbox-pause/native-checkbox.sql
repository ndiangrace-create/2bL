-- Isolated ordinary single registration checkbox candidate (must follow existing-checkbox.sql).
BEGIN;
CREATE TABLE bl_agreement_private.native_checkbox_receipts(
 tenant text not null check(tenant='tuibile'),group_id text not null,actor_id uuid not null,
 proposal_digest text not null check(proposal_digest~'^[a-f0-9]{64}$'),
 consent_count integer not null check(consent_count between 0 and 40),result jsonb NOT NULL,accepted_at timestamptz not null default clock_timestamp(),
 primary key(tenant,group_id));
ALTER TABLE bl_agreement_private.native_checkbox_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON bl_agreement_private.native_checkbox_receipts FROM public,anon,authenticated,service_role;
CREATE TABLE bl_agreement_private.native_checkbox_consents(
 tenant text not null,group_id text not null,registration_id text not null,session_id text not null,
 actor_id uuid not null, document jsonb not null,source text not null check(source='member-checkbox-agreement'),
 leg_kind text not null check(leg_kind in ('new','merge')),accepted_at timestamptz not null,
 primary key(tenant,group_id,registration_id),foreign key(tenant,group_id) references bl_agreement_private.native_checkbox_receipts(tenant,group_id));
ALTER TABLE bl_agreement_private.native_checkbox_consents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON bl_agreement_private.native_checkbox_consents FROM public,anon,authenticated,service_role;

CREATE FUNCTION public.bl_agreement_candidate_commit_market_checkbox(p_tenant_id text,p_entries jsonb,p_merges jsonb,p_group_id text,p_email text,p_checkbox_consent jsonb) returns jsonb language plpgsql security definer set search_path='' as $f$
declare all_legs jsonb; j jsonb; c jsonb; sid text; rid text; bid text; leg_kind text; need boolean; n integer; actor uuid; common_actor uuid; fp text; receipt_key text; oldr public.registrations%rowtype; prior bl_agreement_private.native_checkbox_receipts%rowtype; saved jsonb; stamp timestamptz; native_admit jsonb:='[]';bundle_admit jsonb:='[]';
begin
 if p_tenant_id is distinct from 'tuibile' or p_group_id IS DISTINCT FROM '' or nullif(btrim(p_email),'') is null or jsonb_typeof(p_entries) is distinct from 'array' or jsonb_typeof(p_merges) is distinct from 'array' or jsonb_typeof(p_checkbox_consent) is distinct from 'array' or jsonb_array_length(p_entries)<>1 or jsonb_array_length(p_merges)<>0 or jsonb_array_length(p_checkbox_consent)>40 then raise exception 'Invalid bundle consent scope' using errcode='23514';end if;
 if exists(select 1 from jsonb_array_elements(p_entries) x where x ? 'manual' or x ? 'manualCapability') then raise exception 'Bundle consent cannot use manual registration' using errcode='23514';end if;
 select coalesce(jsonb_agg(x),'[]'::jsonb) into all_legs from (select jsonb_build_object('kind','new','reg',x->'row'->>'id','session',x->'row'->>'session_id','bundle',x->'row'->>'bundle_id','group',x->'row'->>'bundle_group_id','owner',lower(btrim(x->'row'->>'email')),'amount',x->'row'->'amount','total',x->'row'->'total_amount','payment',x->'row'->'payment_status','quantity',x->'row'->'stall_count','dates',x->'row'->'selected_dates_json','items',x->'row'->'custom_fields_json') x from jsonb_array_elements(p_entries) e(x)
 union all select jsonb_build_object('kind','merge','reg',x->>'id','session',x->>'_sessionId','bundle',x->>'bundle_id','group',x->>'bundle_group_id','owner',lower(btrim(p_email)),'amount',x->'amount','total',x->'total_amount','payment',x->'payment_status') from jsonb_array_elements(p_merges) e(x)) a;
 if exists(select 1 from jsonb_array_elements(all_legs) x where nullif(x->>'reg','') is null or nullif(x->>'session','') is null or x->>'session'='SES_46f5567c897d42a181d6' or nullif(x->>'bundle','') is not null or nullif(x->>'group','') is not null or x->>'owner' is distinct from lower(btrim(p_email))) or (select count(distinct x->>'reg') from jsonb_array_elements(all_legs)x)<>jsonb_array_length(all_legs) then raise exception 'Bundle leg identity mismatch' using errcode='23514';end if;
 receipt_key:=all_legs->0->>'reg';
 perform 1 from bl_agreement_private.final_submission_readiness r where r.tenant=p_tenant_id and r.new_checkbox_enabled for share;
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
 fp:=encode(sha256(convert_to(jsonb_build_array(p_tenant_id,receipt_key,lower(btrim(p_email)),(select jsonb_agg(x order by x->>'reg') from jsonb_array_elements(all_legs)x),coalesce((select jsonb_agg(x order by x->>'registrationId') from jsonb_array_elements(p_checkbox_consent)x),'[]'::jsonb))::text,'UTF8')),'hex');
 select * into prior from bl_agreement_private.native_checkbox_receipts x where (x.tenant,x.group_id)=(p_tenant_id,receipt_key) for update;
 if found then
  if prior.proposal_digest is distinct from fp or prior.actor_id is distinct from common_actor or prior.consent_count<>jsonb_array_length(p_checkbox_consent) then raise exception 'Bundle checkbox replay mismatch' using errcode='23514';end if;
  saved:=prior.result||jsonb_build_object('replayed',true);
  if NOT EXISTS(select 1 from public.registrations r where (r.tenant_id,r.session_id,r.id)=(p_tenant_id,all_legs->0->>'session',receipt_key) and lower(btrim(r.email))=lower(btrim(p_email))) then raise exception 'Checkbox original registration missing' using errcode='23514';end if;
  return saved||jsonb_build_object('submissionState','legacy','agreementSigningPending',false,'agreementSigningComplete',false,'registrationAgreementConsentAccepted',true,'checkboxConsentCount',prior.consent_count);
 end if;
 -- No-contract bundles retain original retry semantics, with zero invented evidence.
 if common_actor is null and not exists(select 1 from jsonb_array_elements(all_legs)x left join public.sessions s on (s.tenant_id,s.id)=(p_tenant_id,x->>'session') where s.id is null or s.agreement_required is distinct from false) then
  saved:=public.commit_market_registration(p_tenant_id,p_entries,p_merges,p_group_id,p_email);
  return saved||jsonb_build_object('submissionState','legacy','agreementSigningPending',false,'agreementSigningComplete',false,'registrationAgreementConsentAccepted',false,'checkboxConsentCount',0);
 end if;
 -- A new receipt never backfills historical bundle acceptance. Existing solo/market legs are eligible only for real merge requests.
 
 for j in select value from jsonb_array_elements(all_legs) loop
  rid:=j->>'reg';sid:=j->>'session';leg_kind:=j->>'kind';
  select agreement_required is distinct from false into need from public.sessions s where (s.tenant_id,s.id)=(p_tenant_id,sid);
  if not found then raise exception 'Bundle consent session missing' using errcode='23514';end if;
  select count(*) into n from jsonb_array_elements(p_checkbox_consent)x where (x->>'registrationId',x->>'sessionId')=(rid,sid);
  if (need and n<>1) or (not need and n<>0) then raise exception 'Each required registration needs its exact checkbox consent' using errcode='23514';end if;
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
 perform set_config('bl.final_native_admission',native_admit::text,true);
 saved:=public.commit_market_registration(p_tenant_id,p_entries,p_merges,p_group_id,p_email);
 perform set_config('bl.final_native_admission','',true);
 if saved->>'ok' is distinct from 'true' then return saved;end if;
 if saved->>'replayed'='true' then raise exception 'Bundle receipt replay lacks actual consent' using errcode='23514';end if;
 for j in select value from jsonb_array_elements(all_legs) loop
  if not exists(select 1 from public.registrations r where (r.tenant_id,r.session_id,r.id)=(p_tenant_id,j->>'session',j->>'reg') and lower(btrim(r.email))=lower(btrim(p_email)) and r.final_submission_pending is distinct from true) then raise exception 'Bundle checkbox committed mapping mismatch' using errcode='23514';end if;
 end loop;
 insert into bl_agreement_private.native_checkbox_receipts(tenant,group_id,actor_id,proposal_digest,consent_count,result) values(p_tenant_id,receipt_key,common_actor,fp,jsonb_array_length(p_checkbox_consent),saved) returning accepted_at into stamp;
 for c in select value from jsonb_array_elements(p_checkbox_consent) loop
  select x->>'kind' into leg_kind from jsonb_array_elements(all_legs)x where x->>'reg'=c->>'registrationId';
  insert into bl_agreement_private.native_checkbox_consents(tenant,group_id,registration_id,session_id,actor_id,document,source,leg_kind,accepted_at) values(p_tenant_id,receipt_key,c->>'registrationId',c->>'sessionId',common_actor,c->'agreement','member-checkbox-agreement',leg_kind,stamp);
 end loop;
 return saved||jsonb_build_object('submissionState','legacy','agreementSigningPending',false,'agreementSigningComplete',false,'registrationAgreementConsentAccepted',true,'checkboxConsentCount',jsonb_array_length(p_checkbox_consent));
end $f$;
REVOKE ALL ON FUNCTION public.bl_agreement_candidate_commit_market_checkbox(text,jsonb,jsonb,text,text,jsonb) FROM public,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.bl_agreement_candidate_commit_market_checkbox(text,jsonb,jsonb,text,text,jsonb) TO service_role;
COMMIT;
