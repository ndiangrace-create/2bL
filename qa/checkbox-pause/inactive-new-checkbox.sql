-- Additive disabled-only candidate. Existing production gates unchanged, no data migration.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='120s';
DO $preflight$
BEGIN
 IF current_user IS DISTINCT FROM 'postgres' OR NOT EXISTS(SELECT 1 FROM bl_agreement_private.final_submission_readiness WHERE tenant='tuibile' AND enabled AND native_enabled AND bundle_enabled AND cancel_enabled AND duo_rep_enabled) THEN RAISE EXCEPTION 'Unexpected production readiness';END IF;
 IF EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='bl_agreement_private' AND table_name='final_submission_readiness' AND column_name IN ('new_checkbox_enabled','existing_checkbox_enabled')) OR to_regclass('bl_agreement_private.native_checkbox_receipts') IS NOT NULL OR to_regclass('bl_agreement_private.coser_checkbox_receipts') IS NOT NULL OR to_regclass('bl_agreement_private.existing_checkbox_consents') IS NOT NULL THEN RAISE EXCEPTION 'Checkbox delta already present or incomplete';END IF;
END $preflight$;
-- Isolated candidate: only explicit authenticated owner reconfirmation of exact immutable scope document.

ALTER TABLE bl_agreement_private.final_submission_readiness ADD COLUMN new_checkbox_enabled boolean NOT NULL DEFAULT false, ADD COLUMN existing_checkbox_enabled boolean NOT NULL DEFAULT false;
CREATE TABLE bl_agreement_private.existing_checkbox_consents(
 scope_id uuid PRIMARY KEY REFERENCES bl_agreement_private.signing_scopes(id),
 group_id uuid NOT NULL REFERENCES bl_agreement_private.submission_groups(id),
 actor_id uuid NOT NULL,document jsonb NOT NULL,
 source text NOT NULL CHECK(source='member-checkbox-reconfirmation'),
 accepted_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE bl_agreement_private.existing_checkbox_consents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON bl_agreement_private.existing_checkbox_consents FROM public,anon,authenticated,service_role;
CREATE FUNCTION public.bl_agreement_candidate_checkbox_pause_readiness(p_t text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT jsonb_build_object('ready',exists(select 1 from bl_agreement_private.final_submission_readiness where tenant=p_t and new_checkbox_enabled),'tenant',p_t,'kind','new-registration-checkbox','existingReady',exists(select 1 from bl_agreement_private.final_submission_readiness where tenant=p_t and existing_checkbox_enabled))
$f$;
REVOKE ALL ON FUNCTION public.bl_agreement_candidate_checkbox_pause_readiness(text) FROM public,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.bl_agreement_candidate_checkbox_pause_readiness(text) TO service_role;
create or replace function bl_agreement_private.maybe_finalize_submission(gid uuid) returns void language plpgsql security definer set search_path='' as $f$
begin
 -- Caller holds group FOR UPDATE; transition one way. Guard reads committed pending conservatively.
 if exists(select 1 from bl_agreement_private.submission_group_scopes where group_id=gid)
 and not exists(select 1 from bl_agreement_private.submission_group_scopes x left join bl_agreement_private.signed_proofs q on q.scope_id=x.scope_id where x.group_id=gid and not exists(select 1 from bl_agreement_private.existing_checkbox_consents c where c.scope_id=x.scope_id and c.group_id=x.group_id) and (x.confirmed_at is null or (q.scope_id is null and x.confirmation_source is distinct from 'organizer-physical-paper') or ((q.mode='paper' or x.confirmation_source='organizer-physical-paper') and x.paper_reviewed_at is null))) then
  perform bl_agreement_private.commit_deferred_bundle_merge(gid);
  update bl_agreement_private.submission_groups set finalized_at=coalesce(finalized_at,clock_timestamp()) where id=gid and finalized_at is null and cancelled_at is null;
  if found then
   perform set_config('bl.final_submission_marker',gid::text||':finalize',true);
   update public.registrations z set final_submission_pending=false from bl_agreement_private.submission_group_members m where m.group_id=gid and (z.tenant_id,z.session_id,z.id)=(m.tenant,m.session_id,m.registration_id) and z.final_submission_pending=true;
   perform set_config('bl.final_submission_marker','',true);
   -- Restore intended original auto-approval only once, after every required signer actually completes.
   update public.registrations z set review_status=m.desired_review_status from bl_agreement_private.submission_group_members m where m.group_id=gid and m.desired_review_status is not null and (z.tenant_id,z.session_id,z.id)=(m.tenant,m.session_id,m.registration_id) and z.review_status='待審核' and m.desired_review_status='已錄取';
   insert into bl_agreement_private.submission_final_notice_outbox(group_id,tenant,session_id,registration_id,kind)
    select gid,m.tenant,m.session_id,m.registration_id,'registration' from bl_agreement_private.submission_group_members m where m.group_id=gid and m.deferred_notice
    union all select gid,m.tenant,m.session_id,m.registration_id,'fastpass-approval' from bl_agreement_private.submission_group_members m where m.group_id=gid and m.deferred_approval_notice
   on conflict(tenant,registration_id,kind) do nothing;
  end if;
 end if;
end $f$;
CREATE OR REPLACE FUNCTION bl_agreement_private.submission_group_projection(gid uuid,own_scope uuid default null) returns jsonb language plpgsql stable security definer set search_path='' as $f$
declare g bl_agreement_private.submission_groups%rowtype;n integer;c integer;p integer;cb integer;own_state text;own_basis text;st text;
begin
 select * into g from bl_agreement_private.submission_groups where id=gid;
 if not found then return null;end if;
 select count(*)::int,count(*) filter(where x.confirmed_at is not null or b.scope_id is not null)::int,count(*) filter(where x.confirmed_at is not null and q.mode='paper' and x.paper_reviewed_at is null and b.scope_id is null)::int,count(b.scope_id)::int into n,c,p,cb
 from bl_agreement_private.submission_group_scopes x left join bl_agreement_private.signed_proofs q on q.scope_id=x.scope_id left join bl_agreement_private.existing_checkbox_consents b on b.scope_id=x.scope_id and b.group_id=x.group_id where x.group_id=gid;
 if n<1 then raise exception 'Incomplete submission scope group' using errcode='23514';end if;
 if own_scope is not null then
  select case when b.scope_id is not null then 'confirmed' when x.confirmed_at is not null then 'confirmed' when q.scope_id is not null then 'ready-to-finalize' else 'unsigned' end,case when b.scope_id is not null then 'member-checkbox-reconfirmation' else x.confirmation_source end into own_state,own_basis
  from bl_agreement_private.submission_group_scopes x left join bl_agreement_private.signed_proofs q on q.scope_id=x.scope_id left join bl_agreement_private.existing_checkbox_consents b on b.scope_id=x.scope_id and b.group_id=x.group_id where x.group_id=gid and x.scope_id=own_scope;
  if not found then return null;end if;
 end if;
 st:=case when g.cancelled_at is not null then 'cancelled' when g.finalized_at is not null then 'finalized' when c<n then 'awaiting-signatures' else 'awaiting-paper-review' end;
 return jsonb_build_object('ok',true,'submissionGroupId',gid,'submissionKind',g.source_kind,'submissionState',st,'state',st,'agreementSigningPending',st NOT IN ('finalized','cancelled'),'agreementSigningComplete',st='finalized' and cb=0,'registrationAgreementConsentAccepted',st='finalized' and cb>0,'checkboxConsentCount',cb,'pendingCheckboxConsentConfirmed',own_basis='member-checkbox-reconfirmation','ownState',own_state,'ownCompletionBasis',own_basis,'requiredCount',n,'confirmedCount',c,'remainingCount',n-c,'paperPendingCount',p);
end $f$;
CREATE FUNCTION public.bl_agreement_candidate_confirm_checkbox_existing(t text,s text,r text,k text,a uuid,rev text,confirmed boolean) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE sc bl_agreement_private.signing_scopes%ROWTYPE;gid uuid;g bl_agreement_private.submission_groups%ROWTYPE;
BEGIN
 IF t IS DISTINCT FROM 'tuibile' OR a IS NULL OR rev IS NULL OR confirmed IS DISTINCT FROM true THEN RETURN jsonb_build_object('ok',false,'code','unavailable');END IF;
 PERFORM 1 FROM bl_agreement_private.final_submission_readiness WHERE tenant=t AND existing_checkbox_enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','unavailable');END IF;
 SELECT x.* INTO sc FROM bl_agreement_private.signing_scopes x WHERE (x.tenant,x.session_id,x.registration_id,x.role,x.signer_id)=(t,s,r,k,a) AND x.enabled AND x.document->>'revision'=rev;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','unavailable');END IF;
 SELECT group_id INTO gid FROM bl_agreement_private.submission_group_scopes WHERE scope_id=sc.id;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','unavailable');END IF;
 SELECT * INTO STRICT g FROM bl_agreement_private.submission_groups WHERE id=gid AND tenant=t FOR UPDATE;
 IF g.cancelled_at IS NOT NULL THEN RETURN jsonb_build_object('ok',false,'code','cancelled');END IF;
 IF EXISTS(SELECT 1 FROM bl_agreement_private.existing_checkbox_consents b WHERE (b.scope_id,b.group_id,b.actor_id,b.document)=(sc.id,gid,a,sc.document)) THEN RETURN bl_agreement_private.submission_group_projection(gid,sc.id);END IF;
 IF g.finalized_at IS NOT NULL THEN RETURN jsonb_build_object('ok',false,'code','unavailable');END IF;
 -- Explicit checkbox is not guardian authorization. Keep actual guardian verification required.
 IF bl_agreement_private.effective_paper_reason(sc)='guardian' THEN RETURN jsonb_build_object('ok',false,'code','guardian-confirmation-required');END IF;
 IF NOT EXISTS(SELECT 1 FROM public.registrations z JOIN bl_agreement_private.submission_group_members m ON (m.tenant,m.session_id,m.registration_id)=(z.tenant_id,z.session_id,z.id) WHERE m.group_id=gid AND (z.tenant_id,z.session_id,z.id)=(t,s,r) AND z.final_submission_pending IS TRUE AND z.review_status='待審核' AND z.payment_status IN ('未繳費','免費')) THEN RETURN jsonb_build_object('ok',false,'code','unavailable');END IF;
 INSERT INTO bl_agreement_private.existing_checkbox_consents(scope_id,group_id,actor_id,document,source) VALUES(sc.id,gid,a,sc.document,'member-checkbox-reconfirmation');
 PERFORM bl_agreement_private.maybe_finalize_submission(gid);
 RETURN bl_agreement_private.submission_group_projection(gid,sc.id);
EXCEPTION WHEN SQLSTATE '55000' THEN
 IF SQLERRM='原報名或付款資料已更新，請聯絡主辦重新確認套組；新報名仍待完成。' THEN RETURN jsonb_build_object('ok',false,'code','mixed-bundle-conflict');END IF;
 RAISE;
END $f$;
REVOKE ALL ON FUNCTION public.bl_agreement_candidate_confirm_checkbox_existing(text,text,text,text,uuid,text,boolean) FROM public,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.bl_agreement_candidate_confirm_checkbox_existing(text,text,text,text,uuid,text,boolean) TO service_role;
CREATE FUNCTION public.bl_agreement_candidate_existing_checkbox_status(t text,s text,r text,k text,a uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT jsonb_build_object('ok',true,'allowed',exists(
 SELECT 1 FROM bl_agreement_private.signing_scopes sc JOIN bl_agreement_private.submission_group_scopes gs ON gs.scope_id=sc.id JOIN bl_agreement_private.submission_groups g ON g.id=gs.group_id
 JOIN public.registrations z ON (z.tenant_id,z.session_id,z.id)=(sc.tenant,sc.session_id,sc.registration_id)
 WHERE (sc.tenant,sc.session_id,sc.registration_id,sc.role,sc.signer_id)=(t,s,r,k,a) AND sc.enabled AND g.finalized_at IS NULL AND g.cancelled_at IS NULL AND z.final_submission_pending IS TRUE AND z.review_status='待審核' AND z.payment_status IN ('未繳費','免費')
 AND bl_agreement_private.effective_paper_reason(sc) IS DISTINCT FROM 'guardian'
 AND EXISTS(SELECT 1 FROM bl_agreement_private.final_submission_readiness WHERE tenant=t AND existing_checkbox_enabled)))
$f$;
REVOKE ALL ON FUNCTION public.bl_agreement_candidate_existing_checkbox_status(text,text,text,text,uuid) FROM public,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.bl_agreement_candidate_existing_checkbox_status(text,text,text,text,uuid) TO service_role;
-- Prevent stale prior Worker creating new held groups while preserving all old read/final/cancel operations.
CREATE FUNCTION bl_agreement_private.guard_new_checkbox_hold_creation() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
BEGIN
 IF EXISTS(SELECT 1 FROM bl_agreement_private.final_submission_readiness WHERE tenant=NEW.tenant AND new_checkbox_enabled) THEN RAISE EXCEPTION 'New registration uses checkbox consent; refresh the form' USING ERRCODE='42501';END IF;
 RETURN NEW;
END $f$;
REVOKE ALL ON FUNCTION bl_agreement_private.guard_new_checkbox_hold_creation() FROM public,anon,authenticated,service_role;
CREATE TRIGGER bl_guard_new_checkbox_hold_creation BEFORE INSERT ON bl_agreement_private.submission_groups FOR EACH ROW EXECUTE FUNCTION bl_agreement_private.guard_new_checkbox_hold_creation();


-- Isolated ordinary single registration checkbox candidate (must follow existing-checkbox.sql).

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


-- Isolated Coser canonical checkbox acceptance. Existing protected participant staging, date/cost and duo declaration gates retained.

CREATE TABLE bl_agreement_private.coser_checkbox_receipts(
 tenant text NOT NULL CHECK(tenant='tuibile'),session_id text NOT NULL,receipt_id uuid NOT NULL,
 actor_id uuid,proposal_digest text NOT NULL CHECK(proposal_digest~'^[a-f0-9]{64}$'),accepted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant,session_id,receipt_id));
ALTER TABLE bl_agreement_private.coser_checkbox_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON bl_agreement_private.coser_checkbox_receipts FROM public,anon,authenticated,service_role;
CREATE TABLE bl_agreement_private.coser_checkbox_consents(
 tenant text NOT NULL,session_id text NOT NULL,receipt_id uuid NOT NULL,registration_id text NOT NULL,
 kind text NOT NULL CHECK(kind IN ('solo','talent','debut','photographer')),actor_id uuid NOT NULL,document jsonb NOT NULL,
 source_rule_version text NOT NULL,source text NOT NULL CHECK(source='member-checkbox-agreement'),guardian_required boolean NOT NULL,guardian_age_unconfirmed boolean NOT NULL,
 accepted_at timestamptz NOT NULL,PRIMARY KEY(tenant,session_id,receipt_id,kind),
 FOREIGN KEY(tenant,session_id,receipt_id) REFERENCES bl_agreement_private.coser_checkbox_receipts(tenant,session_id,receipt_id));
ALTER TABLE bl_agreement_private.coser_checkbox_consents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON bl_agreement_private.coser_checkbox_consents FROM public,anon,authenticated,service_role;
CREATE FUNCTION public.bl_agreement_candidate_coser_native_dates_checkbox(
 p_t text,p_s text,p_m text,p_req uuid,p_h text,p_entries jsonb,p_price_revision uuid,
 p_availability jsonb,p_contract_sources jsonb,p_checkbox_consent jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE saved jsonb;rid uuid;staged bl_agreement_private.duo_representative_stage%ROWTYPE;prior bl_agreement_private.coser_checkbox_receipts%ROWTYPE;
 has_duo boolean;want int;n int; j jsonb;k text;actor uuid;common_actor uuid;regid text;fingerprint text;stamp timestamptz; marker jsonb;
BEGIN
 IF p_t IS DISTINCT FROM 'tuibile' OR p_s IS DISTINCT FROM 'SES_46f5567c897d42a181d6' OR jsonb_typeof(p_entries) IS DISTINCT FROM 'object' OR p_entries='{}'::jsonb OR jsonb_typeof(p_contract_sources) IS DISTINCT FROM 'object' OR jsonb_typeof(p_checkbox_consent) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Invalid checkbox receipt scope' USING ERRCODE='23514';END IF;
 PERFORM 1 FROM bl_agreement_private.final_submission_readiness WHERE tenant=p_t AND new_checkbox_enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Checkbox registration unavailable' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM public.coser_native_settings WHERE (tenant_id,session_id)=(p_t,p_s) FOR SHARE;
 PERFORM 1 FROM public.coser_event_config WHERE (tenant_id,session_id)=(p_t,p_s) FOR UPDATE;
 PERFORM 1 FROM public.sessions WHERE (tenant_id,id)=(p_t,p_s) FOR SHARE;
 PERFORM 1 FROM public.coser_event_option o WHERE (o.tenant_id,o.session_id)=(p_t,p_s) ORDER BY o.kind FOR SHARE;
 SELECT count(*) INTO n FROM public.coser_event_option o WHERE (o.tenant_id,o.session_id)=(p_t,p_s) AND o.kind IN ('solo','duo','talent','debut','photographer') AND o.rule_version IS NOT DISTINCT FROM p_contract_sources->o.kind->>'version' AND o.rule_text IS NOT DISTINCT FROM p_contract_sources->o.kind->>'rule';
 IF n<>5 OR (SELECT count(*) FROM jsonb_object_keys(p_contract_sources))<>5 THEN RAISE EXCEPTION 'Canonical group contract changed' USING ERRCODE='23514';END IF;
 has_duo:=p_entries?'duo';
 IF has_duo THEN
  IF NOT bl_agreement_private.duo_rep_ready(p_t,p_s) OR p_entries?'solo' THEN RAISE EXCEPTION 'Representative receipt unavailable' USING ERRCODE='42501';END IF;
  SELECT * INTO staged FROM bl_agreement_private.duo_representative_stage x WHERE (x.stage_ref,x.tenant,x.session_id,x.member_id,x.request_id,x.hash,x.rule_version)=((p_entries->'duo'->>'protected_ref')::uuid,p_t,p_s,p_m,p_req,p_h,p_entries->'duo'->>'rule_version') FOR UPDATE;
  IF NOT FOUND OR NOT bl_agreement_private.duo_rep_doc_matches(p_t,p_s,staged.declaration->'agreement') THEN RAISE EXCEPTION 'Duo representative consent missing or changed' USING ERRCODE='23514';END IF;
  common_actor:=(staged.declaration->>'actorId')::uuid;
 END IF;
 IF EXISTS(SELECT 1 FROM jsonb_each(p_entries)x WHERE x.key<>'duo' AND x.value ? 'performer_member_id' AND x.value->>'performer_member_id' IS DISTINCT FROM p_m) THEN RAISE EXCEPTION 'Other activity roles must be verified applicant' USING ERRCODE='23514';END IF;
 want:=(SELECT count(*) FROM jsonb_object_keys(p_entries))-(CASE WHEN has_duo THEN 1 ELSE 0 END);
 IF jsonb_array_length(p_checkbox_consent)<>want OR (SELECT count(distinct x->>'kind') FROM jsonb_array_elements(p_checkbox_consent)x)<>want THEN RAISE EXCEPTION 'Missing per-role checkbox consent' USING ERRCODE='23514';END IF;
 FOR j IN SELECT value FROM jsonb_array_elements(p_checkbox_consent) LOOP
  k:=j->>'kind';actor:=(j->>'actorId')::uuid;
  IF k IS NULL OR NOT p_entries?k OR k NOT IN ('solo','talent','debut','photographer') OR j->>'role' IS DISTINCT FROM k
  OR actor IS NULL OR (common_actor IS NOT NULL AND common_actor<>actor) OR j->>'source' IS DISTINCT FROM 'member-checkbox-agreement'
  OR j->'confirmed' IS DISTINCT FROM 'true'::jsonb OR jsonb_typeof(j->'guardianPaperRequired') IS DISTINCT FROM 'boolean' OR jsonb_typeof(j->'guardianAgeUnconfirmed') IS DISTINCT FROM 'boolean'
  OR j->>'sourceRuleVersion' IS DISTINCT FROM p_entries->k->>'rule_version' OR j->>'sourceRuleVersion' IS DISTINCT FROM p_contract_sources->k->>'version'
  OR NOT bl_agreement_private.duo_rep_doc_matches(p_t,p_s,j->'agreement')
  OR (has_duo AND j->'agreement' IS DISTINCT FROM staged.declaration->'agreement')
  OR (j-array['kind','role','actorId','agreement','sourceRuleVersion','source','confirmed','guardianPaperRequired','guardianAgeUnconfirmed'])<>'{}'::jsonb THEN RAISE EXCEPTION 'Invalid exact Coser checkbox evidence' USING ERRCODE='23514';END IF;
  common_actor:=actor;
 END LOOP;
 fingerprint:=encode(sha256(convert_to(jsonb_build_array(p_t,p_s,p_m,p_req,p_h,p_price_revision,p_entries,p_availability,p_contract_sources,coalesce((SELECT jsonb_agg(x ORDER BY x->>'kind') FROM jsonb_array_elements(p_checkbox_consent)x),'[]'::jsonb))::text,'UTF8')),'hex');
 IF has_duo THEN PERFORM set_config('bl.duo_rep_receipt',staged.stage_ref::text,true);END IF;
 PERFORM set_config('bl.final_coser_admission',jsonb_build_array(p_t,p_s,p_m,p_req,p_h)::text,true);
 saved:=public.coser_register_native_event_dates(p_t,p_s,p_m,p_req,p_h,p_entries,p_price_revision,p_availability);
 PERFORM set_config('bl.duo_rep_receipt','',true);PERFORM set_config('bl.final_coser_admission','',true);
 IF saved->>'ok' IS DISTINCT FROM 'true' THEN RETURN saved;END IF;
 rid:=(saved->>'receipt')::uuid;
 IF NOT EXISTS(SELECT 1 FROM public.coser_receipt r JOIN public.coser_native_core_receipts c ON (c.tenant_id,c.session_id,c.receipt_id,c.member_id)=(r.tenant_id,r.session_id,r.id,r.member_id)
 WHERE (r.tenant_id,r.session_id,r.id,r.member_id,r.request_id,r.hmac)=(p_t,p_s,rid,p_m,p_req,p_h)) THEN RAISE EXCEPTION 'Canonical receipt identity mismatch' USING ERRCODE='23514';END IF;
 IF saved->>'replayed'='true' THEN
  SELECT * INTO prior FROM bl_agreement_private.coser_checkbox_receipts WHERE (tenant,session_id,receipt_id)=(p_t,p_s,rid);
  IF NOT FOUND OR prior.proposal_digest IS DISTINCT FROM fingerprint OR prior.actor_id IS DISTINCT FROM common_actor THEN RAISE EXCEPTION 'Historical or changed checkbox replay rejected' USING ERRCODE='23514';END IF;
 ELSE
  INSERT INTO bl_agreement_private.coser_checkbox_receipts(tenant,session_id,receipt_id,actor_id,proposal_digest) VALUES(p_t,p_s,rid,common_actor,fingerprint) RETURNING accepted_at INTO stamp;
  FOR j IN SELECT value FROM jsonb_array_elements(p_checkbox_consent) LOOP
   k:=j->>'kind';regid:='REG-COSER-'||replace(rid::text,'-','')||'-'||k;
   IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(saved->'registrations') x WHERE x->>'kind'=k AND x->>'registrationId'=regid)
   OR NOT EXISTS(SELECT 1 FROM public.registrations r JOIN public.coser_entry e ON (r.tenant_id,r.session_id,r.coser_native_core_receipt_id,r.coser_native_core_kind)=(e.tenant_id,e.session_id,e.receipt_id,e.kind)
   WHERE (r.tenant_id,r.session_id,r.id,r.coser_native_core_receipt_id,r.coser_native_core_kind)=(p_t,p_s,regid,rid,k) AND r.final_submission_pending IS DISTINCT FROM true AND e.member_id=p_m AND e.rule_version=j->>'sourceRuleVersion' AND e.contest_native_reg_id=r.id) THEN RAISE EXCEPTION 'Missing exact canonical registration' USING ERRCODE='23514';END IF;
   INSERT INTO bl_agreement_private.coser_checkbox_consents(tenant,session_id,receipt_id,registration_id,kind,actor_id,document,source_rule_version,source,guardian_required,guardian_age_unconfirmed,accepted_at)
   VALUES(p_t,p_s,rid,regid,k,common_actor,j->'agreement',j->>'sourceRuleVersion','member-checkbox-agreement',(j->>'guardianPaperRequired')::boolean,(j->>'guardianAgeUnconfirmed')::boolean,stamp);
  END LOOP;
  IF has_duo THEN
   regid:='REG-COSER-'||replace(rid::text,'-','')||'-duo';
   IF NOT EXISTS(SELECT 1 FROM public.registrations r JOIN public.coser_entry e ON (r.tenant_id,r.session_id,r.coser_native_core_receipt_id,r.coser_native_core_kind)=(e.tenant_id,e.session_id,e.receipt_id,e.kind)
   WHERE (r.tenant_id,r.session_id,r.id,r.coser_native_core_receipt_id,r.coser_native_core_kind)=(p_t,p_s,regid,rid,'duo') AND e.member_id=p_m AND e.rule_version=staged.rule_version AND e.protected_ref=staged.stage_ref AND e.contest_native_reg_id=r.id) THEN RAISE EXCEPTION 'Missing representative registration' USING ERRCODE='23514';END IF;
   INSERT INTO bl_agreement_private.duo_representative_receipt(receipt_id,tenant,session_id,registration_id,rule_version,accepted_at,declaration)
   VALUES(rid,p_t,p_s,regid,staged.rule_version,staged.accepted_at,staged.declaration);
  END IF;
 END IF;
 IF has_duo THEN marker:=public.bl_agreement_candidate_duo_rep_status(p_t,p_s,rid);saved:=saved||jsonb_build_object('duoRepresentativeAccepted',true,'duoRepresentativeConsent',marker);END IF;
 RETURN saved||jsonb_build_object('submissionState','legacy','state','legacy','agreementSigningPending',false,'agreementSigningComplete',false,'registrationAgreementConsentAccepted',true);
END $f$;
REVOKE ALL ON FUNCTION public.bl_agreement_candidate_coser_native_dates_checkbox(text,text,text,uuid,text,jsonb,uuid,jsonb,jsonb,jsonb) FROM public,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.bl_agreement_candidate_coser_native_dates_checkbox(text,text,text,uuid,text,jsonb,uuid,jsonb,jsonb,jsonb) TO service_role;
create or replace function bl_agreement_private.guard_rep_guardian_arrival() returns trigger language plpgsql security definer set search_path='' as $f$
declare d bl_agreement_private.duo_representative_receipt%rowtype;required boolean;provided boolean;
begin
 select * into d from bl_agreement_private.duo_representative_receipt x where (x.tenant,x.session_id,x.registration_id)=(new.tenant_id,new.session_id,new.registration_id);
 if not found then
  select (guardian_required or guardian_age_unconfirmed) into required from bl_agreement_private.coser_checkbox_consents c where (c.tenant,c.session_id,c.registration_id)=(new.tenant_id,new.session_id,new.registration_id);
  if found then
   provided:=current_setting('bl.duo_rep_guardian',true) is not distinct from jsonb_build_array(new.tenant_id,new.session_id,new.registration_id,new.activity_date,new.person_role,new.actor_id)::text;
   if new.checked_in_at is not null and required and not provided then raise exception 'Actual age/guardian verification required' using errcode='42501';end if;
   new.guardian_paper_verified:=case when new.checked_in_at is not null and required then true else null end;
   return new;
  end if;
  if new.guardian_paper_verified is not null then raise exception 'Guardian verification only for representative-v3 records' using errcode='23514';end if;
  return new;
 end if;
 required:=(d.declaration->'guardianRoles') ? new.person_role;
 provided:=current_setting('bl.duo_rep_guardian',true) is not distinct from jsonb_build_array(new.tenant_id,new.session_id,new.registration_id,new.activity_date,new.person_role,new.actor_id)::text;
 if new.checked_in_at is not null and required and not provided then raise exception 'Actual guardian-paper verification required' using errcode='42501';end if;
 new.guardian_paper_verified:=case when new.checked_in_at is not null and required then true else null end;
 return new;
end $f$;
create or replace function public.coser_native_mark_arrival_rep(p_t text,p_s text,p_reg text,p_role text,p_date text,p_checked boolean,p_expected uuid,p_actor text,p_identity boolean,p_onsite_signature boolean,p_guardian_verified boolean)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare d bl_agreement_private.duo_representative_receipt%rowtype;required boolean;result jsonb;
begin
 select * into d from bl_agreement_private.duo_representative_receipt x where (x.tenant,x.session_id,x.registration_id)=(p_t,p_s,p_reg);
 required:=found and (d.declaration->'guardianRoles') ? p_role;
 if not found then select (guardian_required or guardian_age_unconfirmed) into required from bl_agreement_private.coser_checkbox_consents c where (c.tenant,c.session_id,c.registration_id)=(p_t,p_s,p_reg); required:=coalesce(required,false);end if;
 if p_guardian_verified is null then return jsonb_build_object('ok',false,'code','invalid');end if;
 if p_checked and required and p_guardian_verified is distinct from true then return jsonb_build_object('ok',false,'code','guardian-paper-required');end if;
 if p_checked and required and p_guardian_verified then perform set_config('bl.duo_rep_guardian',jsonb_build_array(p_t,p_s,p_reg,p_date,p_role,p_actor)::text,true);end if;
 result:=public.coser_native_mark_arrival(p_t,p_s,p_reg,p_role,p_date,p_checked,p_expected,p_actor,p_identity,p_onsite_signature);
 perform set_config('bl.duo_rep_guardian','',true);
 if result->>'ok'='true' and required then
  if p_checked and not exists(select 1 from public.coser_native_dated_arrivals a where (a.tenant_id,a.session_id,a.registration_id,a.activity_date,a.person_role)=(p_t,p_s,p_reg,p_date,p_role) and a.checked_in_at is not null and a.guardian_paper_verified is true) then raise exception 'Guardian evidence mismatch' using errcode='23514';end if;
  result:=result||jsonb_build_object('guardianPaperVerified',p_checked);
 end if;
 return result;
end $f$;
create or replace function bl_agreement_private.project_duo_rep_rows(t text,s text,original jsonb,p_array text) returns jsonb language plpgsql stable security definer set search_path='' as $f$
declare x jsonb;d bl_agreement_private.duo_representative_receipt%rowtype;out_rows jsonb:='[]'::jsonb;marker jsonb;guardian_verified boolean;c bl_agreement_private.coser_checkbox_consents%ROWTYPE;
begin
 if jsonb_typeof(original->p_array) is distinct from 'array' then return original;end if;
 for x in select value from jsonb_array_elements(original->p_array) loop
  if x->>'kind'='duo' then
   select * into d from bl_agreement_private.duo_representative_receipt q where (q.tenant,q.session_id,q.registration_id)=(t,s,x->>'registrationId');
   if found then
    marker:=public.bl_agreement_candidate_duo_rep_status(t,s,d.receipt_id);
    x:=x||jsonb_build_object('duoRepresentativeAccepted',true,'duoRepresentativeConsent',marker);
    if p_array='rows' and x->>'role' in ('duo-1','duo-2') then
     select a.guardian_paper_verified into guardian_verified from public.coser_native_dated_arrivals a where (a.tenant_id,a.session_id,a.registration_id,a.activity_date,a.person_role)=(t,s,d.registration_id,x->>'activityDate',x->>'role');
     x:=x||jsonb_build_object('guardianRequiredForRole',(d.declaration->'guardianRoles') ? (x->>'role'),'guardianPaperVerified',coalesce(guardian_verified,false));
    end if;
   end if;
  end if;
  if x->>'kind'<>'duo' then
   select * into c from bl_agreement_private.coser_checkbox_consents q where (q.tenant,q.session_id,q.registration_id)=(t,s,x->>'registrationId');
   if found then
    x:=x||jsonb_build_object('registrationAgreementConsentAccepted',true,'guardianPaperRequired',c.guardian_required,'guardianAgeUnconfirmed',c.guardian_age_unconfirmed);
    if p_array='rows' then
     select a.guardian_paper_verified into guardian_verified from public.coser_native_dated_arrivals a where (a.tenant_id,a.session_id,a.registration_id,a.activity_date,a.person_role)=(t,s,c.registration_id,x->>'activityDate',x->>'role');
     x:=x||jsonb_build_object('guardianRequiredForRole',c.guardian_required or c.guardian_age_unconfirmed,'guardianPaperVerified',coalesce(guardian_verified,false));
    end if;
   end if;
  end if;
  out_rows:=out_rows||jsonb_build_array(x);
 end loop;
 return original||jsonb_build_object(p_array,out_rows);
end $f$;

DO $postflight$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM bl_agreement_private.final_submission_readiness WHERE tenant='tuibile' AND enabled AND native_enabled AND bundle_enabled AND cancel_enabled AND duo_rep_enabled AND NOT new_checkbox_enabled AND NOT existing_checkbox_enabled) THEN RAISE EXCEPTION 'Inactive staging changed old readiness';END IF;
 IF (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='bl_agreement_private' AND c.relname IN ('native_checkbox_receipts','native_checkbox_consents','coser_checkbox_receipts','coser_checkbox_consents','existing_checkbox_consents') AND c.relrowsecurity AND NOT has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE') AND NOT has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE') AND NOT has_table_privilege('service_role',c.oid,'SELECT,INSERT,UPDATE,DELETE'))<>5 THEN RAISE EXCEPTION 'Private checkbox access mismatch';END IF;
END $postflight$;
COMMIT;
