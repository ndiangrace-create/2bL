-- Isolated prospective duo representative v3. Apply after hold+mixed+rule history schemas; defaults OFF.
BEGIN;
alter table bl_agreement_private.final_submission_readiness add column duo_rep_enabled boolean not null default false;
create table bl_agreement_private.duo_representative_stage(
 stage_ref uuid primary key references public.coser_wire_team_once(ref) on delete cascade deferrable initially deferred,
 tenant text not null check(tenant='tuibile'),session_id text not null check(session_id='SES_46f5567c897d42a181d6'),
 member_id text not null,request_id uuid not null,hash text not null check(hash~'^[a-f0-9]{64}$'),rule_version text not null,
 declaration jsonb not null,accepted_at timestamptz not null default clock_timestamp(),
 unique(tenant,session_id,member_id,request_id,hash)
);
create table bl_agreement_private.duo_representative_receipt(
 receipt_id uuid not null,
 tenant text not null check(tenant='tuibile'),session_id text not null check(session_id='SES_46f5567c897d42a181d6'),
 registration_id text not null unique,rule_version text not null,accepted_at timestamptz not null,
 declaration jsonb not null,created_at timestamptz not null default clock_timestamp(),
 primary key(tenant,session_id,receipt_id), foreign key(tenant,session_id,receipt_id) references public.coser_receipt(tenant_id,session_id,id)
);
alter table bl_agreement_private.duo_representative_stage enable row level security;
alter table bl_agreement_private.duo_representative_receipt enable row level security;
revoke all on bl_agreement_private.duo_representative_stage,bl_agreement_private.duo_representative_receipt from public,anon,authenticated,service_role;
create function bl_agreement_private.duo_rep_readiness_guard() returns trigger language plpgsql security definer set search_path='' as $f$
begin
 if old.duo_rep_enabled and not new.duo_rep_enabled and
 (exists(select 1 from bl_agreement_private.duo_representative_receipt x where x.tenant=old.tenant) or exists(select 1 from bl_agreement_private.duo_representative_stage x where x.tenant=old.tenant))
 then raise exception 'Representative evidence retained; close intake rather than reopen legacy path' using errcode='55000';end if;
 return new;
end $f$;
create trigger duo_rep_readiness_guard before update of duo_rep_enabled on bl_agreement_private.final_submission_readiness for each row execute function bl_agreement_private.duo_rep_readiness_guard();
create function bl_agreement_private.duo_rep_receipt_immutable() returns trigger language plpgsql security definer set search_path='' as $f$
begin raise exception 'Duo representative declaration immutable' using errcode='55000';end $f$;
create trigger duo_rep_receipt_immutable before update or delete on bl_agreement_private.duo_representative_receipt for each row execute function bl_agreement_private.duo_rep_receipt_immutable();
create function bl_agreement_private.duo_rep_ready(t text,s text) returns boolean language sql stable security definer set search_path='' as $f$
 select t='tuibile' and s='SES_46f5567c897d42a181d6' and exists(select 1 from bl_agreement_private.final_submission_readiness x where x.tenant=t and x.duo_rep_enabled)
 and exists(select 1 from public.sessions x where (x.tenant_id,x.id)=(t,s) and x.agreement_required and x.agreement_version='261231-1' and length(x.agreement_content)>0)
 and exists(select 1 from bl_agreement_private.coser_rule_revision_history x join public.coser_event_option o on (o.tenant_id,o.session_id,o.kind,o.rule_version)=(x.tenant,x.session_id,x.kind,x.rule_version) where (x.tenant,x.session_id,x.kind,x.contract_version)=(t,s,'duo','261231-1') and x.rule_text=o.rule_text)
$f$;
create function public.bl_agreement_candidate_duo_rep_readiness(p_t text,p_s text) returns jsonb language sql stable security definer set search_path='' as $f$
 select jsonb_build_object('ready',bl_agreement_private.duo_rep_ready(p_t,p_s),'tenant',p_t,'sessionId',p_s,'version','duo-representative-v3-20261231')
