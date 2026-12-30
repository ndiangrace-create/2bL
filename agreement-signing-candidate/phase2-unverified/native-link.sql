-- Candidate only: ordinary registration INSERT -> immutable scope in SAME DB transaction.
-- Requires confirmed public.registrations columns id/tenant_id/session_id/email/created_at.
-- Does not run on legacy rows, UPDATE/merged bundle rows or Coser private receipt tables.
begin;
create table bl_agreement_private.native_scope_queue(
 id uuid primary key,
 tenant text not null,session_id text not null,registration_id text not null,signer_id uuid not null,
 signer_label text not null, expected_email text not null, document jsonb not null,
 paper_required_reason text check(paper_required_reason is null or paper_required_reason='guardian'),adult_eligible_on date check(adult_eligible_on is null or paper_required_reason='guardian'),
 queued_at timestamptz not null default clock_timestamp(),
 unique(tenant,session_id,registration_id)
);
alter table bl_agreement_private.native_scope_queue enable row level security;
revoke all on bl_agreement_private.native_scope_queue from public,anon,authenticated,service_role;
create function public.bl_agreement_candidate_stage_native(q jsonb)
returns boolean language plpgsql security definer set search_path='' as $f$
begin
 delete from bl_agreement_private.native_scope_queue where queued_at<clock_timestamp()-interval '10 minutes';
 -- Called only by the verified Worker, BEFORE its normal new registration insert.
 -- Existing rows can never be retroactively seeded.
 if exists(select 1 from public.registrations r where r.id=q->>'registrationId' and r.tenant_id=q->>'tenant')
 or jsonb_typeof(q->'agreement') is distinct from 'object' or q->>'expectedEmail' is null
 or (q->>'paperRequiredReason' is not null and q->>'paperRequiredReason'<>'guardian')
 or (q->>'adultEligibleOn' is not null and (q->>'paperRequiredReason' is distinct from 'guardian' or (q->>'adultEligibleOn')::date<=(statement_timestamp() at time zone 'Asia/Taipei')::date))
 or q->>'expectedEmail'='' or char_length(q->>'expectedEmail')>320 or char_length(q->>'signerLabel') not between 1 and 160
 then return false; end if;
 insert into bl_agreement_private.native_scope_queue(id,tenant,session_id,registration_id,signer_id,signer_label,expected_email,document,paper_required_reason,adult_eligible_on)
 values ((q->>'id')::uuid,q->>'tenant',q->>'sessionId',q->>'registrationId',(q->>'signerId')::uuid,q->>'signerLabel',
 lower(btrim(q->>'expectedEmail')),q->'agreement',q->>'paperRequiredReason',(q->>'adultEligibleOn')::date)
 on conflict (tenant,session_id,registration_id) do nothing;
 return found;
end
$f$;
revoke all on function public.bl_agreement_candidate_stage_native(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.bl_agreement_candidate_stage_native(jsonb) to service_role;
create function bl_agreement_private.attach_native_scope()
returns trigger language plpgsql security definer set search_path='' as $f$
declare q bl_agreement_private.native_scope_queue%rowtype;
begin
 delete from bl_agreement_private.native_scope_queue
 where tenant=new.tenant_id and session_id=new.session_id and registration_id=new.id
 returning * into q;
 if not found then return new; end if; -- Ordinary/legacy registration remains unchanged.
 if q.queued_at<clock_timestamp()-interval '10 minutes' or lower(btrim(new.email)) is distinct from q.expected_email or new.created_at is null
 then raise exception 'Signing snapshot not valid for registration' using errcode='23514'; end if;
 insert into bl_agreement_private.signing_scopes(id,tenant,session_id,registration_id,role,signer_id,signer_label,document,enabled,source_registration_created_at,paper_required_reason,adult_eligible_on)
 values(q.id,q.tenant,q.session_id,q.registration_id,'registrant',q.signer_id,q.signer_label,q.document,true,new.created_at,q.paper_required_reason,q.adult_eligible_on);
 return new;
end
$f$;
revoke all on function bl_agreement_private.attach_native_scope() from public,anon,authenticated,service_role;
create trigger bl_agreement_attach_scope after insert on public.registrations
for each row execute function bl_agreement_private.attach_native_scope();
commit;
