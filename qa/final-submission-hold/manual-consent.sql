-- Explicit organizer-confirmed applicant consent; distinct from online signature or applicant identity evidence.
BEGIN;
create table bl_agreement_private.manual_registration_consent(
 tenant text not null check(tenant='tuibile'), session_id text not null, registration_id text not null,
 actor_id uuid not null, audit_id uuid not null unique, request_fingerprint text not null check(request_fingerprint~'^[a-f0-9]{64}$'),
 document jsonb not null, source text not null check(source='organizer-confirmed-applicant-consent'),
 confirmed_at timestamptz not null default clock_timestamp(),primary key(tenant,session_id,registration_id));
alter table bl_agreement_private.manual_registration_consent enable row level security;
revoke all on bl_agreement_private.manual_registration_consent from public,anon,authenticated,service_role;
create function bl_agreement_private.manual_current_document(t text,sid text,d jsonb) returns boolean language plpgsql security definer set search_path='' as $f$
declare s jsonb;a jsonb;title text;content text;v_version text;explicit_title text;n integer;
begin
 select to_jsonb(x) into s from public.sessions x where (x.tenant_id,x.id)=(t,sid) for update;
 if s is null or lower(coalesce(s->>'agreement_required','')) in ('false','0','no','off') then return false;end if;
 explicit_title:=nullif(s->>'agreement_title','');title:=coalesce(explicit_title,'報名合約／活動細則與攤商規範');content:=coalesce(s->>'agreement_content','');v_version:=coalesce(s->>'agreement_version','');
 if content ~ '^[[:space:]]*$' then
  lock table public.tenant_agreement_templates in share mode;
  if v_version<>'' or (explicit_title is not null and explicit_title<>'報名合約／活動細則與攤商規範') then
   select count(*)::int into n from public.tenant_agreement_templates x where x.tenant_id=t and (v_version='' or x.version=v_version) and (explicit_title is null or x.title=explicit_title) and coalesce(x.content,'') !~ '^[[:space:]]*$';
   if n<>1 then return false;end if;
   select to_jsonb(x) into a from public.tenant_agreement_templates x where x.tenant_id=t and (v_version='' or x.version=v_version) and (explicit_title is null or x.title=explicit_title) and coalesce(x.content,'') !~ '^[[:space:]]*$';
  else
   select to_jsonb(x) into a from public.tenant_agreement_templates x where x.tenant_id=t and (x.slot_no is null or x.slot_no between 1 and 3) and coalesce(x.content,'') !~ '^[[:space:]]*$' order by x.slot_no asc,x.created_at asc limit 1;
  end if;
  if a is not null then title:=coalesce(nullif(a->>'title',''),title);content:=coalesce(a->>'content','');v_version:=coalesce(nullif(a->>'version',''),v_version);end if;
 end if;
 return coalesce(content !~ '^[[:space:]]*$' and v_version<>'' and jsonb_typeof(d)='object' and d ?& array['title','content','version','revision','privacyDisclosure'] and (d-array['title','content','version','revision','privacyDisclosure'])='{}'::jsonb
 and d->>'title'=title and d->>'content'=content and d->>'version'=v_version and d->>'revision'~'^[a-f0-9]{64}$'
 and jsonb_typeof(d->'privacyDisclosure')='object' and (d->'privacyDisclosure') ?& array['title','content','version'] and ((d->'privacyDisclosure')-array['title','content','version'])='{}'::jsonb
 and d->'privacyDisclosure'->>'title'='個人資料蒐集告知事項' and d->'privacyDisclosure'->>'version'='2026-12-31-signing-v3'
 and encode(sha256(convert_to(d->'privacyDisclosure'->>'content','UTF8')),'hex')='0ff1f58e5ee3cdc63bf4cea80bf0906c02ce01e7f49ac1382a724596f2b83a67'
 and d->>'revision'=encode(sha256(convert_to(array_to_json(array['2bl-agreement-document/v1',d->>'title',d->>'content',d->>'version',d->'privacyDisclosure'->>'title',d->'privacyDisclosure'->>'content',d->'privacyDisclosure'->>'version'])::text,'UTF8')),'hex'),false);
