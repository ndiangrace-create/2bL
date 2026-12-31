-- Prospective mixed bundle previous-registration merge. Apply AFTER native-final-submission-hold.sql;
-- disabled readiness is unchanged. Existing historical rows remain untouched until exact final confirmation.
begin;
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
commit;
