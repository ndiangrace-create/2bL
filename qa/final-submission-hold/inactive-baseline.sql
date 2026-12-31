-- 2BL prospective contract/hold and representative v3 INACTIVE schema only. No customer data updates.
BEGIN;
SET TRANSACTION ISOLATION LEVEL REPEATABLE READ;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='45s';
DO $hold_preflight$
BEGIN
 IF (SELECT enabled FROM bl_agreement_private.production_readiness WHERE tenant='tuibile' AND revision='2bl-signing-production-v1-20261231') IS DISTINCT FROM true
 OR (SELECT enabled FROM public.coser_native_attendance_readiness WHERE (tenant_id,session_id)=('tuibile','SES_46f5567c897d42a181d6')) IS DISTINCT FROM true
 OR (SELECT accepting FROM public.coser_event_config WHERE (tenant_id,session_id)=('tuibile','SES_46f5567c897d42a181d6')) IS DISTINCT FROM true THEN RAISE EXCEPTION 'Existing signing, attendance, or intake state changed';END IF;
 IF to_regclass('bl_agreement_private.final_submission_readiness') IS NOT NULL OR to_regclass('bl_agreement_private.coser_rule_revision_history') IS NOT NULL
 OR to_regprocedure('public.coser_full_export_snapshot_v3(text,text,text,text)') IS NOT NULL OR to_regclass('bl_agreement_private.manual_registration_consent') IS NOT NULL OR to_regclass('bl_agreement_private.duo_representative_receipt') IS NOT NULL OR to_regclass('bl_agreement_private.deferred_bundle_merges') IS NOT NULL
 OR EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND ((table_name='registrations' AND column_name='final_submission_pending') OR (table_name='coser_native_dated_arrivals' AND column_name='guardian_paper_verified')))
 THEN RAISE EXCEPTION 'Hold schema already present; do not rerun';END IF;
 IF md5(pg_get_functiondef(to_regprocedure('public.commit_market_registration(text,jsonb,jsonb,text,text)'))) IS DISTINCT FROM 'bf356854e82b8c7b194febbb6febb191'
 OR md5(pg_get_functiondef(to_regprocedure('public.coser_wire_team_once_stage(text,text,text,uuid,text,text,uuid,jsonb,jsonb,timestamp with time zone,uuid)'))) IS DISTINCT FROM '1cbe5a2b674be58178d985a0491cc113'
 THEN RAISE EXCEPTION 'Actual protected core definition changed';END IF;
 IF NOT has_function_privilege('service_role','public.commit_market_registration(text,jsonb,jsonb,text,text)','execute') OR NOT has_function_privilege('service_role','public.coser_wire_team_once_stage(text,text,text,uuid,text,text,uuid,jsonb,jsonb,timestamp with time zone,uuid)','execute')
 THEN RAISE EXCEPTION 'Existing service permissions changed';END IF;
 IF md5(pg_get_functiondef(to_regprocedure('public.coser_full_export_snapshot(text,text,text,text)'))) IS DISTINCT FROM 'd0c520612c68d553a81a414876cb5152' OR NOT has_function_privilege('service_role','public.coser_full_export_snapshot(text,text,text,text)','execute') OR has_function_privilege('anon','public.coser_full_export_snapshot(text,text,text,text)','execute') OR has_function_privilege('authenticated','public.coser_full_export_snapshot(text,text,text,text)','execute') THEN RAISE EXCEPTION 'Existing protected export definition or permissions changed';END IF;
 -- Store only six aggregate counts for this transaction, not in any table.
 PERFORM pg_catalog.set_config('bl.hold_preflight_counts',jsonb_build_object(
 'scopes',(SELECT count(*) FROM bl_agreement_private.signing_scopes),
 'proofs',(SELECT count(*) FROM bl_agreement_private.signed_proofs),
 'registrations',(SELECT count(*) FROM public.registrations),
 'payments',(SELECT count(*) FROM public.payments),
 'receipts',(SELECT count(*) FROM public.coser_receipt),
 'entries',(SELECT count(*) FROM public.coser_entry))::text,true);
END $hold_preflight$;

-- exact isolated candidate coser-final-submission-hold.sql git:4bc495e947a7e240d69f43f7864efc7074c9452f
-- Isolated design candidate. Not a production migration. Scope only newly created held Coser submissions.
alter table public.registrations add column final_submission_pending boolean;
create table bl_agreement_private.final_submission_readiness(tenant text primary key check(tenant='tuibile'),enabled boolean not null default false);
insert into bl_agreement_private.final_submission_readiness values('tuibile',false);
create table bl_agreement_private.submission_groups(
 id uuid primary key default gen_random_uuid(),tenant text not null check(tenant='tuibile'),
 source_kind text not null check(source_kind in ('coser','ordinary','bundle')),
 source_key text not null,created_at timestamptz not null default clock_timestamp(),finalized_at timestamptz,
 unique(tenant,source_kind,source_key)
);
create table bl_agreement_private.submission_group_members(
 group_id uuid not null references bl_agreement_private.submission_groups(id),
 tenant text not null,session_id text not null,registration_id text not null,
 primary key(tenant,registration_id),unique(group_id,session_id,registration_id)
);
create table bl_agreement_private.submission_group_scopes(
 group_id uuid not null references bl_agreement_private.submission_groups(id),
 scope_id uuid primary key references bl_agreement_private.signing_scopes(id),
 confirmed_at timestamptz,confirmation_source text check(confirmation_source in ('signer-final','organizer-physical-paper')),paper_reviewed_at timestamptz,paper_review_actor uuid,
 check((confirmed_at is null)=(confirmation_source is null)),check((paper_reviewed_at is null)=(paper_review_actor is null)),check(confirmation_source is distinct from 'organizer-physical-paper' or paper_reviewed_at is not null)
);
create index submission_group_scope_idx on bl_agreement_private.submission_group_scopes(group_id);
create index submission_group_member_idx on bl_agreement_private.submission_group_members(group_id);
alter table bl_agreement_private.final_submission_readiness enable row level security;
alter table bl_agreement_private.submission_groups enable row level security;
alter table bl_agreement_private.submission_group_members enable row level security;
alter table bl_agreement_private.submission_group_scopes enable row level security;
revoke all on bl_agreement_private.final_submission_readiness,bl_agreement_private.submission_groups,bl_agreement_private.submission_group_members,bl_agreement_private.submission_group_scopes from public,anon,authenticated,service_role;
create function bl_agreement_private.assert_submission_hold_ready(t text) returns void language plpgsql security definer set search_path='' as $f$
begin
 perform 1 from bl_agreement_private.final_submission_readiness r where r.tenant=t and r.enabled for share;
 if not found then raise exception 'Final submission hold not ready' using errcode='42501';end if;
end $f$;
create function bl_agreement_private.submission_group_projection(gid uuid,own_scope uuid default null) returns jsonb language plpgsql stable security definer set search_path='' as $f$
declare g bl_agreement_private.submission_groups%rowtype;n integer;c integer;p integer;own_state text;own_basis text;st text;
begin
 select * into g from bl_agreement_private.submission_groups where id=gid;
 if not found then return null;end if;
 select count(*)::int,count(*) filter(where x.confirmed_at is not null)::int,count(*) filter(where x.confirmed_at is not null and q.mode='paper' and x.paper_reviewed_at is null)::int into n,c,p
 from bl_agreement_private.submission_group_scopes x left join bl_agreement_private.signed_proofs q on q.scope_id=x.scope_id where x.group_id=gid;
 if n<1 then raise exception 'Incomplete submission scope group' using errcode='23514';end if;
 if own_scope is not null then
  select case when x.confirmed_at is not null then 'confirmed' when q.scope_id is not null then 'ready-to-finalize' else 'unsigned' end,x.confirmation_source into own_state,own_basis
  from bl_agreement_private.submission_group_scopes x left join bl_agreement_private.signed_proofs q on q.scope_id=x.scope_id where x.group_id=gid and x.scope_id=own_scope;
  if not found then return null;end if;
 end if;
 st:=case when g.finalized_at is not null then 'finalized' when c<n then 'awaiting-signatures' else 'awaiting-paper-review' end;
 return jsonb_build_object('ok',true,'submissionGroupId',gid,'submissionKind',g.source_kind,'submissionState',st,'state',st,'agreementSigningPending',st<>'finalized','agreementSigningComplete',st='finalized','ownState',own_state,'ownCompletionBasis',own_basis,'requiredCount',n,'confirmedCount',c,'remainingCount',n-c,'paperPendingCount',p);
end $f$;
create function bl_agreement_private.maybe_finalize_submission(gid uuid) returns void language plpgsql security definer set search_path='' as $f$
begin
 -- Caller holds group row FOR UPDATE. No registration/review/finance row writes, avoiding lock inversion.
 if exists(select 1 from bl_agreement_private.submission_group_scopes where group_id=gid)
 and not exists(select 1 from bl_agreement_private.submission_group_scopes x left join bl_agreement_private.signed_proofs q on q.scope_id=x.scope_id where x.group_id=gid and (x.confirmed_at is null or (q.scope_id is null and x.confirmation_source is distinct from 'organizer-physical-paper') or ((q.mode='paper' or x.confirmation_source='organizer-physical-paper') and x.paper_reviewed_at is null))) then
  update bl_agreement_private.submission_groups set finalized_at=coalesce(finalized_at,clock_timestamp()) where id=gid and finalized_at is null;
  if found then
   perform set_config('bl.final_submission_marker',gid::text||':finalize',true);
   update public.registrations z set final_submission_pending=false from bl_agreement_private.submission_group_members m where m.group_id=gid and (z.tenant_id,z.session_id,z.id)=(m.tenant,m.session_id,m.registration_id) and z.final_submission_pending=true;
   perform set_config('bl.final_submission_marker','',true);
  end if;
 end if;
end $f$;
-- No source truth is invented. Only exact real newly committed canonical Coser receipts become held.
create function bl_agreement_private.open_coser_submission_hold(t text,s text,rid uuid,regs jsonb,plans jsonb) returns uuid language plpgsql security definer set search_path='' as $f$
declare gid uuid;j jsonb;k jsonb;regid text;scid uuid;n integer;
begin
 perform bl_agreement_private.assert_submission_hold_ready(t);
 if t<>'tuibile' or s<>'SES_46f5567c897d42a181d6' or rid is null or jsonb_typeof(regs) is distinct from 'array' or jsonb_typeof(plans) is distinct from 'array' or jsonb_array_length(regs) not between 1 and 5 or jsonb_array_length(plans) not between 1 and 6 then raise exception 'Invalid submission hold shape' using errcode='23514';end if;
 if (select count(distinct x->>'registrationId') from jsonb_array_elements(regs)x)<>jsonb_array_length(regs) or (select count(distinct x->>'scopeId') from jsonb_array_elements(plans)x)<>jsonb_array_length(plans) then raise exception 'Duplicate held identity' using errcode='23514';end if;
 insert into bl_agreement_private.submission_groups(tenant,source_kind,source_key) values(t,'coser',rid::text) returning id into gid;
 for j in select value from jsonb_array_elements(regs) loop
  regid:=j->>'registrationId';
  if regid is distinct from 'REG-COSER-'||replace(rid::text,'-','')||'-'||(j->>'kind') or not exists(select 1 from public.registrations z join public.coser_entry e on (z.tenant_id,z.session_id,z.coser_native_core_receipt_id,z.coser_native_core_kind)=(e.tenant_id,e.session_id,e.receipt_id,e.kind) where (z.tenant_id,z.session_id,z.id,z.coser_native_core_receipt_id,z.coser_native_core_kind)=(t,s,regid,rid,j->>'kind') and z.review_status='待審核' and z.payment_status in ('未繳費','免費') and coalesce(z.paid_amount,0)=0 and e.status='pending') then
   raise exception 'Held receipt was not pristine pending and unpaid' using errcode='23514';end if;
  insert into bl_agreement_private.submission_group_members values(gid,t,s,regid);
  perform set_config('bl.final_submission_marker',gid::text||':open',true);
  update public.registrations set final_submission_pending=true where tenant_id=t and session_id=s and id=regid and final_submission_pending is null;
  if not found then raise exception 'Held registration marker mismatch' using errcode='23514';end if;
  perform set_config('bl.final_submission_marker','',true);
 end loop;
 for k in select value from jsonb_array_elements(plans) loop
  scid:=(k->>'scopeId')::uuid;regid:='REG-COSER-'||replace(rid::text,'-','')||'-'||(k->>'kind');
  if not exists(select 1 from bl_agreement_private.signing_scopes x join bl_agreement_private.submission_group_members m on (m.tenant,m.session_id,m.registration_id)=(x.tenant,x.session_id,x.registration_id) where m.group_id=gid and x.id=scid and (x.tenant,x.session_id,x.registration_id,x.role,x.signer_id)=(t,s,regid,k->>'role',(k->>'signerId')::uuid) and x.enabled and x.document=k->'agreement') then raise exception 'Held scope not exact' using errcode='23514';end if;
  insert into bl_agreement_private.submission_group_scopes(group_id,scope_id) values(gid,scid);
 end loop;
 select count(*) into n from bl_agreement_private.signing_scopes x join bl_agreement_private.submission_group_members m on (m.tenant,m.session_id,m.registration_id)=(x.tenant,x.session_id,x.registration_id) where m.group_id=gid;
 if n<>jsonb_array_length(plans) then raise exception 'Not all real scopes held' using errcode='23514';end if;
 return gid;
end $f$;
-- Exactly same canonical receipt/price/date/scope/outbox core; additional hold commits in same transaction.
create function public.bl_agreement_candidate_coser_native_dates_hold(
 p_t text,p_s text,p_m text,p_req uuid,p_h text,p_entries jsonb,p_price_revision uuid,
 p_availability jsonb,p_contract_sources jsonb,p_signing_plans jsonb,p_deliveries jsonb)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare saved jsonb;gid uuid;rid uuid;
