-- Isolated design candidate. Not a production migration. Scope only newly created held Coser submissions.
begin;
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
commit;