end $f$;
create function public.bl_agreement_candidate_commit_market_manual(p_tenant_id text,p_entries jsonb,p_merges jsonb,p_group_id text,p_email text,p_manual_consent jsonb) returns jsonb language plpgsql security definer set search_path='' as $f$
declare e jsonb;r jsonb;a jsonb;d jsonb;sid text;rid text;actor uuid;fp text;saved jsonb;prior bl_agreement_private.manual_registration_consent%rowtype;actual_audit uuid;
begin
 if p_tenant_id is distinct from 'tuibile' or jsonb_typeof(p_entries) is distinct from 'array' or jsonb_array_length(p_entries)<>1 or p_merges is distinct from '[]'::jsonb or jsonb_typeof(p_manual_consent) is distinct from 'object' then raise exception 'Invalid organizer consent scope' using errcode='23514';end if;
 e:=p_entries->0;r:=e->'row';a:=e->'audit';sid:=r->>'session_id';rid:=r->>'id';d:=p_manual_consent->'agreement';actor:=(p_manual_consent->>'actorId')::uuid;fp:=a->'meta_json'->>'requestFingerprint';
 if nullif(rid,'') is null or nullif(sid,'') is null or sid='SES_46f5567c897d42a181d6' or actor is null or r->>'tenant_id' is distinct from p_tenant_id or lower(btrim(r->>'email')) is distinct from lower(btrim(p_email)) or nullif(btrim(p_email),'') is null or jsonb_typeof(e->'manual') is distinct from 'object' or nullif(btrim(e->'manual'->>'actorEmail'),'') is null or a->>'tenant_id' is distinct from p_tenant_id or a->>'target_id' is distinct from rid or a->>'target_table' is distinct from 'registrations' or a->>'action' is distinct from 'admin_manual_registration' or lower(btrim(a->>'actor_email')) is distinct from lower(btrim(e->'manual'->>'actorEmail')) or coalesce(fp,'') !~ '^[a-f0-9]{64}$'
 or p_manual_consent->>'tenant' is distinct from p_tenant_id or p_manual_consent->>'sessionId' is distinct from sid or p_manual_consent->>'registrationId' is distinct from rid or p_manual_consent->>'source' is distinct from 'organizer-confirmed-applicant-consent' or p_manual_consent->'confirmed' is distinct from 'true'::jsonb or (p_manual_consent-array['tenant','sessionId','registrationId','actorId','agreement','source','confirmed'])<>'{}'::jsonb then raise exception 'Invalid organizer consent scope' using errcode='23514';end if;
 perform 1 from bl_agreement_private.final_submission_readiness where tenant=p_tenant_id and native_enabled for share;
 if not found then raise exception 'Organizer consent route unavailable' using errcode='42501';end if;
 perform 1 from public.sessions where (tenant_id,id)=(p_tenant_id,sid) for update;
 if not found then raise exception 'Organizer consent session unavailable' using errcode='23514';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_tenant_id||':'||lower(btrim(p_email)),0));
 select * into prior from bl_agreement_private.manual_registration_consent x where (x.tenant,x.session_id,x.registration_id)=(p_tenant_id,sid,rid) for update;
 if found then
  if (prior.actor_id,prior.request_fingerprint,prior.document) is distinct from (actor,fp,d) then raise exception 'Organizer consent replay mismatch' using errcode='23514';end if;
  saved:=public.commit_market_registration(p_tenant_id,p_entries,p_merges,p_group_id,p_email);
  if saved->>'ok' is distinct from 'true' or saved->>'replayed' is distinct from 'true' then raise exception 'Organizer consent original receipt missing' using errcode='23514';end if;
  return saved||jsonb_build_object('manualConsentConfirmed',true,'manualConsentSource',prior.source,'manualConsentConfirmedAt',prior.confirmed_at,'agreementSigningPending',false,'agreementSigningComplete',false);
 end if;
 if exists(select 1 from public.registrations x where (x.tenant_id,x.session_id,x.id)=(p_tenant_id,sid,rid)) then raise exception 'Historical registration cannot be reclassified as organizer-confirmed consent' using errcode='23514';end if;
 if not bl_agreement_private.manual_current_document(p_tenant_id,sid,d) then raise exception 'Organizer consent agreement changed before receipt commit' using errcode='23514';end if;
 -- Scoped transaction admission preserves the prior exact manual market core, including legitimate capacity, payment and day-op handling.
 perform set_config('bl.final_native_admission',jsonb_build_array(jsonb_build_array(p_tenant_id,sid,rid,encode(sha256(convert_to(lower(btrim(p_email)),'UTF8')),'hex')))::text,true);
 saved:=public.commit_market_registration(p_tenant_id,p_entries,p_merges,p_group_id,p_email);
 perform set_config('bl.final_native_admission','',true);
 if saved->>'ok' is distinct from 'true' then return saved;end if;
 if saved->>'replayed'='true' or not exists(select 1 from public.registrations x where (x.tenant_id,x.session_id,x.id)=(p_tenant_id,sid,rid) and lower(btrim(x.email))=lower(btrim(p_email)) and x.final_submission_pending is null) then raise exception 'Organizer consent receipt mismatch' using errcode='23514';end if;
 select id into actual_audit from public.audit_logs x where x.tenant_id=p_tenant_id and x.target_id=rid and x.target_table='registrations' and x.action='admin_manual_registration' and lower(btrim(x.actor_email))=lower(btrim(e->'manual'->>'actorEmail')) and x.meta_json->>'requestFingerprint'=fp;
 if not found or actual_audit is distinct from (a->>'id')::uuid then raise exception 'Organizer consent audit mismatch' using errcode='23514';end if;
 insert into bl_agreement_private.manual_registration_consent(tenant,session_id,registration_id,actor_id,audit_id,request_fingerprint,document,source) values(p_tenant_id,sid,rid,actor,actual_audit,fp,d,'organizer-confirmed-applicant-consent') returning * into prior;
 return saved||jsonb_build_object('manualConsentConfirmed',true,'manualConsentSource',prior.source,'manualConsentConfirmedAt',prior.confirmed_at,'agreementSigningPending',false,'agreementSigningComplete',false);