begin
 perform bl_agreement_private.assert_submission_hold_ready(p_t);
 saved:=public.bl_agreement_candidate_coser_native_dates(p_t,p_s,p_m,p_req,p_h,p_entries,p_price_revision,p_availability,p_contract_sources,p_signing_plans,p_deliveries);
 if saved->>'ok' is distinct from 'true' then return saved;end if;
 rid:=(saved->>'receipt')::uuid;
 if saved->>'replayed'='true' then
  select id into gid from bl_agreement_private.submission_groups where (tenant,source_kind,source_key)=(p_t,'coser',rid::text);
  if not found then return saved||jsonb_build_object('submissionState','legacy','state','legacy','agreementSigningPending',false,'agreementSigningComplete',false);end if;
 else gid:=bl_agreement_private.open_coser_submission_hold(p_t,p_s,rid,saved->'registrations',p_signing_plans);end if;
 return saved||bl_agreement_private.submission_group_projection(gid);
end $f$;
create function public.bl_agreement_candidate_submission_status(t text,s text,r text,k text,a uuid) returns jsonb language plpgsql stable security definer set search_path='' as $f$
declare sc uuid;gid uuid;
begin
 select x.id into sc from bl_agreement_private.signing_scopes x where (x.tenant,x.session_id,x.registration_id,x.role,x.signer_id)=(t,s,r,k,a) and x.enabled;
 if not found then return jsonb_build_object('ok',false,'code','unavailable');end if;
 select group_id into gid from bl_agreement_private.submission_group_scopes where scope_id=sc;
 if not found then return jsonb_build_object('ok',true,'submissionState','legacy','state','legacy','agreementSigningPending',false,'agreementSigningComplete',false);end if;
 return bl_agreement_private.submission_group_projection(gid,sc);
end $f$;
-- Narrow group status by known authorized registration; caller must verify existing member owner/session or fresh admin.
create function public.bl_agreement_candidate_registration_submission_state(t text,s text,r text) returns jsonb language plpgsql stable security definer set search_path='' as $f$
declare gid uuid;
begin
 select group_id into gid from bl_agreement_private.submission_group_members where (tenant,session_id,registration_id)=(t,s,r);
 if not found then return jsonb_build_object('ok',true,'submissionState','legacy','state','legacy','agreementSigningPending',false,'agreementSigningComplete',false);end if;
 return bl_agreement_private.submission_group_projection(gid);
