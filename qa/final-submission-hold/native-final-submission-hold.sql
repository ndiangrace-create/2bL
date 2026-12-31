-- Isolated prospective ordinary/fresh-bundle extension. Depends on coser-final-submission-hold.sql.
-- Mixed prior-registration merges remain truthful legacy; never change a historical paid row in a held flow.
begin;
alter table bl_agreement_private.final_submission_readiness add column native_enabled boolean not null default false,add column bundle_enabled boolean not null default false;
alter table bl_agreement_private.submission_group_members add column desired_review_status text check(desired_review_status in ('待審核','已錄取')),add column deferred_notice boolean not null default false,add column deferred_approval_notice boolean not null default false;
create table bl_agreement_private.submission_final_notice_outbox(
 id uuid primary key default gen_random_uuid(),group_id uuid not null references bl_agreement_private.submission_groups(id),tenant text not null,session_id text not null,registration_id text not null,kind text not null check(kind in ('registration','fastpass-approval')),created_at timestamptz not null default clock_timestamp(),state text not null default 'pending' check(state in ('pending','leased','sent','dead')),unique(tenant,registration_id,kind),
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
revoke all on function bl_agreement_private.assert_native_submission_hold_ready(text,text),bl_agreement_private.open_native_submission_hold(text,text,text,jsonb,jsonb,jsonb),bl_agreement_private.normalize_held_native_row(jsonb),bl_agreement_private.guard_held_finance_detail() from public,anon,authenticated,service_role;
revoke all on function public.bl_agreement_candidate_native_hold_readiness(text,text),public.bl_agreement_candidate_commit_market_hold(text,jsonb,jsonb,text,text,jsonb,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.bl_agreement_candidate_native_hold_readiness(text,text),public.bl_agreement_candidate_commit_market_hold(text,jsonb,jsonb,text,text,jsonb,text,jsonb) to service_role;
commit;