$f$;
create function bl_agreement_private.duo_rep_doc_matches(t text,s text,d jsonb) returns boolean language sql stable security definer set search_path='' as $f$
 select coalesce(jsonb_typeof(d)='object' and d ?& array['title','content','version','revision','privacyDisclosure']
 and (d-array['title','content','version','revision','privacyDisclosure'])='{}'::jsonb
 and d->>'title'='幻日祭活動規範合約｜261231-1' and d->>'version'='261231-1' and d->>'revision' ~ '^[a-f0-9]{64}$'
 and jsonb_typeof(d->'privacyDisclosure')='object' and (d->'privacyDisclosure') ?& array['title','content','version']
 and ((d->'privacyDisclosure')-array['title','content','version'])='{}'::jsonb
 and d->'privacyDisclosure'->>'title'='個人資料蒐集告知事項' and d->'privacyDisclosure'->>'version'='2026-12-31-signing-v3'
 and encode(sha256(convert_to(d->'privacyDisclosure'->>'content','UTF8')),'hex')='0ff1f58e5ee3cdc63bf4cea80bf0906c02ce01e7f49ac1382a724596f2b83a67'
 and d->>'revision'=encode(sha256(convert_to(array_to_json(array['2bl-agreement-document/v1',d->>'title',d->>'content',d->>'version',d->'privacyDisclosure'->>'title',d->'privacyDisclosure'->>'content',d->'privacyDisclosure'->>'version'])::text,'UTF8')),'hex')
 and exists(select 1 from public.sessions x where (x.tenant_id,x.id)=(t,s) and x.agreement_required and x.agreement_version='261231-1' and x.agreement_content=d->>'content')
 and (select count(*) from public.coser_event_option o join bl_agreement_private.coser_rule_revision_history h on (h.tenant,h.session_id,h.kind,h.rule_version,h.rule_text)=(o.tenant_id,o.session_id,o.kind,o.rule_version,o.rule_text)
  where (o.tenant_id,o.session_id)=(t,s) and h.contract_version='261231-1' and h.contract_sha256=encode(sha256(convert_to(d->>'content','UTF8')),'hex'))=5,false)
$f$;
create function bl_agreement_private.duo_rep_stage_guard() returns trigger language plpgsql security definer set search_path='' as $f$
begin
 if new.tenant_id='tuibile' and new.session_id='SES_46f5567c897d42a181d6' and exists(select 1 from bl_agreement_private.final_submission_readiness r where r.tenant=new.tenant_id and r.duo_rep_enabled)
 and (current_setting('bl.duo_rep_stage',true) is distinct from new.ref::text or not exists(select 1 from bl_agreement_private.duo_representative_stage x where (x.stage_ref,x.tenant,x.session_id,x.member_id,x.request_id,x.hash,x.rule_version)=(new.ref,new.tenant_id,new.session_id,new.member_id,new.request_id,new.hash,new.rule_version)))
 then raise exception 'Use current representative-only duo stage' using errcode='42501';end if;
 return new;
end $f$;
create trigger duo_rep_stage_guard before insert on public.coser_wire_team_once for each row execute function bl_agreement_private.duo_rep_stage_guard();
create function public.bl_agreement_candidate_duo_rep_stage(t text,s text,m text,req uuid,h text,v text,r uuid,p jsonb,pr jsonb,expiry timestamptz,photo uuid,p_declaration jsonb)
returns uuid language plpgsql security definer set search_path='' as $f$
declare prior bl_agreement_private.duo_representative_stage%rowtype;stage_id uuid;actual uuid;
begin
 perform 1 from bl_agreement_private.final_submission_readiness where tenant=t and duo_rep_enabled for share;
 if not found or not bl_agreement_private.duo_rep_ready(t,s) then raise exception 'Duo representative stage not ready' using errcode='42501';end if;
 if r is null or req is null or nullif(btrim(m),'') is null or h is null or h !~ '^[a-f0-9]{64}$' or jsonb_typeof(p_declaration) is distinct from 'object' or (p_declaration-array['accepted','version','text','guardianPaperRequired','guardianRoles','actorId','agreement'])<>'{}'::jsonb
 or p_declaration->'accepted' is distinct from 'true'::jsonb or p_declaration->>'version' is distinct from 'duo-representative-v3-20261231'
 or p_declaration->>'text' is distinct from '我已閱讀並同意活動規範及個資告知，並已向隊友說明、取得其同意由我代表本組報名及提供姓名、角色、年齡、電話與電子郵件；如有未滿18歲成員，已取得其法定代理人同意。'
 or jsonb_typeof(p_declaration->'guardianPaperRequired') is distinct from 'boolean'
 or jsonb_typeof(p_declaration->'guardianRoles') is distinct from 'array'
 or (p_declaration->'guardianRoles') not in ('[]'::jsonb,'["duo-1"]'::jsonb,'["duo-2"]'::jsonb,'["duo-1","duo-2"]'::jsonb)
 or (p_declaration->>'guardianPaperRequired')::boolean is distinct from (jsonb_array_length(p_declaration->'guardianRoles')>0) or (p_declaration->>'actorId')::uuid is null or not bl_agreement_private.duo_rep_doc_matches(t,s,p_declaration->'agreement')
 then raise exception 'Duo representative consent invalid' using errcode='23514';end if;
 -- Serialize with same canonical intake lock order, then the exact request identity.
 perform 1 from public.coser_native_settings x where (x.tenant_id,x.session_id)=(t,s) for share;
 perform 1 from public.coser_event_config x where (x.tenant_id,x.session_id)=(t,s) for update;
 perform 1 from public.sessions x where (x.tenant_id,x.id)=(t,s) for share;
 perform 1 from public.coser_event_option x where (x.tenant_id,x.session_id)=(t,s) order by x.kind for share;
 if not bl_agreement_private.duo_rep_doc_matches(t,s,p_declaration->'agreement') or not exists(select 1 from public.coser_event_option x where (x.tenant_id,x.session_id,x.kind,x.rule_version)=(t,s,'duo',v)) then raise exception 'Duo current rule changed' using errcode='23514';end if;
 select * into prior from bl_agreement_private.duo_representative_stage x where (x.tenant,x.session_id,x.member_id,x.request_id,x.hash)=(t,s,m,req,h) for update;
 if found then
  if prior.rule_version is distinct from v or prior.declaration is distinct from p_declaration then raise exception 'Duo declaration replay mismatch' using errcode='23514';end if;
  stage_id:=prior.stage_ref;
 else
  if exists(select 1 from public.coser_wire_team_once x where (x.tenant_id,x.session_id,x.member_id,x.request_id,x.hash)=(t,s,m,req,h)) then raise exception 'Legacy staged duo cannot be reclassified' using errcode='23514';end if;
  stage_id:=r;
  insert into bl_agreement_private.duo_representative_stage(stage_ref,tenant,session_id,member_id,request_id,hash,rule_version,declaration) values(stage_id,t,s,m,req,h,v,p_declaration);
 end if;
 perform set_config('bl.duo_rep_stage',stage_id::text,true);
 actual:=public.coser_wire_team_once_stage(t,s,m,req,h,v,stage_id,p,pr,expiry,photo);
 perform set_config('bl.duo_rep_stage','',true);
 if actual is distinct from stage_id then raise exception 'Protected representative stage not committed' using errcode='23514';end if;
 return actual;