end $f$;
revoke all on function public.bl_agreement_candidate_registration_submission_state(text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.bl_agreement_candidate_registration_submission_state(text,text,text) to service_role;
create function public.bl_agreement_candidate_submission_mine_status(t text,s text,a uuid) returns jsonb language sql stable security definer set search_path='' as $f$
 select coalesce(jsonb_agg(bl_agreement_private.submission_group_projection(h.group_id,x.id)||jsonb_build_object('registrationId',x.registration_id,'role',x.role,'sessionId',x.session_id) order by x.registration_id,x.role),'[]'::jsonb)
 from bl_agreement_private.signing_scopes x join bl_agreement_private.submission_group_scopes h on h.scope_id=x.id where (x.tenant,x.session_id,x.signer_id)=(t,s,a) and x.enabled
$f$;
-- Existing owner/superadmin exact session authorization remains in Worker before and after private read.
create function public.bl_agreement_candidate_submission_admin_status(t text,s text,r text) returns jsonb language plpgsql stable security definer set search_path='' as $f$
declare gid uuid;v jsonb;people jsonb;
begin
 select group_id into gid from bl_agreement_private.submission_group_members where (tenant,session_id,registration_id)=(t,s,r);
 if not found then return jsonb_build_object('ok',true,'submissionState','legacy','agreementSigningPending',false,'agreementSigningComplete',false,'roles','[]'::jsonb);end if;
 v:=bl_agreement_private.submission_group_projection(gid);
 select coalesce(jsonb_agg(jsonb_build_object('role',x.role,'sessionId',x.session_id,'registrationId',x.registration_id,'signerLabel',x.signer_label,'revision',x.document->>'revision','paperRequiredReason',bl_agreement_private.effective_paper_reason(x),'proofState',case q.mode when 'electronic' then 'signed' when 'paper' then 'paper' else 'unsigned' end,'confirmed',h.confirmed_at is not null,'confirmationSource',h.confirmation_source,'paperVerified',h.paper_reviewed_at is not null,'canVerifyPaper',h.paper_reviewed_at is null and ((q.mode='paper' and h.confirmed_at is not null) or (q.scope_id is null and bl_agreement_private.effective_paper_reason(x) is not null))) order by x.role),'[]'::jsonb) into people
 from bl_agreement_private.signing_scopes x join bl_agreement_private.submission_group_scopes h on h.scope_id=x.id left join bl_agreement_private.signed_proofs q on q.scope_id=x.id where (x.tenant,x.session_id,x.registration_id)=(t,s,r) and h.group_id=gid and x.enabled;
 return v||jsonb_build_object('roles',people);
end $f$;
revoke all on function public.bl_agreement_candidate_submission_mine_status(text,text,uuid),public.bl_agreement_candidate_submission_admin_status(text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.bl_agreement_candidate_submission_mine_status(text,text,uuid),public.bl_agreement_candidate_submission_admin_status(text,text,text) to service_role;
create function public.bl_agreement_candidate_finalize_submission(t text,s text,r text,k text,a uuid,rev text) returns jsonb language plpgsql security definer set search_path='' as $f$
declare sc uuid;gid uuid;
begin
 perform bl_agreement_private.assert_submission_hold_ready(t);
 select x.id,h.group_id into sc,gid from bl_agreement_private.signing_scopes x join bl_agreement_private.submission_group_scopes h on h.scope_id=x.id where (x.tenant,x.session_id,x.registration_id,x.role,x.signer_id)=(t,s,r,k,a) and x.enabled and x.document->>'revision'=rev;
 if not found then return jsonb_build_object('ok',false,'code','unavailable');end if;
 perform 1 from bl_agreement_private.submission_groups where id=gid for update;
 if not exists(select 1 from bl_agreement_private.signed_proofs q where q.scope_id=sc and q.mode in ('electronic','paper')) then return jsonb_build_object('ok',false,'code','signature-required');end if;
 update bl_agreement_private.submission_group_scopes set confirmed_at=coalesce(confirmed_at,clock_timestamp()),confirmation_source=coalesce(confirmation_source,'signer-final') where scope_id=sc;
 perform bl_agreement_private.maybe_finalize_submission(gid);
 return bl_agreement_private.submission_group_projection(gid,sc);
end $f$;
-- Worker must fresh-verify exact organizer owner/superadmin session scope before and after this private mutation.
-- Paper review records actual organizer verification, never creates an electronic or guardian signature.
create function public.bl_agreement_candidate_verify_submission_paper(t text,s text,r text,k text,admin_actor uuid,paper_verified boolean,expected_revision text,expected_proof_state text) returns jsonb language plpgsql security definer set search_path='' as $f$
declare sc uuid;gid uuid;
begin
 perform bl_agreement_private.assert_submission_hold_ready(t);
 if admin_actor is null or paper_verified is distinct from true or expected_proof_state not in ('paper','unsigned') or expected_revision is null then return jsonb_build_object('ok',false,'code','unavailable');end if;
 select x.id,h.group_id into sc,gid from bl_agreement_private.signing_scopes x join bl_agreement_private.submission_group_scopes h on h.scope_id=x.id where (x.tenant,x.session_id,x.registration_id,x.role)=(t,s,r,k) and x.enabled and x.document->>'revision'=expected_revision for update of x;
 if not found then return jsonb_build_object('ok',false,'code','unavailable');end if;
 perform 1 from bl_agreement_private.submission_groups where id=gid for update;
 if (case when exists(select 1 from bl_agreement_private.signed_proofs q where q.scope_id=sc and q.mode='paper') then 'paper' when exists(select 1 from bl_agreement_private.signed_proofs q where q.scope_id=sc and q.mode='electronic') then 'signed' else 'unsigned' end) is distinct from expected_proof_state then return jsonb_build_object('ok',false,'code','stale');end if;
 if exists(select 1 from bl_agreement_private.signed_proofs q where q.scope_id=sc and q.mode='electronic') then return jsonb_build_object('ok',false,'code','paper-proof-required');end if;
 if exists(select 1 from bl_agreement_private.signed_proofs q join bl_agreement_private.submission_group_scopes h on h.scope_id=q.scope_id where q.scope_id=sc and q.mode='paper' and h.confirmed_at is not null) then
  update bl_agreement_private.submission_group_scopes set paper_reviewed_at=coalesce(paper_reviewed_at,clock_timestamp()),paper_review_actor=coalesce(paper_review_actor,admin_actor) where scope_id=sc;
 elsif not exists(select 1 from bl_agreement_private.signed_proofs q where q.scope_id=sc) and exists(select 1 from bl_agreement_private.signing_scopes x where x.id=sc and bl_agreement_private.effective_paper_reason(x) in ('guardian','identity-unverified','shared-contact')) then
  -- Actual verified physical paper from paper-required person / guardian, never represented as an electronic proof.
  update bl_agreement_private.submission_group_scopes set confirmed_at=coalesce(confirmed_at,clock_timestamp()),confirmation_source=coalesce(confirmation_source,'organizer-physical-paper'),paper_reviewed_at=coalesce(paper_reviewed_at,clock_timestamp()),paper_review_actor=coalesce(paper_review_actor,admin_actor) where scope_id=sc;
 else return jsonb_build_object('ok',false,'code','paper-proof-required');end if;
 perform bl_agreement_private.maybe_finalize_submission(gid);
 return bl_agreement_private.submission_group_projection(gid,sc);
end $f$;
create function bl_agreement_private.assert_registration_released(t text,r text) returns void language plpgsql security definer set search_path='' as $f$
declare at_time timestamptz;
begin
 select g.finalized_at into at_time from bl_agreement_private.submission_group_members m join bl_agreement_private.submission_groups g on g.id=m.group_id where (m.tenant,m.registration_id)=(t,r) ;
 if found and at_time is null then raise exception 'Registration awaiting signature final submission' using errcode='55000';end if;
end $f$;
create function bl_agreement_private.guard_held_registration() returns trigger language plpgsql security definer set search_path='' as $f$
declare gid uuid;finalized timestamptz;
begin
 if tg_op='UPDATE' and new.final_submission_pending is distinct from old.final_submission_pending then
  select g.id,g.finalized_at into gid,finalized from bl_agreement_private.submission_group_members m join bl_agreement_private.submission_groups g on g.id=m.group_id where (m.tenant,m.session_id,m.registration_id)=(old.tenant_id,old.session_id,old.id);
  if not found or (to_jsonb(new)-'updated_at'-'final_submission_pending') is distinct from (to_jsonb(old)-'updated_at'-'final_submission_pending') or ((old.final_submission_pending is null and new.final_submission_pending=true and finalized is null and current_setting('bl.final_submission_marker',true)=gid::text||':open') or (old.final_submission_pending=true and new.final_submission_pending=false and finalized is not null and current_setting('bl.final_submission_marker',true)=gid::text||':finalize')) is distinct from true then raise exception 'Final submission marker is internal only' using errcode='42501';end if;
  return new;
 end if;
 if tg_op='DELETE' or (to_jsonb(new)-'updated_at') is distinct from (to_jsonb(old)-'updated_at') then perform bl_agreement_private.assert_registration_released(old.tenant_id,old.id);end if;
 if tg_op='DELETE' then return old;else return new;end if;
end $f$;
create trigger bl_guard_held_registration before update or delete on public.registrations for each row execute function bl_agreement_private.guard_held_registration();
create function bl_agreement_private.guard_held_coser_entry() returns trigger language plpgsql security definer set search_path='' as $f$
begin
 if old.contest_native_reg_id is not null and (tg_op='DELETE' or (to_jsonb(new)-'updated_at') is distinct from (to_jsonb(old)-'updated_at')) then perform bl_agreement_private.assert_registration_released(old.tenant_id,old.contest_native_reg_id);end if;
 return case when tg_op='DELETE' then old else new end;
end $f$;
create trigger bl_guard_held_coser_entry before update or delete on public.coser_entry for each row execute function bl_agreement_private.guard_held_coser_entry();
-- Explicitly gate direct payment/notice writes too, even if a future RPC attempts a separate transaction.
create function bl_agreement_private.guard_held_payment() returns trigger language plpgsql security definer set search_path='' as $f$
begin
 if tg_op<>'INSERT' then perform bl_agreement_private.assert_registration_released(old.tenant_id,old.registration_id);perform bl_agreement_private.assert_registration_released(old.tenant_id,old.reg_id);end if;
 if tg_op<>'DELETE' then perform bl_agreement_private.assert_registration_released(new.tenant_id,new.registration_id);perform bl_agreement_private.assert_registration_released(new.tenant_id,new.reg_id);end if;
 if tg_op='DELETE' then return old;else return new;end if;
end $f$;
create trigger bl_guard_held_payment before insert or update or delete on public.payments for each row execute function bl_agreement_private.guard_held_payment();
create function bl_agreement_private.guard_held_notice() returns trigger language plpgsql security definer set search_path='' as $f$
begin
 if tg_op<>'INSERT' then perform bl_agreement_private.assert_registration_released(old.tenant_id,old.registration_id);end if;
 if tg_op<>'DELETE' then perform bl_agreement_private.assert_registration_released(new.tenant_id,new.registration_id);end if;
 if tg_op='DELETE' then return old;else return new;end if;
end $f$;
create trigger bl_guard_held_notice before insert or update or delete on public.coser_native_review_outbox for each row execute function bl_agreement_private.guard_held_notice();
create function public.bl_agreement_candidate_submission_hold_readiness(p_t text,p_s text) returns jsonb language sql stable security definer set search_path='' as $f$
 select jsonb_build_object('ready',exists(select 1 from bl_agreement_private.final_submission_readiness where tenant=p_t and enabled) and p_t='tuibile' and p_s='SES_46f5567c897d42a181d6','tenant',p_t,'sessionId',p_s,'kind','coser')
$f$;
revoke all on function bl_agreement_private.guard_held_payment(),bl_agreement_private.guard_held_notice() from public,anon,authenticated,service_role;
revoke all on function public.bl_agreement_candidate_submission_hold_readiness(text,text) from public,anon,authenticated,service_role;
grant execute on function public.bl_agreement_candidate_submission_hold_readiness(text,text) to service_role;
-- Existing staff/member native roster authorization remains in its caller. New service-only read adds minimal state; no private proof or contact.
create function bl_agreement_private.project_coser_submission_rows(t text,s text,original jsonb,onsite boolean) returns jsonb language plpgsql stable security definer set search_path='' as $f$
declare rowv jsonb; gid uuid; p jsonb; output jsonb:='[]'; held_count integer:=0;
begin
 if t<>'tuibile' or s<>'SES_46f5567c897d42a181d6' or jsonb_typeof(original->'entries') is distinct from 'array' then return original;end if;
 for rowv in select value from jsonb_array_elements(original->'entries') loop
  select m.group_id into gid from bl_agreement_private.submission_group_members m where (m.tenant,m.session_id,m.registration_id)=(t,s,rowv->>'registrationId');
  if found then
    p:=bl_agreement_private.submission_group_projection(gid);
    if p->>'submissionState'<>'finalized' then held_count:=held_count+1;if onsite then continue;end if;end if;
    rowv:=rowv||(p-'ok'-'ownState'-'ownCompletionBasis');
  end if;
  output:=output||jsonb_build_array(rowv);
 end loop;
 return original||jsonb_build_object('entries',output,'heldRegistrationCount',held_count);
end $f$;
create function public.coser_native_staff_roster_held(p_t text,p_s text,p_onsite boolean) returns jsonb language sql stable security definer set search_path='' as $f$
 select bl_agreement_private.project_coser_submission_rows(p_t,p_s,public.coser_native_staff_roster(p_t,p_s,p_onsite),p_onsite)
$f$;
create function public.coser_native_read_mine_held(t text,s text,m text) returns jsonb language sql stable security definer set search_path='' as $f$
 select bl_agreement_private.project_coser_submission_rows(t,s,public.coser_native_read_mine(t,s,m),false)
$f$;
revoke all on function bl_agreement_private.project_coser_submission_rows(text,text,jsonb,boolean) from public,anon,authenticated,service_role;
revoke all on function public.coser_native_staff_roster_held(text,text,boolean),public.coser_native_read_mine_held(text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.coser_native_staff_roster_held(text,text,boolean),public.coser_native_read_mine_held(text,text,text) to service_role;
revoke all on function bl_agreement_private.assert_submission_hold_ready(text),bl_agreement_private.submission_group_projection(uuid,uuid),bl_agreement_private.maybe_finalize_submission(uuid),bl_agreement_private.open_coser_submission_hold(text,text,uuid,jsonb,jsonb),bl_agreement_private.assert_registration_released(text,text),bl_agreement_private.guard_held_registration(),bl_agreement_private.guard_held_coser_entry() from public,anon,authenticated,service_role;
revoke all on function public.bl_agreement_candidate_coser_native_dates_hold(text,text,text,uuid,text,jsonb,uuid,jsonb,jsonb,jsonb,jsonb),public.bl_agreement_candidate_submission_status(text,text,text,text,uuid),public.bl_agreement_candidate_finalize_submission(text,text,text,text,uuid,text),public.bl_agreement_candidate_verify_submission_paper(text,text,text,text,uuid,boolean,text,text) from public,anon,authenticated,service_role;
grant execute on function public.bl_agreement_candidate_coser_native_dates_hold(text,text,text,uuid,text,jsonb,uuid,jsonb,jsonb,jsonb,jsonb),public.bl_agreement_candidate_submission_status(text,text,text,text,uuid),public.bl_agreement_candidate_finalize_submission(text,text,text,text,uuid,text),public.bl_agreement_candidate_verify_submission_paper(text,text,text,text,uuid,boolean,text,text) to service_role;

-- exact isolated candidate native-final-submission-hold.sql git:46aa083bb1cf13ab07a60e4205892452a627d0f1
-- Isolated prospective ordinary/fresh-bundle extension. Depends on coser-final-submission-hold.sql.
-- Mixed prior-registration merges remain truthful legacy; never change a historical paid row in a held flow.
alter table bl_agreement_private.final_submission_readiness add column native_enabled boolean not null default false,add column bundle_enabled boolean not null default false;
alter table bl_agreement_private.submission_group_members add column desired_review_status text check(desired_review_status in ('待審核','已錄取')),add column deferred_notice boolean not null default false,add column deferred_approval_notice boolean not null default false;
create table bl_agreement_private.submission_final_notice_outbox(
 id uuid primary key default gen_random_uuid(),group_id uuid not null references bl_agreement_private.submission_groups(id),tenant text not null,session_id text not null,registration_id text not null,kind text not null check(kind in ('registration','fastpass-approval')),created_at timestamptz not null default clock_timestamp(),state text not null default 'pending' check(state in ('pending','leased','sent','dead','skipped')),lease_id uuid,lease_until timestamptz,attempts integer not null default 0 check(attempts between 0 and 8),next_at timestamptz not null default clock_timestamp(),finished_at timestamptz,envelope jsonb,check((state='leased')=(lease_id is not null and lease_until is not null)),check(state not in ('sent','dead','skipped') or (finished_at is not null and envelope is null)),unique(tenant,registration_id,kind),
 foreign key(group_id,session_id,registration_id) references bl_agreement_private.submission_group_members(group_id,session_id,registration_id)
);
alter table bl_agreement_private.submission_final_notice_outbox enable row level security;
revoke all on bl_agreement_private.submission_final_notice_outbox from public,anon,authenticated,service_role;
create or replace function bl_agreement_private.maybe_finalize_submission(gid uuid) returns void language plpgsql security definer set search_path='' as $f$
begin
 -- Caller holds group FOR UPDATE; transition one way. Guard reads committed pending conservatively.
 if exists(select 1 from bl_agreement_private.submission_group_scopes where group_id=gid)
 and not exists(select 1 from bl_agreement_private.submission_group_scopes x left join bl_agreement_private.signed_proofs q on q.scope_id=x.scope_id where x.group_id=gid and (x.confirmed_at is null or (q.scope_id is null and x.confirmation_source is distinct from 'organizer-physical-paper') or ((q.mode='paper' or x.confirmation_source='organizer-physical-paper') and x.paper_reviewed_at is null))) then
  update bl_agreement_private.submission_groups set finalized_at=coalesce(finalized_at,clock_timestamp()) where id=gid and finalized_at is null;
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
create function bl_agreement_private.assert_native_submission_hold_ready(t text,k text) returns void language plpgsql security definer set search_path='' as $f$
begin
 perform 1 from bl_agreement_private.final_submission_readiness r where r.tenant=t and ((k='ordinary' and r.native_enabled) or (k='bundle' and r.bundle_enabled)) for share;
 if not found then raise exception 'Native final submission hold not ready' using errcode='42501';end if;
end $f$;
create function public.bl_agreement_candidate_native_hold_readiness(p_t text,p_kind text) returns jsonb language sql stable security definer set search_path='' as $f$
 select jsonb_build_object('ready',exists(select 1 from bl_agreement_private.final_submission_readiness where tenant=p_t and ((p_kind='ordinary' and native_enabled) or (p_kind='bundle' and bundle_enabled))),'tenant',p_t,'kind',p_kind)
$f$;
create function bl_agreement_private.assert_finalize_group_ready(t text,gid uuid) returns void language plpgsql security definer set search_path='' as $f$
declare kind text;
begin
 select source_kind into kind from bl_agreement_private.submission_groups where id=gid and tenant=t;
 if not found then raise exception 'Held group unavailable' using errcode='42501';end if;
 if kind='coser' then perform bl_agreement_private.assert_submission_hold_ready(t);else perform bl_agreement_private.assert_native_submission_hold_ready(t,kind);end if;
end $f$;
revoke all on function bl_agreement_private.assert_finalize_group_ready(text,uuid) from public,anon,authenticated,service_role;
create or replace function public.bl_agreement_candidate_finalize_submission(t text,s text,r text,k text,a uuid,rev text) returns jsonb language plpgsql security definer set search_path='' as $f$
declare sc uuid;gid uuid;
begin
 select x.id,h.group_id into sc,gid from bl_agreement_private.signing_scopes x join bl_agreement_private.submission_group_scopes h on h.scope_id=x.id where (x.tenant,x.session_id,x.registration_id,x.role,x.signer_id)=(t,s,r,k,a) and x.enabled and x.document->>'revision'=rev;
 if not found then return jsonb_build_object('ok',false,'code','unavailable');end if;
 perform bl_agreement_private.assert_finalize_group_ready(t,gid);
 perform 1 from bl_agreement_private.submission_groups where id=gid for update;
 if not exists(select 1 from bl_agreement_private.signed_proofs q where q.scope_id=sc and q.mode in ('electronic','paper')) then return jsonb_build_object('ok',false,'code','signature-required');end if;
 update bl_agreement_private.submission_group_scopes set confirmed_at=coalesce(confirmed_at,clock_timestamp()),confirmation_source=coalesce(confirmation_source,'signer-final') where scope_id=sc;
 perform bl_agreement_private.maybe_finalize_submission(gid);
 return bl_agreement_private.submission_group_projection(gid,sc);
end $f$;
-- Worker must fresh-verify exact organizer owner/superadmin session scope before and after this private mutation.
-- Paper review records actual organizer verification, never creates an electronic or guardian signature.
create or replace function public.bl_agreement_candidate_verify_submission_paper(t text,s text,r text,k text,admin_actor uuid,paper_verified boolean,expected_revision text,expected_proof_state text) returns jsonb language plpgsql security definer set search_path='' as $f$
declare sc uuid;gid uuid;
begin
 if admin_actor is null or paper_verified is distinct from true or expected_proof_state not in ('paper','unsigned') or expected_revision is null then return jsonb_build_object('ok',false,'code','unavailable');end if;
 select x.id,h.group_id into sc,gid from bl_agreement_private.signing_scopes x join bl_agreement_private.submission_group_scopes h on h.scope_id=x.id where (x.tenant,x.session_id,x.registration_id,x.role)=(t,s,r,k) and x.enabled and x.document->>'revision'=expected_revision for update of x;
 if not found then return jsonb_build_object('ok',false,'code','unavailable');end if;
 perform bl_agreement_private.assert_finalize_group_ready(t,gid);
 perform 1 from bl_agreement_private.submission_groups where id=gid for update;
 if (case when exists(select 1 from bl_agreement_private.signed_proofs q where q.scope_id=sc and q.mode='paper') then 'paper' when exists(select 1 from bl_agreement_private.signed_proofs q where q.scope_id=sc and q.mode='electronic') then 'signed' else 'unsigned' end) is distinct from expected_proof_state then return jsonb_build_object('ok',false,'code','stale');end if;
 if exists(select 1 from bl_agreement_private.signed_proofs q where q.scope_id=sc and q.mode='electronic') then return jsonb_build_object('ok',false,'code','paper-proof-required');end if;
 if exists(select 1 from bl_agreement_private.signed_proofs q join bl_agreement_private.submission_group_scopes h on h.scope_id=q.scope_id where q.scope_id=sc and q.mode='paper' and h.confirmed_at is not null) then
  update bl_agreement_private.submission_group_scopes set paper_reviewed_at=coalesce(paper_reviewed_at,clock_timestamp()),paper_review_actor=coalesce(paper_review_actor,admin_actor) where scope_id=sc;
 elsif not exists(select 1 from bl_agreement_private.signed_proofs q where q.scope_id=sc) and exists(select 1 from bl_agreement_private.signing_scopes x where x.id=sc and bl_agreement_private.effective_paper_reason(x) in ('guardian','identity-unverified','shared-contact')) then
  -- Actual verified physical paper from paper-required person / guardian, never represented as an electronic proof.
  update bl_agreement_private.submission_group_scopes set confirmed_at=coalesce(confirmed_at,clock_timestamp()),confirmation_source=coalesce(confirmation_source,'organizer-physical-paper'),paper_reviewed_at=coalesce(paper_reviewed_at,clock_timestamp()),paper_review_actor=coalesce(paper_review_actor,admin_actor) where scope_id=sc;
 else return jsonb_build_object('ok',false,'code','paper-proof-required');end if;
 perform bl_agreement_private.maybe_finalize_submission(gid);
 return bl_agreement_private.submission_group_projection(gid,sc);
end $f$;
-- Only the exact trusted Worker-generated rows/plans reach this service-side helper.
create function bl_agreement_private.open_native_submission_hold(t text,k text,key text,rows jsonb,plans jsonb,notices jsonb) returns uuid language plpgsql security definer set search_path='' as $f$
declare gid uuid;j jsonb;d jsonb;rid text;sid text;desired text;scid uuid;n integer;
begin
 perform bl_agreement_private.assert_native_submission_hold_ready(t,k);
 if k not in ('ordinary','bundle') or key is null or length(key)>160 or jsonb_typeof(rows) is distinct from 'array' or jsonb_array_length(rows) not between 1 and 40 or jsonb_typeof(plans) is distinct from 'array' or jsonb_array_length(plans) not between 1 and 40 or jsonb_typeof(notices) is distinct from 'object' or (select count(*) from jsonb_object_keys(notices))<>jsonb_array_length(rows) then raise exception 'Invalid native held group' using errcode='23514';end if;
 if (k='ordinary' and jsonb_array_length(rows)<>1) or (select count(distinct x->>'id') from jsonb_array_elements(rows)x)<>jsonb_array_length(rows) or (select count(distinct x->>'id') from jsonb_array_elements(plans)x)<>jsonb_array_length(plans) then raise exception 'Native held group identity mismatch' using errcode='23514';end if;
 insert into bl_agreement_private.submission_groups(tenant,source_kind,source_key) values(t,k,key) returning id into gid;
 for j in select value from jsonb_array_elements(rows) loop
  rid:=j->>'id';sid:=j->>'session_id';desired:=j->>'review_status';d:=notices->rid;
  if desired not in ('待審核','已錄取') or desired is null or j->>'tenant_id' is distinct from t or jsonb_typeof(d->'approval') is distinct from 'boolean' or ((d->>'approval')::boolean and desired<>'已錄取') or not exists(select 1 from public.registrations z where (z.tenant_id,z.session_id,z.id)=(t,sid,rid) and z.review_status='待審核' and z.payment_status in ('未繳費','免費') and coalesce(z.paid_amount,0)=0 and z.coser_native_core_receipt_id is null and lower(btrim(z.email))=lower(btrim(j->>'email'))) then raise exception 'Held native registration not pristine' using errcode='23514';end if;
  insert into bl_agreement_private.submission_group_members(group_id,tenant,session_id,registration_id,desired_review_status,deferred_notice,deferred_approval_notice) values(gid,t,sid,rid,desired,true,(d->>'approval')::boolean);
  perform set_config('bl.final_submission_marker',gid::text||':open',true);
  update public.registrations set final_submission_pending=true where tenant_id=t and session_id=sid and id=rid and final_submission_pending is null;
  if not found then raise exception 'Native held marker mismatch' using errcode='23514';end if;
  perform set_config('bl.final_submission_marker','',true);
 end loop;
 for j in select value from jsonb_array_elements(plans) loop
  scid:=(j->>'id')::uuid;
  if not exists(select 1 from bl_agreement_private.signing_scopes x join bl_agreement_private.submission_group_members m on (m.tenant,m.session_id,m.registration_id)=(x.tenant,x.session_id,x.registration_id) where m.group_id=gid and x.id=scid and x.role='registrant' and x.enabled and x.document=j->'agreement' and x.signer_id=(j->>'signerId')::uuid) then raise exception 'Held native scope mismatch' using errcode='23514';end if;
  insert into bl_agreement_private.submission_group_scopes(group_id,scope_id) values(gid,scid);
 end loop;
 select count(*) into n from bl_agreement_private.signing_scopes x join bl_agreement_private.submission_group_members m on (m.tenant,m.session_id,m.registration_id)=(x.tenant,x.session_id,x.registration_id) where m.group_id=gid;
 if n<>jsonb_array_length(plans) then raise exception 'Native scope count mismatch' using errcode='23514';end if;
 return gid;
end $f$;
create function bl_agreement_private.normalize_held_native_row(j jsonb) returns jsonb language plpgsql immutable set search_path='' as $f$
begin
 if j->>'review_status' not in ('待審核','已錄取') or j->>'review_status' is null or j->>'payment_status' not in ('未繳費','免費') or j->>'payment_status' is null or coalesce((j->>'paid_amount')::numeric,0)<>0 then raise exception 'Original native held row invalid' using errcode='23514';end if;
 return j||jsonb_build_object('review_status','待審核');
end $f$;
create function public.bl_agreement_candidate_commit_market_hold(p_tenant_id text,p_entries jsonb,p_merges jsonb,p_group_id text,p_email text,p_signing_plans jsonb,p_hold_kind text,p_deferred_notices jsonb)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare saved jsonb;gid uuid;rows jsonb;normalized jsonb;
begin
 if p_signing_plans='[]'::jsonb or p_merges<>'[]'::jsonb then
  -- Legacy route only; explicit status prevents pretending held completion. Existing merges use original atomic behavior.
  saved:=public.bl_agreement_candidate_commit_market(p_tenant_id,p_entries,p_merges,p_group_id,p_email,p_signing_plans);
  return saved||jsonb_build_object('submissionState','legacy','state','legacy','agreementSigningPending',false,'agreementSigningComplete',false);
 end if;
 perform bl_agreement_private.assert_native_submission_hold_ready(p_tenant_id,p_hold_kind);
 if jsonb_typeof(p_entries) is distinct from 'array' or exists(select 1 from jsonb_array_elements(p_entries)x where x->'manual' is not null) then raise exception 'Held native manual operation excluded' using errcode='23514';end if;
 select jsonb_agg(x->'row' order by ord),jsonb_agg(x||jsonb_build_object('row',bl_agreement_private.normalize_held_native_row(x->'row')) order by ord) into rows,normalized from jsonb_array_elements(p_entries) with ordinality as e(x,ord);
 saved:=public.bl_agreement_candidate_commit_market(p_tenant_id,normalized,p_merges,p_group_id,p_email,p_signing_plans);
 if saved->>'ok' is distinct from 'true' then return saved;end if;
 if saved->>'replayed'='true' then
  select id into gid from bl_agreement_private.submission_groups where (tenant,source_kind,source_key)=(p_tenant_id,p_hold_kind,p_group_id);
  if not found then return saved||jsonb_build_object('submissionState','legacy','state','legacy','agreementSigningPending',false,'agreementSigningComplete',false);end if;
 else gid:=bl_agreement_private.open_native_submission_hold(p_tenant_id,p_hold_kind,p_group_id,rows,p_signing_plans,p_deferred_notices);end if;
 return saved||bl_agreement_private.submission_group_projection(gid);
end $f$;
-- Guard invoice/items mutations after the initial quote reservation. Actual provider operations require Worker preguard too.
create function bl_agreement_private.guard_held_finance_detail() returns trigger language plpgsql security definer set search_path='' as $f$
begin
 if tg_op<>'INSERT' then perform bl_agreement_private.assert_registration_released(old.tenant_id,old.registration_id);end if;
 if tg_op<>'DELETE' then perform bl_agreement_private.assert_registration_released(new.tenant_id,new.registration_id);end if;
 if tg_op='DELETE' then return old;else return new;end if;
end $f$;
create trigger bl_guard_held_registration_item before insert or update or delete on public.registration_items for each row execute function bl_agreement_private.guard_held_finance_detail();
create trigger bl_guard_held_invoice before insert or update or delete on public.invoices for each row execute function bl_agreement_private.guard_held_finance_detail();
-- Retry window bounded below existing provider's 24-hour idempotency horizon. Stored retry payload is encrypted only.
create function public.bl_agreement_candidate_final_notice_lease(p_t text,p_lease uuid) returns jsonb language plpgsql security definer set search_path='' as $f$
declare o bl_agreement_private.submission_final_notice_outbox%rowtype;now_at timestamptz:=clock_timestamp();
begin
 if p_t<>'tuibile' or p_lease is null then return null;end if;
 perform 1 from bl_agreement_private.final_submission_readiness where tenant=p_t for share;
 if not found then return null;end if;
 update bl_agreement_private.submission_final_notice_outbox set state='dead',lease_id=null,lease_until=null,finished_at=now_at,envelope=null where tenant=p_t and state in ('pending','leased') and (created_at<=now_at-interval '20 hours' or attempts>=8) and (lease_until is null or lease_until<=now_at);
 select n.* into o from bl_agreement_private.submission_final_notice_outbox n join bl_agreement_private.submission_groups g on g.id=n.group_id join public.registrations r on (r.tenant_id,r.session_id,r.id)=(n.tenant,n.session_id,n.registration_id)
 where n.tenant=p_t and g.finalized_at is not null and r.final_submission_pending=false and n.attempts<8 and n.created_at>now_at-interval '20 hours'
 and ((n.state='pending' and n.next_at<=now_at) or (n.state='leased' and n.lease_until<=now_at)) order by n.next_at,n.id for update of n skip locked limit 1;
 if not found then return null;end if;
 update bl_agreement_private.submission_final_notice_outbox set state='leased',lease_id=p_lease,lease_until=now_at+interval '120 seconds',attempts=attempts+1 where id=o.id;
 return jsonb_build_object('id',o.id,'groupId',o.group_id,'tenant',o.tenant,'sessionId',o.session_id,'registrationId',o.registration_id,'kind',o.kind,'leaseId',p_lease,'createdAt',o.created_at,'envelope',o.envelope);
end $f$;
create function public.bl_agreement_candidate_final_notice_bind(p_t text,p_id uuid,p_lease uuid,p_envelope jsonb) returns boolean language plpgsql security definer set search_path='' as $f$
declare o bl_agreement_private.submission_final_notice_outbox%rowtype;
begin
 if p_t<>'tuibile' or jsonb_typeof(p_envelope) is distinct from 'object' or not (p_envelope?'keyId' and p_envelope?'iv' and p_envelope?'cipher') or (select count(*) from jsonb_object_keys(p_envelope))<>3 or coalesce(p_envelope->>'keyId','') !~ '^[A-Za-z0-9_-]{8,80}$' or coalesce(p_envelope->>'iv','') !~ '^[a-f0-9]{24}$' or coalesce(length(p_envelope->>'cipher'),0) not between 1 and 350000 or (p_envelope->>'cipher') !~ '^[A-Za-z0-9+/]+={0,2}$' then return false;end if;
 select * into o from bl_agreement_private.submission_final_notice_outbox where (tenant,id,lease_id)=(p_t,p_id,p_lease) and state='leased' and lease_until>clock_timestamp() for update;
 if not found then return false;end if;
 if o.envelope is not null then return o.envelope=p_envelope;end if;
 update bl_agreement_private.submission_final_notice_outbox set envelope=p_envelope where id=o.id;
 return true;
end $f$;
-- Recheck the exact finalized registration and current recipient immediately before the provider.
-- Creation may be disabled while already-finalized durable notices are retried.
create function public.bl_agreement_candidate_final_notice_authorize(p_t text,p_id uuid,p_lease uuid,p_expected_email text) returns text language plpgsql security definer set search_path='' as $f$
declare o bl_agreement_private.submission_final_notice_outbox%rowtype;r public.registrations%rowtype;
begin
 if p_t<>'tuibile' or p_expected_email is null then return 'retry';end if;
 select * into o from bl_agreement_private.submission_final_notice_outbox where (tenant,id,lease_id)=(p_t,p_id,p_lease) and state='leased' and lease_until>clock_timestamp() for share;
 if not found or o.envelope is null then return 'retry';end if;
 perform 1 from bl_agreement_private.submission_groups g where g.id=o.group_id and g.tenant=p_t and g.finalized_at is not null;
 if not found then return 'retry';end if;
 select * into r from public.registrations where (tenant_id,session_id,id)=(o.tenant,o.session_id,o.registration_id);
 if not found or r.final_submission_pending is distinct from false then return 'retry';end if;
 if lower(btrim(coalesce(r.email,'')))<>lower(btrim(p_expected_email)) or coalesce(r.review_status,'') in ('已取消','不錄取','未錄取') or coalesce(r.transfer_status,'') in ('已退費','已退款','refunded') or (o.kind='fastpass-approval' and r.review_status is distinct from '已錄取') then return 'skip';end if;
 return 'send';
end $f$;
revoke all on function public.bl_agreement_candidate_final_notice_authorize(text,uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.bl_agreement_candidate_final_notice_authorize(text,uuid,uuid,text) to service_role;
create function public.bl_agreement_candidate_final_notice_finish(p_t text,p_id uuid,p_lease uuid,p_outcome text) returns boolean language plpgsql security definer set search_path='' as $f$
declare o bl_agreement_private.submission_final_notice_outbox%rowtype;outcome text:=p_outcome;
begin
 if p_t<>'tuibile' or p_outcome not in ('sent','retry','dead','skipped') then return false;end if;
 select * into o from bl_agreement_private.submission_final_notice_outbox where (tenant,id,lease_id)=(p_t,p_id,p_lease) and state='leased' for update;
 if not found then return false;end if;
 if outcome='sent' and o.envelope is null then return false;end if;
 if outcome='retry' and (o.attempts>=8 or o.created_at<=clock_timestamp()-interval '20 hours') then outcome:='dead';end if;
 update bl_agreement_private.submission_final_notice_outbox set state=case when outcome='retry' then 'pending' else outcome end,lease_id=null,lease_until=null,next_at=case when outcome='retry' then clock_timestamp()+interval '1 minute' else next_at end,finished_at=case when outcome='retry' then null else clock_timestamp() end,envelope=case when outcome='retry' then envelope else null end where id=o.id;
 return true;
end $f$;
revoke all on function public.bl_agreement_candidate_final_notice_lease(text,uuid),public.bl_agreement_candidate_final_notice_bind(text,uuid,uuid,jsonb),public.bl_agreement_candidate_final_notice_finish(text,uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.bl_agreement_candidate_final_notice_lease(text,uuid),public.bl_agreement_candidate_final_notice_bind(text,uuid,uuid,jsonb),public.bl_agreement_candidate_final_notice_finish(text,uuid,uuid,text) to service_role;
revoke all on function bl_agreement_private.assert_native_submission_hold_ready(text,text),bl_agreement_private.open_native_submission_hold(text,text,text,jsonb,jsonb,jsonb),bl_agreement_private.normalize_held_native_row(jsonb),bl_agreement_private.guard_held_finance_detail() from public,anon,authenticated,service_role;
revoke all on function public.bl_agreement_candidate_native_hold_readiness(text,text),public.bl_agreement_candidate_commit_market_hold(text,jsonb,jsonb,text,text,jsonb,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.bl_agreement_candidate_native_hold_readiness(text,text),public.bl_agreement_candidate_commit_market_hold(text,jsonb,jsonb,text,text,jsonb,text,jsonb) to service_role;

-- exact isolated candidate mixed-bundle-deferred.sql git:b5c4333ed68d60dae0a00e051c81a665c2e5509b
-- Prospective mixed bundle previous-registration merge. Apply AFTER native-final-submission-hold.sql;
-- disabled readiness is unchanged. Existing historical rows remain untouched until exact final confirmation.
create table bl_agreement_private.deferred_bundle_merges(
 group_id uuid primary key references bl_agreement_private.submission_groups(id),
 request_digest text not null check(request_digest~'^[a-f0-9]{64}$'),
 proposals jsonb not null check(jsonb_typeof(proposals)='array' and jsonb_array_length(proposals) between 1 and 40),
 created_at timestamptz not null default clock_timestamp(),applied_at timestamptz
);
alter table bl_agreement_private.deferred_bundle_merges enable row level security;
revoke all on bl_agreement_private.deferred_bundle_merges from public,anon,authenticated,service_role;
create function bl_agreement_private.deferred_bundle_digest(v jsonb) returns text language sql immutable strict set search_path='' as $f$
 select encode(pg_catalog.sha256(convert_to(v::text,'UTF8')),'hex')
$f$;
-- Match existing native session -> member -> registration lock order.
create function bl_agreement_private.lock_deferred_bundle_inputs(t text,e text,entries jsonb,merges jsonb) returns void language plpgsql security definer set search_path='' as $f$
begin
 if t<>'tuibile' or nullif(btrim(e),'') is null or jsonb_typeof(entries) is distinct from 'array' or jsonb_typeof(merges) is distinct from 'array' or jsonb_array_length(merges) not between 1 and 40 then raise exception 'Invalid mixed held bundle inputs' using errcode='23514';end if;
 perform 1 from public.sessions s where s.tenant_id=t and s.id in (
  select x->'row'->>'session_id' from jsonb_array_elements(entries)x union select x->>'_sessionId' from jsonb_array_elements(merges)x) order by s.id for update;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(t||':'||lower(btrim(e)),0));
 perform 1 from public.registrations r where r.tenant_id=t and r.id in (select x->>'id' from jsonb_array_elements(merges)x) order by r.id for update;
end $f$;
-- Only one-way fingerprints of the old record and monetary ledger are persisted, not its contact profile.
create function bl_agreement_private.deferred_bundle_record_digest(t text,r text) returns text language plpgsql security definer set search_path='' as $f$
declare z public.registrations%rowtype;v jsonb;
begin
 select * into z from public.registrations where tenant_id=t and id=r for update;
 if not found then return null;end if;
 perform 1 from public.registration_items x where (x.tenant_id,x.registration_id)=(t,r) order by x.id for share;
 perform 1 from public.invoices x where (x.tenant_id,x.registration_id)=(t,r) order by x.id for share;
 perform 1 from public.payments x where x.tenant_id=t and (x.registration_id=r or x.reg_id=r) order by x.id for share;
 select jsonb_build_object('registration',to_jsonb(z),'items',coalesce((select jsonb_agg(to_jsonb(x) order by x.id) from public.registration_items x where (x.tenant_id,x.registration_id)=(t,r)),'[]'::jsonb),
 'invoices',coalesce((select jsonb_agg(to_jsonb(x) order by x.id) from public.invoices x where (x.tenant_id,x.registration_id)=(t,r)),'[]'::jsonb),
 'payments',coalesce((select jsonb_agg(to_jsonb(x) order by x.id) from public.payments x where x.tenant_id=t and (x.registration_id=r or x.reg_id=r)),'[]'::jsonb)) into v;
 return bl_agreement_private.deferred_bundle_digest(v);
end $f$;
create function bl_agreement_private.prepare_deferred_bundle_merge(t text,e text,source_key text,entries jsonb,merges jsonb) returns jsonb language plpgsql security definer set search_path='' as $f$
declare j jsonb;old_r public.registrations%rowtype;plans jsonb:='[]';a numeric;n numeric;
begin
 if jsonb_array_length(entries) not between 1 and 40 or (select count(distinct x->>'id') from jsonb_array_elements(merges)x)<>jsonb_array_length(merges) then raise exception 'Invalid mixed held bundle identities' using errcode='23514';end if;
 for j in select value from jsonb_array_elements(merges) order by value->>'id' loop
  select * into old_r from public.registrations where tenant_id=t and id=j->>'id' for update;
  a:=(j->>'amount')::numeric;n:=(j->>'total_amount')::numeric;
  if not found or old_r.session_id is distinct from j->>'_sessionId' or lower(btrim(old_r.email)) is distinct from lower(btrim(e)) or coalesce(old_r.bundle_group_id,'')<>'' or old_r.final_submission_pending is true or old_r.coser_native_core_receipt_id is not null
   or coalesce(old_r.review_status,'') in ('已取消','不錄取','未錄取') or coalesce(old_r.transfer_status,'') in ('已退費','已退款','refunded')
   or j->>'bundle_group_id' is distinct from source_key or nullif(btrim(j->>'bundle_id'),'') is null or j->>'payment_status' is null or a is null or n is null or a<0 or n<0 or a::text in ('NaN','Infinity','-Infinity') or n::text in ('NaN','Infinity','-Infinity')
   or jsonb_typeof(j->'_expected') is distinct from 'object' or (select count(*) from jsonb_object_keys(j->'_expected'))=0
   or to_jsonb(jsonb_populate_record(old_r,j->'_expected')) is distinct from to_jsonb(old_r)
   or exists(select 1 from jsonb_array_elements(entries)x where x->'row'->>'id'=old_r.id or x->'row'->>'session_id'=old_r.session_id)
   then raise exception '原報名已更新，請重新整理後再申請套組' using errcode='55000';end if;
  plans:=plans||jsonb_build_array(jsonb_build_object('id',old_r.id,'_sessionId',old_r.session_id,'bundle_id',j->>'bundle_id','bundle_group_id',source_key,'amount',a,'total_amount',n,'payment_status',j->>'payment_status','digest',bl_agreement_private.deferred_bundle_record_digest(t,old_r.id)));
 end loop;
 return plans;
end $f$;
create function bl_agreement_private.commit_deferred_bundle_merge(gid uuid) returns void language plpgsql security definer set search_path='' as $f$
declare d bl_agreement_private.deferred_bundle_merges%rowtype;g bl_agreement_private.submission_groups%rowtype;email_value text;j jsonb;new_merges jsonb:='[]';old_r public.registrations%rowtype;saved jsonb;
begin
 select * into d from bl_agreement_private.deferred_bundle_merges where group_id=gid for update;
 if not found or d.applied_at is not null then return;end if;
 select * into g from bl_agreement_private.submission_groups where id=gid;
 if not found or g.source_kind<>'bundle' or g.finalized_at is not null then raise exception 'Invalid deferred merge group' using errcode='23514';end if;
 select min(lower(btrim(z.email))) into email_value from public.registrations z join bl_agreement_private.submission_group_members m on (z.tenant_id,z.session_id,z.id)=(m.tenant,m.session_id,m.registration_id) where m.group_id=gid and m.tenant=g.tenant and z.final_submission_pending=true
 having count(*)>0 and count(distinct lower(btrim(z.email)))=1;
 if nullif(email_value,'') is null then raise exception 'Held group owner unavailable' using errcode='23514';end if;
 perform bl_agreement_private.lock_deferred_bundle_inputs(g.tenant,email_value,'[]'::jsonb,d.proposals);
 for j in select value from jsonb_array_elements(d.proposals) order by value->>'id' loop
  select * into old_r from public.registrations where tenant_id=g.tenant and id=j->>'id' for update;
  if not found or old_r.session_id is distinct from j->>'_sessionId' or lower(btrim(old_r.email)) is distinct from email_value or old_r.final_submission_pending is true or bl_agreement_private.deferred_bundle_record_digest(g.tenant,old_r.id) is distinct from j->>'digest'
   then raise exception '原報名或付款資料已更新，請聯絡主辦重新確認套組；新報名仍待完成。' using errcode='55000';end if;
  new_merges:=new_merges||jsonb_build_array((j-'digest')||jsonb_build_object('_expected',to_jsonb(old_r)));
 end loop;
 saved:=public.commit_market_registration(g.tenant,'[]'::jsonb,new_merges,g.source_key,email_value);
 if saved->>'ok' is distinct from 'true' or saved->>'replayed' is distinct from 'false' then raise exception '原報名或付款資料已更新，請聯絡主辦重新確認套組；新報名仍待完成。' using errcode='55000';end if;
 update bl_agreement_private.deferred_bundle_merges set applied_at=clock_timestamp() where group_id=gid and applied_at is null;
 if not found then raise exception 'Deferred merge completion mismatch' using errcode='23514';end if;
end $f$;
revoke all on function bl_agreement_private.deferred_bundle_digest(jsonb),bl_agreement_private.lock_deferred_bundle_inputs(text,text,jsonb,jsonb),bl_agreement_private.deferred_bundle_record_digest(text,text),bl_agreement_private.prepare_deferred_bundle_merge(text,text,text,jsonb,jsonb),bl_agreement_private.commit_deferred_bundle_merge(uuid) from public,anon,authenticated,service_role;
create or replace function bl_agreement_private.maybe_finalize_submission(gid uuid) returns void language plpgsql security definer set search_path='' as $f$
begin
 -- Caller holds group FOR UPDATE; transition one way. Guard reads committed pending conservatively.
 if exists(select 1 from bl_agreement_private.submission_group_scopes where group_id=gid)
 and not exists(select 1 from bl_agreement_private.submission_group_scopes x left join bl_agreement_private.signed_proofs q on q.scope_id=x.scope_id where x.group_id=gid and (x.confirmed_at is null or (q.scope_id is null and x.confirmation_source is distinct from 'organizer-physical-paper') or ((q.mode='paper' or x.confirmation_source='organizer-physical-paper') and x.paper_reviewed_at is null))) then
  perform bl_agreement_private.commit_deferred_bundle_merge(gid);
  update bl_agreement_private.submission_groups set finalized_at=coalesce(finalized_at,clock_timestamp()) where id=gid and finalized_at is null;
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
create or replace function public.bl_agreement_candidate_commit_market_hold(p_tenant_id text,p_entries jsonb,p_merges jsonb,p_group_id text,p_email text,p_signing_plans jsonb,p_hold_kind text,p_deferred_notices jsonb)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare saved jsonb;gid uuid;rows jsonb;normalized jsonb;merge_plan jsonb;merge_digest text;prior_digest text;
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
 saved:=public.bl_agreement_candidate_commit_market(p_tenant_id,normalized,'[]'::jsonb,p_group_id,p_email,p_signing_plans);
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
-- Guard invoice/items mutations after the initial quote reservation. Actual provider operations require Worker preguard too.

-- exact isolated candidate mixed-conflict-projection.sql git:b0d5f7a1f0bb0f77dd9308c42caff47d45b805cb
-- Exact narrow response for deferred mixed bundle quote drift; all other errors propagate.
create or replace function public.bl_agreement_candidate_finalize_submission(t text,s text,r text,k text,a uuid,rev text) returns jsonb language plpgsql security definer set search_path='' as $f$
declare sc uuid;gid uuid;
begin
 select x.id,h.group_id into sc,gid from bl_agreement_private.signing_scopes x join bl_agreement_private.submission_group_scopes h on h.scope_id=x.id where (x.tenant,x.session_id,x.registration_id,x.role,x.signer_id)=(t,s,r,k,a) and x.enabled and x.document->>'revision'=rev;
 if not found then return jsonb_build_object('ok',false,'code','unavailable');end if;
 perform bl_agreement_private.assert_finalize_group_ready(t,gid);
 perform 1 from bl_agreement_private.submission_groups where id=gid for update;
 if not exists(select 1 from bl_agreement_private.signed_proofs q where q.scope_id=sc and q.mode in ('electronic','paper')) then return jsonb_build_object('ok',false,'code','signature-required');end if;
 update bl_agreement_private.submission_group_scopes set confirmed_at=coalesce(confirmed_at,clock_timestamp()),confirmation_source=coalesce(confirmation_source,'signer-final') where scope_id=sc;
 perform bl_agreement_private.maybe_finalize_submission(gid);
 return bl_agreement_private.submission_group_projection(gid,sc);
exception when sqlstate '55000' then
 if SQLERRM='原報名或付款資料已更新，請聯絡主辦重新確認套組；新報名仍待完成。' then return jsonb_build_object('ok',false,'code','mixed-bundle-conflict');end if;
 raise;
end $f$;
-- Worker must fresh-verify exact organizer owner/superadmin session scope before and after this private mutation.
-- Paper review records actual organizer verification, never creates an electronic or guardian signature.
create or replace function public.bl_agreement_candidate_verify_submission_paper(t text,s text,r text,k text,admin_actor uuid,paper_verified boolean,expected_revision text,expected_proof_state text) returns jsonb language plpgsql security definer set search_path='' as $f$
declare sc uuid;gid uuid;
begin
 if admin_actor is null or paper_verified is distinct from true or expected_proof_state not in ('paper','unsigned') or expected_revision is null then return jsonb_build_object('ok',false,'code','unavailable');end if;
 select x.id,h.group_id into sc,gid from bl_agreement_private.signing_scopes x join bl_agreement_private.submission_group_scopes h on h.scope_id=x.id where (x.tenant,x.session_id,x.registration_id,x.role)=(t,s,r,k) and x.enabled and x.document->>'revision'=expected_revision for update of x;
 if not found then return jsonb_build_object('ok',false,'code','unavailable');end if;
 perform bl_agreement_private.assert_finalize_group_ready(t,gid);
 perform 1 from bl_agreement_private.submission_groups where id=gid for update;
 if (case when exists(select 1 from bl_agreement_private.signed_proofs q where q.scope_id=sc and q.mode='paper') then 'paper' when exists(select 1 from bl_agreement_private.signed_proofs q where q.scope_id=sc and q.mode='electronic') then 'signed' else 'unsigned' end) is distinct from expected_proof_state then return jsonb_build_object('ok',false,'code','stale');end if;
 if exists(select 1 from bl_agreement_private.signed_proofs q where q.scope_id=sc and q.mode='electronic') then return jsonb_build_object('ok',false,'code','paper-proof-required');end if;
 if exists(select 1 from bl_agreement_private.signed_proofs q join bl_agreement_private.submission_group_scopes h on h.scope_id=q.scope_id where q.scope_id=sc and q.mode='paper' and h.confirmed_at is not null) then
  update bl_agreement_private.submission_group_scopes set paper_reviewed_at=coalesce(paper_reviewed_at,clock_timestamp()),paper_review_actor=coalesce(paper_review_actor,admin_actor) where scope_id=sc;
 elsif not exists(select 1 from bl_agreement_private.signed_proofs q where q.scope_id=sc) and exists(select 1 from bl_agreement_private.signing_scopes x where x.id=sc and bl_agreement_private.effective_paper_reason(x) in ('guardian','identity-unverified','shared-contact')) then
  -- Actual verified physical paper from paper-required person / guardian, never represented as an electronic proof.
  update bl_agreement_private.submission_group_scopes set confirmed_at=coalesce(confirmed_at,clock_timestamp()),confirmation_source=coalesce(confirmation_source,'organizer-physical-paper'),paper_reviewed_at=coalesce(paper_reviewed_at,clock_timestamp()),paper_review_actor=coalesce(paper_review_actor,admin_actor) where scope_id=sc;
 else return jsonb_build_object('ok',false,'code','paper-proof-required');end if;
 perform bl_agreement_private.maybe_finalize_submission(gid);
 return bl_agreement_private.submission_group_projection(gid,sc);
exception when sqlstate '55000' then
 if SQLERRM='原報名或付款資料已更新，請聯絡主辦重新確認套組；新報名仍待完成。' then return jsonb_build_object('ok',false,'code','mixed-bundle-conflict');end if;
 raise;
end $f$;

-- exact isolated candidate duo-rule-history.sql git:2fd49bf3f83b18135dd577aabc8067d728ef9488
-- Inactive schema-only addition. No contract or registration changes.
CREATE TABLE bl_agreement_private.coser_rule_revision_history(
 tenant text NOT NULL CHECK(tenant='tuibile'),
 session_id text NOT NULL CHECK(session_id='SES_46f5567c897d42a181d6'),
 kind text NOT NULL CHECK(kind IN ('solo','duo','talent','debut','photographer')),
 rule_version text NOT NULL,
 rule_text text NOT NULL CHECK(length(rule_text)>0),
 rule_sha256 text NOT NULL CHECK(rule_sha256 ~ '^[a-f0-9]{64}$'),
 contract_version text NOT NULL,
 contract_sha256 text NOT NULL CHECK(contract_sha256 ~ '^[a-f0-9]{64}$'),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant,session_id,kind,rule_version)
);
ALTER TABLE bl_agreement_private.coser_rule_revision_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON bl_agreement_private.coser_rule_revision_history FROM public,anon,authenticated,service_role;
CREATE FUNCTION bl_agreement_private.immutable_coser_rule_history() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
BEGIN RAISE EXCEPTION 'Published Coser rule revisions are immutable' USING errcode='55000';END $f$;
REVOKE ALL ON FUNCTION bl_agreement_private.immutable_coser_rule_history() FROM public,anon,authenticated,service_role;
CREATE TRIGGER immutable_coser_rule_history BEFORE UPDATE OR DELETE ON bl_agreement_private.coser_rule_revision_history FOR EACH ROW EXECUTE FUNCTION bl_agreement_private.immutable_coser_rule_history();

-- exact isolated candidate rep-stage-and-marker.sql git:60ca1f1f68612235f09192b2ef0d0e2256b0f1ee
-- Isolated prospective duo representative v3. Apply after hold+mixed+rule history schemas; defaults OFF.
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

-- exact isolated candidate rep-receipt.sql git:de3b332636a099f1ba9f090aa05a9e2df3d81116
-- Isolated representative v3 canonical receipt. No legacy backfill, partner signatures, invite or payment changes.
-- Requires private-proof.sql + invite/app adapter migrations; apply only in synthetic fixture.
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

-- exact isolated candidate rep-roster-and-arrival.sql git:43728485492c1a0e923c77603484bcbe554984d6
-- Read projections and actual guardian-paper safety at dated arrival, only for new representative records.
create function bl_agreement_private.project_duo_rep_rows(t text,s text,original jsonb,p_array text) returns jsonb language plpgsql stable security definer set search_path='' as $f$
declare x jsonb;d bl_agreement_private.duo_representative_receipt%rowtype;out_rows jsonb:='[]'::jsonb;marker jsonb;guardian_verified boolean;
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
  out_rows:=out_rows||jsonb_build_array(x);
 end loop;
 return original||jsonb_build_object(p_array,out_rows);
end $f$;
alter table public.coser_native_dated_arrivals add column guardian_paper_verified boolean;
create function public.coser_native_staff_roster_rep(p_t text,p_s text,p_onsite boolean) returns jsonb language sql stable security definer set search_path='' as $f$
 select bl_agreement_private.project_duo_rep_rows(p_t,p_s,public.coser_native_staff_roster_held(p_t,p_s,p_onsite),'entries')
$f$;
create function public.coser_native_read_mine_rep(t text,s text,m text) returns jsonb language sql stable security definer set search_path='' as $f$
 select bl_agreement_private.project_duo_rep_rows(t,s,public.coser_native_read_mine_held(t,s,m),'entries')
$f$;
create function public.coser_native_date_roster_rep(p_t text,p_s text,p_date text) returns jsonb language sql stable security definer set search_path='' as $f$
 select bl_agreement_private.project_duo_rep_rows(p_t,p_s,public.coser_native_date_roster(p_t,p_s,p_date),'rows')
$f$;
create function bl_agreement_private.guard_rep_guardian_arrival() returns trigger language plpgsql security definer set search_path='' as $f$
declare d bl_agreement_private.duo_representative_receipt%rowtype;required boolean;provided boolean;
begin
 select * into d from bl_agreement_private.duo_representative_receipt x where (x.tenant,x.session_id,x.registration_id)=(new.tenant_id,new.session_id,new.registration_id);
 if not found then
  if new.guardian_paper_verified is not null then raise exception 'Guardian verification only for representative-v3 records' using errcode='23514';end if;
  return new;
 end if;
 required:=(d.declaration->'guardianRoles') ? new.person_role;
 provided:=current_setting('bl.duo_rep_guardian',true) is not distinct from jsonb_build_array(new.tenant_id,new.session_id,new.registration_id,new.activity_date,new.person_role,new.actor_id)::text;
 if new.checked_in_at is not null and required and not provided then raise exception 'Actual guardian-paper verification required' using errcode='42501';end if;
 new.guardian_paper_verified:=case when new.checked_in_at is not null and required then true else null end;
 return new;
end $f$;
create trigger guard_rep_guardian_arrival before insert or update on public.coser_native_dated_arrivals for each row execute function bl_agreement_private.guard_rep_guardian_arrival();
create function public.coser_native_mark_arrival_rep(p_t text,p_s text,p_reg text,p_role text,p_date text,p_checked boolean,p_expected uuid,p_actor text,p_identity boolean,p_onsite_signature boolean,p_guardian_verified boolean)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare d bl_agreement_private.duo_representative_receipt%rowtype;required boolean;result jsonb;
begin
 select * into d from bl_agreement_private.duo_representative_receipt x where (x.tenant,x.session_id,x.registration_id)=(p_t,p_s,p_reg);
 required:=found and (d.declaration->'guardianRoles') ? p_role;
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
revoke all on function bl_agreement_private.project_duo_rep_rows(text,text,jsonb,text),bl_agreement_private.guard_rep_guardian_arrival() from public,anon,authenticated,service_role;
revoke all on function public.coser_native_staff_roster_rep(text,text,boolean),public.coser_native_read_mine_rep(text,text,text),public.coser_native_date_roster_rep(text,text,text),public.coser_native_mark_arrival_rep(text,text,text,text,text,boolean,uuid,text,boolean,boolean,boolean) from public,anon,authenticated,service_role;
grant execute on function public.coser_native_staff_roster_rep(text,text,boolean),public.coser_native_read_mine_rep(text,text,text),public.coser_native_date_roster_rep(text,text,text),public.coser_native_mark_arrival_rep(text,text,text,text,text,boolean,uuid,text,boolean,boolean,boolean) to service_role;

-- exact isolated candidate hold-admission.sql git:c8f868a8651452bf42fac88772ffb650904eb97e
-- Prospective database admission guard: failed/old Worker cannot insert new contract-required records outside atomic hold.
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

-- exact isolated candidate pending-cancel.sql git:2451c030a21ad00bf7da01666fdb365feb52e4c4
-- Isolated prospective held-group cancellation only. Requires exact hold/mixed/native Coser candidates first.
-- No historical row changes, no deletions, no auto cancellation, no provider sends. Feature disabled by default.
ALTER TABLE bl_agreement_private.final_submission_readiness ADD COLUMN cancel_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE bl_agreement_private.submission_groups ADD COLUMN cancelled_at timestamptz,ADD COLUMN cancelled_by uuid,
 ADD CONSTRAINT submission_cancelled_exclusive CHECK((cancelled_at IS NULL)=(cancelled_by IS NULL) AND (cancelled_at IS NULL OR finalized_at IS NULL));

-- Explicit terminal state; preserve original proof/confirmation counters, never present cancellation as signed.
CREATE OR REPLACE FUNCTION bl_agreement_private.submission_group_projection(gid uuid,own_scope uuid default null) returns jsonb language plpgsql stable security definer set search_path='' as $f$
declare g bl_agreement_private.submission_groups%rowtype;n integer;c integer;p integer;own_state text;own_basis text;st text;
begin
 select * into g from bl_agreement_private.submission_groups where id=gid;
 if not found then return null;end if;
 select count(*)::int,count(*) filter(where x.confirmed_at is not null)::int,count(*) filter(where x.confirmed_at is not null and q.mode='paper' and x.paper_reviewed_at is null)::int into n,c,p
 from bl_agreement_private.submission_group_scopes x left join bl_agreement_private.signed_proofs q on q.scope_id=x.scope_id where x.group_id=gid;
 if n<1 then raise exception 'Incomplete submission scope group' using errcode='23514';end if;
 if own_scope is not null then
  select case when x.confirmed_at is not null then 'confirmed' when q.scope_id is not null then 'ready-to-finalize' else 'unsigned' end,x.confirmation_source into own_state,own_basis
  from bl_agreement_private.submission_group_scopes x left join bl_agreement_private.signed_proofs q on q.scope_id=x.scope_id where x.group_id=gid and x.scope_id=own_scope;
  if not found then return null;end if;
 end if;
 st:=case when g.cancelled_at is not null then 'cancelled' when g.finalized_at is not null then 'finalized' when c<n then 'awaiting-signatures' else 'awaiting-paper-review' end;
 return jsonb_build_object('ok',true,'submissionGroupId',gid,'submissionKind',g.source_kind,'submissionState',st,'state',st,'agreementSigningPending',st NOT IN ('finalized','cancelled'),'agreementSigningComplete',st='finalized','ownState',own_state,'ownCompletionBasis',own_basis,'requiredCount',n,'confirmedCount',c,'remainingCount',n-c,'paperPendingCount',p);
end $f$;
CREATE OR REPLACE FUNCTION public.bl_agreement_candidate_submission_mine_status(t text,s text,a uuid) returns jsonb language sql stable security definer set search_path='' as $f$
 select coalesce(jsonb_agg(bl_agreement_private.submission_group_projection(h.group_id,x.id)||jsonb_build_object('registrationId',x.registration_id,'role',x.role,'sessionId',x.session_id) order by x.registration_id,x.role),'[]'::jsonb)
 from bl_agreement_private.signing_scopes x join bl_agreement_private.submission_group_scopes h on h.scope_id=x.id join bl_agreement_private.submission_groups g on g.id=h.group_id where (x.tenant,x.session_id,x.signer_id)=(t,s,a) and (x.enabled or g.cancelled_at is not null)
$f$;
-- Never permit a stale concurrent confirmation or any reactivation of the cancelled scopes.
CREATE FUNCTION bl_agreement_private.guard_cancelled_scope_confirmation() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
BEGIN
 IF EXISTS(SELECT 1 FROM bl_agreement_private.submission_groups g WHERE g.id=OLD.group_id AND g.cancelled_at IS NOT NULL)
 AND NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'Cancelled submission cannot be confirmed' USING ERRCODE='55000'; END IF;
 RETURN NEW;
END $f$;
CREATE TRIGGER bl_guard_cancelled_scope_confirmation BEFORE UPDATE ON bl_agreement_private.submission_group_scopes FOR EACH ROW EXECUTE FUNCTION bl_agreement_private.guard_cancelled_scope_confirmation();
CREATE FUNCTION bl_agreement_private.reject_cancelled_scope_child() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
BEGIN
 IF EXISTS(SELECT 1 FROM bl_agreement_private.submission_group_scopes h JOIN bl_agreement_private.submission_groups g ON g.id=h.group_id WHERE h.scope_id=NEW.scope_id AND g.cancelled_at IS NOT NULL)
 THEN RAISE EXCEPTION 'Cancelled submission cannot start new signing activity' USING ERRCODE='55000'; END IF;
 RETURN NEW;
END $f$;
CREATE TRIGGER bl_cancelled_proof_insert BEFORE INSERT ON bl_agreement_private.signed_proofs FOR EACH ROW EXECUTE FUNCTION bl_agreement_private.reject_cancelled_scope_child();
CREATE TRIGGER bl_cancelled_pending_challenge BEFORE INSERT OR UPDATE ON bl_agreement_private.pending_challenges FOR EACH ROW EXECUTE FUNCTION bl_agreement_private.reject_cancelled_scope_child();
CREATE TRIGGER bl_cancelled_verified_challenge BEFORE INSERT OR UPDATE ON bl_agreement_private.verified_challenges FOR EACH ROW EXECUTE FUNCTION bl_agreement_private.reject_cancelled_scope_child();
CREATE TRIGGER bl_cancelled_invite BEFORE INSERT OR UPDATE ON bl_agreement_private.signing_invites FOR EACH ROW EXECUTE FUNCTION bl_agreement_private.reject_cancelled_scope_child();

-- Keep the prior held/finance guards unchanged for every non-cancellation update. Only the exact internal marker permits
-- the two reviewed terminal transitions: pending review->cancelled; then pending marker true->false.
CREATE OR REPLACE FUNCTION bl_agreement_private.guard_held_registration() returns trigger language plpgsql security definer set search_path='' as $f$
declare gid uuid;finalized timestamptz;cancelled timestamptz;source_kind text;
begin
 if tg_op='UPDATE' then
  select g.id,g.finalized_at,g.cancelled_at,g.source_kind into gid,finalized,cancelled,source_kind from bl_agreement_private.submission_group_members m join bl_agreement_private.submission_groups g on g.id=m.group_id where (m.tenant,m.session_id,m.registration_id)=(old.tenant_id,old.session_id,old.id);
  if found and cancelled is not null and finalized is null and current_setting('bl.final_submission_marker',true)=gid::text||':cancel' then
   if old.final_submission_pending=true and new.final_submission_pending=false and old.review_status='已取消'
      and (to_jsonb(new)-'updated_at'-'final_submission_pending') is not distinct from (to_jsonb(old)-'updated_at'-'final_submission_pending') then return new;end if;
   if old.final_submission_pending=true and new.final_submission_pending=true and old.review_status='待審核' and new.review_status='已取消' then
    if source_kind='coser' and new.payment_status=(case when old.total_amount=0 then '免費' else '免收' end)
       and (to_jsonb(new)-'updated_at'-'review_status'-'payment_status') is not distinct from (to_jsonb(old)-'updated_at'-'review_status'-'payment_status') then return new;end if;
    if source_kind in ('ordinary','bundle') and new.stall_number is null and new.seat_choice_status='released' and new.seat_choice_type is null and new.seat_hold_expires_at is null
       and (to_jsonb(new)-array['updated_at','review_status','stall_number','seat_choice_status','seat_choice_type','seat_hold_expires_at']) is not distinct from (to_jsonb(old)-array['updated_at','review_status','stall_number','seat_choice_status','seat_choice_type','seat_hold_expires_at']) then return new;end if;
   end if;
   raise exception 'Unreviewed cancellation mutation' using errcode='42501';
  end if;
 end if;
 if tg_op='UPDATE' and new.final_submission_pending is distinct from old.final_submission_pending then
  select g.id,g.finalized_at into gid,finalized from bl_agreement_private.submission_group_members m join bl_agreement_private.submission_groups g on g.id=m.group_id where (m.tenant,m.session_id,m.registration_id)=(old.tenant_id,old.session_id,old.id);
  if not found or (to_jsonb(new)-'updated_at'-'final_submission_pending') is distinct from (to_jsonb(old)-'updated_at'-'final_submission_pending') or ((old.final_submission_pending is null and new.final_submission_pending=true and finalized is null and current_setting('bl.final_submission_marker',true)=gid::text||':open') or (old.final_submission_pending=true and new.final_submission_pending=false and finalized is not null and current_setting('bl.final_submission_marker',true)=gid::text||':finalize')) is distinct from true then raise exception 'Final submission marker is internal only' using errcode='42501';end if;
  return new;
 end if;
 if tg_op='DELETE' or (to_jsonb(new)-'updated_at') is distinct from (to_jsonb(old)-'updated_at') then perform bl_agreement_private.assert_registration_released(old.tenant_id,old.id);end if;
 if tg_op='DELETE' then return old;else return new;end if;
end $f$;
CREATE OR REPLACE FUNCTION bl_agreement_private.guard_held_coser_entry() returns trigger language plpgsql security definer set search_path='' as $f$
declare gid uuid;cancelled timestamptz;
begin
 if tg_op='UPDATE' and old.contest_native_reg_id is not null then
  select g.id,g.cancelled_at into gid,cancelled from bl_agreement_private.submission_group_members m join bl_agreement_private.submission_groups g on g.id=m.group_id where (m.tenant,m.session_id,m.registration_id)=(old.tenant_id,old.session_id,old.contest_native_reg_id);
  if found and cancelled is not null and current_setting('bl.final_submission_marker',true)=gid::text||':cancel'
  and old.status='pending' and new.status='cancelled' and old.stage_order is null and new.stage_order is null and old.checked_in_at is null and new.checked_in_at is null
  and (to_jsonb(new)-array['updated_at','status','actor_note']) is not distinct from (to_jsonb(old)-array['updated_at','status','actor_note']) then return new;end if;
 end if;
 if old.contest_native_reg_id is not null and (tg_op='DELETE' or (to_jsonb(new)-'updated_at') is distinct from (to_jsonb(old)-'updated_at')) then perform bl_agreement_private.assert_registration_released(old.tenant_id,old.contest_native_reg_id);end if;
 return case when tg_op='DELETE' then old else new end;
end $f$;

-- Existing organizer action must fresh-authorize ALL affected session IDs before calling the mutation.
-- This service-only status returns identifiers/counts only; no contact, signature or historic proposal payload.
CREATE FUNCTION public.bl_agreement_candidate_pending_cancel_scope(p_t text,p_s text,p_r text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$
DECLARE g bl_agreement_private.submission_groups%rowtype;ses text[];members int;scopes int;confirmed int;signed int;
BEGIN
 IF p_t IS DISTINCT FROM 'tuibile' OR nullif(p_s,'') IS NULL OR nullif(p_r,'') IS NULL THEN RETURN jsonb_build_object('ok',false,'code','unavailable');END IF;
 SELECT z.* INTO g FROM bl_agreement_private.submission_group_members m JOIN bl_agreement_private.submission_groups z ON z.id=m.group_id WHERE (m.tenant,m.session_id,m.registration_id,z.tenant)=(p_t,p_s,p_r,p_t);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','unavailable');END IF;
 SELECT array_agg(DISTINCT m.session_id ORDER BY m.session_id),count(*)::int INTO ses,members FROM bl_agreement_private.submission_group_members m WHERE m.group_id=g.id AND m.tenant=p_t;
 SELECT count(*)::int,count(*) FILTER(WHERE x.confirmed_at IS NOT NULL)::int,count(q.scope_id)::int INTO scopes,confirmed,signed FROM bl_agreement_private.submission_group_scopes x LEFT JOIN bl_agreement_private.signed_proofs q ON q.scope_id=x.scope_id WHERE x.group_id=g.id;
 RETURN jsonb_build_object('ok',true,'groupId',g.id,'sessionIds',ses,'memberCount',members,'requiredCount',scopes,'confirmedCount',confirmed,'signedCount',signed,'state',CASE WHEN g.cancelled_at IS NOT NULL THEN 'cancelled' WHEN g.finalized_at IS NOT NULL THEN 'finalized' WHEN confirmed<scopes THEN 'awaiting-signatures' ELSE 'awaiting-paper-review' END,'canCancel',g.cancelled_at IS NULL AND g.finalized_at IS NULL AND scopes>0 AND EXISTS(SELECT 1 FROM bl_agreement_private.final_submission_readiness r WHERE r.tenant=p_t AND r.cancel_enabled));
END $f$;

CREATE FUNCTION public.bl_agreement_candidate_cancel_pending_submission(p_t text,p_s text,p_r text,p_group uuid,p_sessions text[],p_expected_members integer,p_expected_scopes integer,p_expected_confirmed integer,p_expected_signed integer,p_actor uuid,p_confirm boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE g bl_agreement_private.submission_groups%rowtype;ses text[];members int;scopes int;z public.registrations%rowtype;k record;result jsonb;affected int;released int:=0;before_count int;
BEGIN
 IF p_t IS DISTINCT FROM 'tuibile' OR p_group IS NULL OR p_actor IS NULL OR p_confirm IS DISTINCT FROM true OR p_expected_members<1 OR p_expected_scopes<1 THEN RETURN jsonb_build_object('ok',false,'code','unavailable');END IF;
 PERFORM 1 FROM bl_agreement_private.final_submission_readiness r WHERE r.tenant=p_t AND r.cancel_enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','disabled');END IF;
 IF NOT EXISTS(SELECT 1 FROM bl_agreement_private.submission_group_members m WHERE (m.group_id,m.tenant,m.session_id,m.registration_id)=(p_group,p_t,p_s,p_r)) THEN RETURN jsonb_build_object('ok',false,'code','unavailable');END IF;
 -- Signing commits and paper confirmation lock the scope before the group. Match that order for all scopes.
 PERFORM 1 FROM bl_agreement_private.signing_scopes x JOIN bl_agreement_private.submission_group_scopes h ON h.scope_id=x.id WHERE h.group_id=p_group ORDER BY x.id FOR UPDATE OF x;
 SELECT * INTO g FROM bl_agreement_private.submission_groups WHERE id=p_group AND tenant=p_t FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','unavailable');END IF;
 SELECT array_agg(DISTINCT m.session_id ORDER BY m.session_id),count(*)::int INTO ses,members FROM bl_agreement_private.submission_group_members m WHERE m.group_id=g.id AND m.tenant=p_t;
 SELECT count(*)::int INTO scopes FROM bl_agreement_private.submission_group_scopes x WHERE x.group_id=g.id;
 IF ses IS DISTINCT FROM p_sessions OR members IS DISTINCT FROM p_expected_members OR scopes IS DISTINCT FROM p_expected_scopes OR EXISTS(SELECT 1 FROM bl_agreement_private.submission_group_members m WHERE m.group_id=g.id AND m.tenant IS DISTINCT FROM p_t) THEN RETURN jsonb_build_object('ok',false,'code','stale');END IF;
 IF g.cancelled_at IS NOT NULL THEN RETURN bl_agreement_private.submission_group_projection(g.id)||jsonb_build_object('alreadyCancelled',true);END IF;
 IF g.finalized_at IS NOT NULL THEN RETURN jsonb_build_object('ok',false,'code','finalized');END IF;
 IF p_expected_confirmed IS DISTINCT FROM (SELECT count(*)::int FROM bl_agreement_private.submission_group_scopes WHERE group_id=g.id AND confirmed_at IS NOT NULL) OR p_expected_signed IS DISTINCT FROM (SELECT count(*)::int FROM bl_agreement_private.submission_group_scopes h JOIN bl_agreement_private.signed_proofs q ON q.scope_id=h.scope_id WHERE h.group_id=g.id) THEN RETURN jsonb_build_object('ok',false,'code','stale-signing-state');END IF;
 PERFORM 1 FROM bl_agreement_private.pending_challenges o JOIN bl_agreement_private.submission_group_scopes x ON x.scope_id=o.scope_id WHERE x.group_id=g.id FOR UPDATE OF o;
 PERFORM 1 FROM bl_agreement_private.verified_challenges o JOIN bl_agreement_private.submission_group_scopes x ON x.scope_id=o.scope_id WHERE x.group_id=g.id FOR UPDATE OF o;
 PERFORM 1 FROM bl_agreement_private.signing_invites o JOIN bl_agreement_private.submission_group_scopes x ON x.scope_id=o.scope_id WHERE x.group_id=g.id FOR UPDATE OF o;
 -- Do not race a provider delivery that already owns a lease. Queue rows are retained, disabled scope prevents new delivery.
 PERFORM 1 FROM bl_agreement_private.otp_delivery_outbox o JOIN bl_agreement_private.submission_group_scopes x ON x.scope_id=o.scope_id WHERE x.group_id=g.id ORDER BY o.challenge_id FOR UPDATE OF o;
 PERFORM 1 FROM bl_agreement_private.signing_invite_outbox o JOIN bl_agreement_private.submission_group_scopes x ON x.scope_id=o.scope_id WHERE x.group_id=g.id ORDER BY o.invite_id FOR UPDATE OF o;
 IF EXISTS(SELECT 1 FROM bl_agreement_private.otp_delivery_outbox o JOIN bl_agreement_private.submission_group_scopes x ON x.scope_id=o.scope_id WHERE x.group_id=g.id AND o.state='leased')
 OR EXISTS(SELECT 1 FROM bl_agreement_private.signing_invite_outbox o JOIN bl_agreement_private.submission_group_scopes x ON x.scope_id=o.scope_id WHERE x.group_id=g.id AND o.status='leased') THEN RETURN jsonb_build_object('ok',false,'code','delivery-in-progress');END IF;
 -- Stable capacity lock ordering matches existing market intake; Coser capacity is the entry status, not stalls.
 IF g.source_kind IN ('ordinary','bundle') THEN
  PERFORM 1 FROM public.sessions s WHERE s.tenant_id=p_t AND s.id=ANY(ses) ORDER BY s.id FOR UPDATE;
 ELSIF g.source_kind='coser' THEN
  PERFORM 1 FROM public.coser_event_config c WHERE c.tenant_id=p_t AND c.session_id=p_s FOR UPDATE;
 ELSE RETURN jsonb_build_object('ok',false,'code','unavailable');END IF;
 PERFORM 1 FROM public.registrations r JOIN bl_agreement_private.submission_group_members m ON (r.tenant_id,r.session_id,r.id)=(m.tenant,m.session_id,m.registration_id) WHERE m.group_id=g.id ORDER BY r.session_id,r.id FOR UPDATE OF r;
 GET DIAGNOSTICS affected=ROW_COUNT;IF affected<>members THEN RAISE EXCEPTION 'Held member row missing' USING ERRCODE='23514';END IF;
 FOR z IN SELECT r.* FROM public.registrations r JOIN bl_agreement_private.submission_group_members m ON (r.tenant_id,r.session_id,r.id)=(m.tenant,m.session_id,m.registration_id) WHERE m.group_id=g.id LOOP
  IF z.final_submission_pending IS DISTINCT FROM true OR z.review_status IS DISTINCT FROM '待審核' OR z.payment_status NOT IN ('未繳費','免費') OR coalesce(z.paid_amount,0)<>0 OR coalesce(z.transfer_status,'')<>'' OR coalesce((to_jsonb(z)->>'payment_report_amount')::numeric,0)<>0 OR nullif(to_jsonb(z)->>'payment_last5','') IS NOT NULL OR nullif(to_jsonb(z)->>'payment_reported_at','') IS NOT NULL OR coalesce(z.checkin_status,'') NOT IN ('','未報到') THEN RETURN jsonb_build_object('ok',false,'code','not-pristine');END IF;
  IF EXISTS(SELECT 1 FROM public.payments p WHERE p.tenant_id=p_t AND (p.reg_id=z.id OR p.registration_id=z.id)) THEN RETURN jsonb_build_object('ok',false,'code','finance-review-required');END IF;
  IF g.source_kind='coser' AND (z.stall_count IS DISTINCT FROM 0 OR z.coser_native_core_receipt_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.coser_entry e WHERE (e.tenant_id,e.session_id,e.receipt_id,e.kind,e.contest_native_reg_id)=(p_t,z.session_id,z.coser_native_core_receipt_id,z.coser_native_core_kind,z.id) AND e.status='pending' AND e.contest_transfer_request IS NULL AND e.stage_order IS NULL AND e.checked_in_at IS NULL)) THEN RETURN jsonb_build_object('ok',false,'code','not-pristine');END IF;
  IF g.source_kind IN ('ordinary','bundle') AND (z.stall_count IS NULL OR z.stall_count<1 OR z.coser_native_core_receipt_id IS NOT NULL) THEN RETURN jsonb_build_object('ok',false,'code','not-pristine');END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM bl_agreement_private.submission_final_notice_outbox n WHERE n.group_id=g.id) THEN RETURN jsonb_build_object('ok',false,'code','not-pristine');END IF;
 IF g.source_kind='coser' AND EXISTS(SELECT 1 FROM public.coser_native_review_outbox n JOIN bl_agreement_private.submission_group_members m ON (n.tenant_id,n.session_id,n.registration_id)=(m.tenant,m.session_id,m.registration_id) WHERE m.group_id=g.id) THEN RETURN jsonb_build_object('ok',false,'code','not-pristine');END IF;
 -- No deletion: if unexpected formal daily assignments already exist, stop and reconcile manually.
 IF EXISTS(SELECT 1 FROM public.registration_day_seats d JOIN bl_agreement_private.submission_group_members m ON d.tenant_id=m.tenant AND d.registration_id=m.registration_id WHERE m.group_id=g.id) THEN RETURN jsonb_build_object('ok',false,'code','daily-seat-review-required');END IF;
 PERFORM 1 FROM public.stalls st JOIN bl_agreement_private.submission_group_members m ON st.tenant_id=m.tenant AND (st.reg_id=m.registration_id OR st.registration_id=m.registration_id) WHERE m.group_id=g.id ORDER BY st.session_id,st.id FOR UPDATE OF st;
 IF EXISTS(SELECT 1 FROM public.stalls st JOIN bl_agreement_private.submission_group_members m ON st.tenant_id=m.tenant AND (st.reg_id=m.registration_id OR st.registration_id=m.registration_id) WHERE m.group_id=g.id AND (g.source_kind='coser' OR st.session_id IS DISTINCT FROM m.session_id OR st.status IS DISTINCT FROM '預留' OR coalesce(nullif(st.reg_id,''),m.registration_id) IS DISTINCT FROM m.registration_id OR coalesce(nullif(st.registration_id,''),m.registration_id) IS DISTINCT FROM m.registration_id)) THEN RETURN jsonb_build_object('ok',false,'code','stall-review-required');END IF;
 IF g.source_kind IN ('ordinary','bundle') AND EXISTS(SELECT 1 FROM (SELECT r.session_id,sum(r.stall_count) amount FROM public.registrations r JOIN bl_agreement_private.submission_group_members m ON (r.tenant_id,r.session_id,r.id)=(m.tenant,m.session_id,m.registration_id) WHERE m.group_id=g.id GROUP BY r.session_id) x LEFT JOIN public.sessions s ON (s.tenant_id,s.id)=(p_t,x.session_id) WHERE s.id IS NULL OR s.current_count IS NULL OR s.current_count<x.amount) THEN RETURN jsonb_build_object('ok',false,'code','capacity-review-required');END IF;
 UPDATE bl_agreement_private.submission_groups SET cancelled_at=clock_timestamp(),cancelled_by=p_actor WHERE id=g.id AND finalized_at IS NULL AND cancelled_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Held cancellation lost' USING ERRCODE='23514';END IF;
 PERFORM set_config('bl.final_submission_marker',g.id::text||':cancel',true);
 UPDATE bl_agreement_private.otp_delivery_outbox o SET state='dead',envelope=null,lease_id=null,lease_until=null,completed_at=clock_timestamp() FROM bl_agreement_private.submission_group_scopes h WHERE h.group_id=g.id AND o.scope_id=h.scope_id AND o.state IN ('queued','retry');
 UPDATE bl_agreement_private.signing_invite_outbox o SET status='expired',envelope=null,lease_id=null,lease_until=null,completed_at=clock_timestamp() FROM bl_agreement_private.submission_group_scopes h WHERE h.group_id=g.id AND o.scope_id=h.scope_id AND o.status='pending';
 IF g.source_kind='coser' THEN
  FOR z IN SELECT r.* FROM public.registrations r JOIN bl_agreement_private.submission_group_members m ON (r.tenant_id,r.session_id,r.id)=(m.tenant,m.session_id,m.registration_id) WHERE m.group_id=g.id ORDER BY r.id LOOP
   result:=public.coser_native_review(p_t,z.session_id,z.coser_native_core_receipt_id,z.coser_native_core_kind,'pending','cancelled',p_actor::text,'主辦明確取消未完成報名',null,null);
   IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Canonical Coser cancellation conflict' USING ERRCODE='23514';END IF;
  END LOOP;
 ELSE
  FOR k IN SELECT r.session_id,sum(r.stall_count)::int amount FROM public.registrations r JOIN bl_agreement_private.submission_group_members m ON (r.tenant_id,r.session_id,r.id)=(m.tenant,m.session_id,m.registration_id) WHERE m.group_id=g.id GROUP BY r.session_id ORDER BY r.session_id LOOP
   SELECT current_count INTO before_count FROM public.sessions WHERE tenant_id=p_t AND id=k.session_id AND current_count>=k.amount;
   IF NOT FOUND THEN RAISE EXCEPTION 'Held capacity release mismatch' USING ERRCODE='23514';END IF;
   result:=public.release_session_slot(p_t,k.session_id,k.amount);
   IF result->>'ok' IS DISTINCT FROM 'true' OR (result->>'released')::int IS DISTINCT FROM k.amount OR (result->>'new_count')::int IS DISTINCT FROM before_count-k.amount THEN RAISE EXCEPTION 'Held capacity release mismatch' USING ERRCODE='23514';END IF;
  END LOOP;
  UPDATE public.stalls st SET status='空閒',reg_id=null,registration_id=null,email=null,hold_time=null,seat_hold_expires_at=null,updated_at=clock_timestamp()
   FROM bl_agreement_private.submission_group_members m WHERE m.group_id=g.id AND (st.tenant_id,st.session_id)=(m.tenant,m.session_id) AND (st.reg_id=m.registration_id OR st.registration_id=m.registration_id) AND st.status='預留';
  GET DIAGNOSTICS released=ROW_COUNT;
  UPDATE public.registrations r SET review_status='已取消',stall_number=null,seat_choice_status='released',seat_choice_type=null,seat_hold_expires_at=null FROM bl_agreement_private.submission_group_members m WHERE m.group_id=g.id AND (r.tenant_id,r.session_id,r.id)=(m.tenant,m.session_id,m.registration_id) AND r.review_status='待審核' AND r.final_submission_pending;
  GET DIAGNOSTICS affected=ROW_COUNT;IF affected<>members THEN RAISE EXCEPTION 'Held registration cancellation mismatch' USING ERRCODE='23514';END IF;
 END IF;
 UPDATE public.registrations r SET final_submission_pending=false FROM bl_agreement_private.submission_group_members m WHERE m.group_id=g.id AND (r.tenant_id,r.session_id,r.id)=(m.tenant,m.session_id,m.registration_id) AND r.review_status='已取消' AND r.final_submission_pending;
 GET DIAGNOSTICS affected=ROW_COUNT;IF affected<>members THEN RAISE EXCEPTION 'Held marker cancellation mismatch' USING ERRCODE='23514';END IF;
 PERFORM set_config('bl.final_submission_marker','',true);
 RETURN bl_agreement_private.submission_group_projection(g.id)||jsonb_build_object('alreadyCancelled',false,'releasedStalls',released);
END $f$;
REVOKE ALL ON FUNCTION bl_agreement_private.guard_cancelled_scope_confirmation(),bl_agreement_private.reject_cancelled_scope_child() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.bl_agreement_candidate_pending_cancel_scope(text,text,text),public.bl_agreement_candidate_cancel_pending_submission(text,text,text,uuid,text[],integer,integer,integer,integer,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.bl_agreement_candidate_pending_cancel_scope(text,text,text),public.bl_agreement_candidate_cancel_pending_submission(text,text,text,uuid,text[],integer,integer,integer,integer,uuid,boolean) TO service_role;

-- exact isolated candidate manual-consent.sql git:a9fa7cf9677a19175e67e6fdb2cd451430dfc441
-- Explicit organizer-confirmed applicant consent; distinct from online signature or applicant identity evidence.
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

-- exact isolated candidate full-export-v3.sql git:002d66dfdc4f778039f252eb459269c48762a5e1
-- Isolated owner export extension. Existing service-only scoped snapshot retained unchanged.
create function public.coser_full_export_snapshot_v3(p_t text,p_s text,p_kind text,p_actor text) returns jsonb
language plpgsql security definer set search_path='' stable as $f$
declare v jsonb; row_data jsonb; marker record; held boolean; output_rows jsonb:='[]'::jsonb;
begin
 v:=public.coser_full_export_snapshot(p_t,p_s,p_kind,p_actor);
 if v->>'tenant' is distinct from p_t or v->>'sessionId' is distinct from p_s or v->'complete' is distinct from 'true'::jsonb or jsonb_typeof(v->'rows') is distinct from 'array' or (v->>'total')::bigint<>jsonb_array_length(v->'rows') then raise exception 'invalid export snapshot';end if;
 for row_data in select value from jsonb_array_elements(v->'rows') loop
  select r.final_submission_pending into held from public.registrations r join public.coser_entry e
   on (r.tenant_id,r.session_id,r.id,r.coser_native_core_receipt_id,r.coser_native_core_kind)=(e.tenant_id,e.session_id,e.contest_native_reg_id,e.receipt_id,e.kind)
   where (r.tenant_id,r.session_id,r.coser_native_core_receipt_id,r.coser_native_core_kind)=(p_t,p_s,(row_data->>'receipt')::uuid,row_data->>'kind')
   and r.id='REG-COSER-'||replace((row_data->>'receipt')::uuid::text,'-','')||'-'||(row_data->>'kind');
  if held is true then row_data:=row_data||jsonb_build_object('submissionPending',true);end if;
  if row_data->>'kind'='duo' and row_data->'payloadAvailable'='true'::jsonb then
   select x.*,r.tenant_id as mapped_t into marker from bl_agreement_private.duo_representative_receipt x 
    left join public.registrations r on (r.tenant_id,r.session_id,r.id,r.coser_native_core_receipt_id,r.coser_native_core_kind)=(x.tenant,x.session_id,x.registration_id,x.receipt_id,'duo')
    where (x.tenant,x.session_id,x.receipt_id)=(p_t,p_s,(row_data->>'receipt')::uuid);
   if found then
    if marker.mapped_t is distinct from p_t or marker.rule_version is distinct from row_data->>'ruleVersion' or marker.declaration->>'version' is distinct from 'duo-representative-v3-20261231' or marker.declaration->'accepted' is distinct from 'true'::jsonb or marker.declaration->'agreement'->>'version' is distinct from '261231-1' or jsonb_typeof(marker.declaration->'guardianPaperRequired') is distinct from 'boolean' then raise exception 'invalid representative scope or evidence';end if;
    row_data:=row_data||jsonb_build_object('agreementVersion',marker.declaration->'agreement'->>'version','duoRepresentativeConsent',jsonb_build_object('accepted',true,'version',marker.declaration->>'version','acceptedAt',marker.accepted_at,'guardianPaperRequired',marker.declaration->'guardianPaperRequired'));
   end if;
  end if;
  output_rows:=output_rows||jsonb_build_array(row_data);
 end loop;
 return jsonb_set(v,'{rows}',output_rows,false);
end $f$;
revoke all on function public.coser_full_export_snapshot_v3(text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.coser_full_export_snapshot_v3(text,text,text,text) to service_role;
-- Verify newly added surfaces are disabled, private, and preserve all historic rows in this transaction.
DO $hold_postflight$
DECLARE n jsonb;
BEGIN
 n:=nullif(pg_catalog.current_setting('bl.hold_preflight_counts',true),'')::jsonb;
 IF jsonb_typeof(n) IS DISTINCT FROM 'object' OR NOT (n ?& array['scopes','proofs','registrations','payments','receipts','entries']) THEN RAISE EXCEPTION 'Preflight aggregate snapshot missing';END IF;
 IF (SELECT count(*) FROM bl_agreement_private.signing_scopes)<>(n->>'scopes')::bigint OR (SELECT count(*) FROM bl_agreement_private.signed_proofs)<>(n->>'proofs')::bigint
 OR (SELECT count(*) FROM public.registrations)<>(n->>'registrations')::bigint OR (SELECT count(*) FROM public.payments)<>(n->>'payments')::bigint
 OR (SELECT count(*) FROM public.coser_receipt)<>(n->>'receipts')::bigint OR (SELECT count(*) FROM public.coser_entry)<>(n->>'entries')::bigint
 OR EXISTS(SELECT 1 FROM public.registrations WHERE final_submission_pending IS NOT NULL)
 OR EXISTS(SELECT 1 FROM public.coser_native_dated_arrivals WHERE guardian_paper_verified IS NOT NULL) THEN RAISE EXCEPTION 'Unexpected historical data mutation';END IF;
 IF (SELECT count(*) FROM bl_agreement_private.final_submission_readiness WHERE tenant='tuibile' AND NOT enabled AND NOT native_enabled AND NOT bundle_enabled AND NOT duo_rep_enabled AND NOT cancel_enabled)<>1
 OR (SELECT enabled FROM bl_agreement_private.production_readiness WHERE tenant='tuibile' AND revision='2bl-signing-production-v1-20261231') IS DISTINCT FROM true
 OR (SELECT enabled FROM public.coser_native_attendance_readiness WHERE (tenant_id,session_id)=('tuibile','SES_46f5567c897d42a181d6')) IS DISTINCT FROM true
 OR (SELECT accepting FROM public.coser_event_config WHERE (tenant_id,session_id)=('tuibile','SES_46f5567c897d42a181d6')) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'Readiness or existing intake changed';END IF;
 IF EXISTS(SELECT 1 FROM bl_agreement_private.submission_groups) OR EXISTS(SELECT 1 FROM bl_agreement_private.deferred_bundle_merges)
 OR EXISTS(SELECT 1 FROM bl_agreement_private.coser_rule_revision_history) OR EXISTS(SELECT 1 FROM bl_agreement_private.duo_representative_stage)
 OR EXISTS(SELECT 1 FROM bl_agreement_private.duo_representative_receipt) OR EXISTS(SELECT 1 FROM bl_agreement_private.submission_final_notice_outbox) OR EXISTS(SELECT 1 FROM bl_agreement_private.manual_registration_consent)
 THEN RAISE EXCEPTION 'Unexpected prospective evidence at inactive stage';END IF;
 IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace s ON s.oid=c.relnamespace WHERE s.nspname='bl_agreement_private'
 AND c.relname IN ('final_submission_readiness','submission_groups','submission_group_members','submission_group_scopes','submission_final_notice_outbox','deferred_bundle_merges','coser_rule_revision_history','duo_representative_stage','duo_representative_receipt','manual_registration_consent')
 AND (NOT c.relrowsecurity OR has_table_privilege('service_role',c.oid,'SELECT,INSERT,UPDATE,DELETE') OR has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE') OR has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE')))
 THEN RAISE EXCEPTION 'Prospective private table grants not locked';END IF;
 IF EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname='public' AND
 (p.proname LIKE 'bl_agreement_candidate_%submission%' OR p.proname LIKE 'bl_agreement_candidate_%hold%' OR p.proname LIKE 'bl_agreement_candidate_%duo_rep%' OR p.proname IN ('bl_agreement_candidate_pending_cancel_scope','bl_agreement_candidate_commit_market_manual','bl_agreement_candidate_manual_consent_status','coser_full_export_snapshot_v3','bl_agreement_candidate_coser_native_dates_rep','coser_native_staff_roster_rep','coser_native_read_mine_rep','coser_native_date_roster_rep','coser_native_mark_arrival_rep','coser_native_staff_roster_held','coser_native_read_mine_held'))
 AND (has_function_privilege('anon',p.oid,'execute') OR has_function_privilege('authenticated',p.oid,'execute') OR NOT has_function_privilege('service_role',p.oid,'execute')))
 THEN RAISE EXCEPTION 'Prospective RPC grants not restricted';END IF;
 PERFORM pg_catalog.set_config('bl.hold_preflight_counts','',true);
END $hold_postflight$;
COMMIT;