end $f$;
-- Only the existing service-authenticated operator route may call this. No public role can submit or read evidence.
create function public.bl_agreement_candidate_manual_consent_status(t text,s text,r text) returns jsonb language sql stable security definer set search_path='' as $f$
 select jsonb_build_object('manualConsentConfirmed',true,'manualConsentSource',x.source,'manualConsentConfirmedAt',x.confirmed_at,'agreementVersion',x.document->>'version','agreementRevision',x.document->>'revision','agreementSigningComplete',false) from bl_agreement_private.manual_registration_consent x where (x.tenant,x.session_id,x.registration_id)=(t,s,r)
$f$;
revoke all on function bl_agreement_private.manual_current_document(text,text,jsonb),public.bl_agreement_candidate_commit_market_manual(text,jsonb,jsonb,text,text,jsonb),public.bl_agreement_candidate_manual_consent_status(text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.bl_agreement_candidate_commit_market_manual(text,jsonb,jsonb,text,text,jsonb),public.bl_agreement_candidate_manual_consent_status(text,text,text) to service_role;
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
 sticky:=exists(select 1 from bl_agreement_private.submission_groups x where x.tenant=new.tenant_id) or exists(select 1 from bl_agreement_private.duo_representative_receipt x where x.tenant=new.tenant_id) or exists(select 1 from bl_agreement_private.manual_registration_consent x where x.tenant=new.tenant_id);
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
COMMIT;