end $f$;
create function bl_agreement_private.duo_rep_entry_guard() returns trigger language plpgsql security definer set search_path='' as $f$
begin
 if new.tenant_id='tuibile' and new.session_id='SES_46f5567c897d42a181d6' and new.kind='duo'
 and exists(select 1 from bl_agreement_private.final_submission_readiness r where r.tenant=new.tenant_id and r.duo_rep_enabled)
 and (current_setting('bl.duo_rep_receipt',true) is distinct from new.protected_ref::text or not exists(select 1 from bl_agreement_private.duo_representative_stage x where (x.stage_ref,x.tenant,x.session_id,x.member_id,x.rule_version)=(new.protected_ref,new.tenant_id,new.session_id,new.member_id,new.rule_version)))
 then raise exception 'Use current representative-only duo receipt' using errcode='42501';end if;
 return new;
end $f$;
create trigger duo_rep_entry_guard before insert on public.coser_entry for each row execute function bl_agreement_private.duo_rep_entry_guard();
create function public.bl_agreement_candidate_duo_rep_status(t text,s text,r uuid) returns jsonb language sql stable security definer set search_path='' as $f$
 select jsonb_build_object('accepted',true,'version',x.declaration->>'version','acceptedAt',x.accepted_at,'guardianPaperRequired',x.declaration->'guardianPaperRequired')
 from bl_agreement_private.duo_representative_receipt x where (x.tenant,x.session_id,x.receipt_id)=(t,s,r)
$f$;
revoke all on function bl_agreement_private.duo_rep_readiness_guard(),bl_agreement_private.duo_rep_receipt_immutable(),bl_agreement_private.duo_rep_ready(text,text),bl_agreement_private.duo_rep_doc_matches(text,text,jsonb),bl_agreement_private.duo_rep_stage_guard(),bl_agreement_private.duo_rep_entry_guard() from public,anon,authenticated,service_role;
revoke all on function public.bl_agreement_candidate_duo_rep_readiness(text,text),public.bl_agreement_candidate_duo_rep_stage(text,text,text,uuid,text,text,uuid,jsonb,jsonb,timestamptz,uuid,jsonb),public.bl_agreement_candidate_duo_rep_status(text,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.bl_agreement_candidate_duo_rep_readiness(text,text),public.bl_agreement_candidate_duo_rep_stage(text,text,text,uuid,text,text,uuid,jsonb,jsonb,timestamptz,uuid,jsonb),public.bl_agreement_candidate_duo_rep_status(text,text,uuid) to service_role;
COMMIT;
