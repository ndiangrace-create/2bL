-- Candidate only. Do not run on production before integration and migration review.
-- Worker adapters must authenticate/authorize all calls, even though RPCs are service-role only.
begin;
create schema if not exists bl_agreement_private;
revoke all on schema bl_agreement_private from public, anon, authenticated, service_role;

create table bl_agreement_private.signing_scopes (
  id uuid primary key,
  tenant text not null check (tenant ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$'),
  session_id text not null check (session_id ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$'),
  registration_id text not null check (registration_id ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$'),
  role text not null check (role in ('registrant','solo','duo-1','duo-2','guardian','talent','debut','photographer')),
  signer_id uuid not null,
  signer_label text not null check (char_length(signer_label) between 1 and 160),
  document jsonb not null check (jsonb_typeof(document)='object'
    and document ?& array['title','content','version','revision','privacyDisclosure']
    and char_length(document->>'title') between 1 and 300
    and char_length(document->>'content') between 1 and 30000
    and char_length(document->>'version') between 1 and 180
    and document->>'revision' ~ '^[a-f0-9]{64}$'
    and jsonb_typeof(document->'privacyDisclosure')='object'
    and (document->'privacyDisclosure') ?& array['title','content','version']
    and char_length(document->'privacyDisclosure'->>'title') between 1 and 300
    and char_length(document->'privacyDisclosure'->>'content') between 1 and 20000
    and char_length(document->'privacyDisclosure'->>'version') between 1 and 180),
  enabled boolean not null default false,
  paper_required_reason text check (paper_required_reason in ('guardian','identity-unverified','shared-contact')),
  adult_eligible_on date check (adult_eligible_on is null or paper_required_reason='guardian'),
  source_rule_version text check (source_rule_version is null or char_length(source_rule_version) between 1 and 180),
  source_registration_created_at timestamptz not null,
  created_at timestamptz not null default clock_timestamp(),
  unique (tenant, session_id, registration_id, role)
);
alter table bl_agreement_private.signing_scopes enable row level security;
revoke all on bl_agreement_private.signing_scopes from public, anon, authenticated, service_role;
-- Re-evaluate actual Taipei date; independent saved age boundary is not government age verification.
create function bl_agreement_private.effective_paper_reason(s bl_agreement_private.signing_scopes) returns text
language sql stable set search_path='' as $f$
 select case when (s).paper_required_reason='guardian' and (s).adult_eligible_on is not null and (s).adult_eligible_on<=(statement_timestamp() at time zone 'Asia/Taipei')::date then null else (s).paper_required_reason end
$f$;
revoke all on function bl_agreement_private.effective_paper_reason(bl_agreement_private.signing_scopes) from public,anon,authenticated,service_role;

-- Populated by future verified-delivery adapter. Never store raw OTP or mailbox in this table.
create table bl_agreement_private.verified_challenges (
  id uuid primary key,
  scope_id uuid not null references bl_agreement_private.signing_scopes(id),
  actor_id uuid not null,
  revision text not null check (revision ~ '^[a-f0-9]{64}$'),
  purpose text not null check (purpose='agreement-signing'),
  verified_at timestamptz not null,
  expires_at timestamptz not null check (expires_at>verified_at and expires_at<=verified_at+interval '10 minutes'),
  consumed_at timestamptz
);
alter table bl_agreement_private.verified_challenges enable row level security;
revoke all on bl_agreement_private.verified_challenges from public, anon, authenticated, service_role;

create table bl_agreement_private.signed_proofs (
  id uuid primary key,
  scope_id uuid not null unique references bl_agreement_private.signing_scopes(id),
  request_id uuid not null,
  payload_fingerprint text not null check (payload_fingerprint ~ '^[a-f0-9]{64}$'),
  mode text not null check (mode in ('electronic','paper')),
  created_at timestamptz not null,
  verification_id uuid unique references bl_agreement_private.verified_challenges(id),
  proof jsonb not null check (jsonb_typeof(proof)='object' and octet_length(proof::text)<100000),
  check ((mode='electronic' and verification_id is not null) or (mode='paper' and verification_id is null))
);
alter table bl_agreement_private.signed_proofs enable row level security;
revoke all on bl_agreement_private.signed_proofs from public, anon, authenticated, service_role;
create index signed_proofs_date_idx on bl_agreement_private.signed_proofs (created_at,id) where mode='electronic';
create index signing_scope_session_idx on bl_agreement_private.signing_scopes (tenant,session_id);

create table bl_agreement_private.export_audit (
  id bigint generated always as identity primary key,
  tenant text not null,
  session_id text not null,
  actor_id uuid not null,
  returned_count integer not null check (returned_count between 0 and 25),
  at timestamptz not null default clock_timestamp()
);
alter table bl_agreement_private.export_audit enable row level security;
revoke all on bl_agreement_private.export_audit from public, anon, authenticated, service_role;

create function public.bl_agreement_candidate_commit(p jsonb)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare
  s bl_agreement_private.signing_scopes%rowtype;
  prior bl_agreement_private.signed_proofs%rowtype;
  instant timestamptz := clock_timestamp();
  requested_mode text := p->>'mode';
  consumed_id uuid;
  locked_scope uuid := (p->>'scopeId')::uuid;
  signed_at timestamptz := (p->>'createdAt')::timestamptz;
begin
  select * into s from bl_agreement_private.signing_scopes where id=locked_scope for update;
  if not found or not s.enabled or s.tenant is distinct from p->>'tenant' or
      s.session_id is distinct from p->>'sessionId' or s.registration_id is distinct from p->>'registrationId' or
      s.role is distinct from p->>'role' or s.signer_id::text is distinct from p->>'signerId' or
      s.signer_label is distinct from p->'signer'->>'label' or s.document is distinct from p->'agreement' then
    return jsonb_build_object('status','stale');
  end if;
  select * into prior from bl_agreement_private.signed_proofs where scope_id=locked_scope;
  if found then
    if prior.request_id::text=p->>'requestId' and prior.payload_fingerprint=p->>'fingerprint' then
      return jsonb_build_object('status','same','proof',prior.proof);
    end if;
    return jsonb_build_object('status','conflict');
  end if;
  if signed_at is null or signed_at<instant-interval '2 minutes' or signed_at>instant+interval '2 minutes'
     or signed_at<s.source_registration_created_at or p->>'proofDigest' !~ '^[a-f0-9]{64}$'
     or p->>'proofDigest' is null then
    return jsonb_build_object('status','stale');
  end if;
  if requested_mode='electronic' and bl_agreement_private.effective_paper_reason(s) is not null then return jsonb_build_object('status','paper-required'); end if;
  if requested_mode='electronic' and (jsonb_typeof(p->'capacityDeclaration') is distinct from 'object' or p->'capacityDeclaration'->>'version' is distinct from 'capacity-v1-20261231' or p->'capacityDeclaration'->>'text' is distinct from '本人已滿18歲，或具有合法代表／簽署權限，並由本人完成本次簽署。' or p->'capacityDeclaration'->>'basis' is distinct from 'self-declaration' or p->'capacityDeclaration'->>'declaredAt' is distinct from p->>'createdAt') then return jsonb_build_object('status','capacity-declaration-required');end if;
  if requested_mode='electronic' and p->'consentElectronic'='true'::jsonb and
     jsonb_typeof(p->'signature')='object' and char_length(p->>'consentText') between 1 and 600 then
    update bl_agreement_private.verified_challenges
      set consumed_at=instant
      where id=(p->>'verificationId')::uuid and scope_id=locked_scope and actor_id=s.signer_id
        and revision=s.document->>'revision' and purpose='agreement-signing' and expires_at>instant
        and verified_at<=instant and consumed_at is null
      returning id into consumed_id;
    if not found then return jsonb_build_object('status','verification-required'); end if;
  elsif requested_mode='paper' and p->'consentElectronic'='false'::jsonb and
     p->'signature'='null'::jsonb and p->'verificationId'='null'::jsonb and p->'capacityDeclaration'='null'::jsonb then
    consumed_id := null;
  else
    return jsonb_build_object('status','verification-required');
  end if;
  insert into bl_agreement_private.signed_proofs(id,scope_id,request_id,payload_fingerprint,mode,created_at,verification_id,proof)
    values ((p->>'id')::uuid,locked_scope,(p->>'requestId')::uuid,p->>'fingerprint',requested_mode,signed_at,consumed_id,p);
  return jsonb_build_object('status','inserted','proof',p);
end
$function$;
revoke all on function public.bl_agreement_candidate_commit(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.bl_agreement_candidate_commit(jsonb) to service_role;

create function public.bl_agreement_candidate_export(p_tenant text,p_session_id text,p_actor uuid,p_limit integer default 25,p_cursor uuid default null,p_proof_ids uuid[] default null)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare
  cut_time timestamptz;
  result jsonb := '[]'::jsonb;
  returned integer := 0;
  after_id uuid;
  candidate record;
begin
  if p_tenant is null or p_session_id is null or p_actor is null or p_limit is null or p_limit not between 1 and 25
     or (p_proof_ids is not null and (cardinality(p_proof_ids) not between 1 and 25 or p_cursor is not null)) then
    return null;
  end if;
  if p_cursor is not null then
    select q.created_at into cut_time
      from bl_agreement_private.signed_proofs q join bl_agreement_private.signing_scopes s on s.id=q.scope_id
      where q.id=p_cursor and q.mode='electronic' and s.tenant=p_tenant and s.session_id=p_session_id;
    if not found then return null; end if;
  end if;
  for candidate in
    select q.id,q.proof
      from bl_agreement_private.signed_proofs q join bl_agreement_private.signing_scopes s on s.id=q.scope_id
      where q.mode='electronic' and s.tenant=p_tenant and s.session_id=p_session_id
        and (p_proof_ids is null or q.id=any(p_proof_ids))
        and (cut_time is null or (q.created_at,q.id)>(cut_time,p_cursor))
      order by q.created_at,q.id limit p_limit+1
  loop
    if returned=p_limit then
      insert into bl_agreement_private.export_audit(tenant,session_id,actor_id,returned_count)
        values (p_tenant,p_session_id,p_actor,returned);
      return jsonb_build_object('rows',result,'nextCursor',case when p_proof_ids is null then after_id else null end);
    end if;
    result := result || jsonb_build_array(candidate.proof);
    returned := returned+1;
    after_id := candidate.id;
  end loop;
  insert into bl_agreement_private.export_audit(tenant,session_id,actor_id,returned_count)
    values (p_tenant,p_session_id,p_actor,returned);
  return jsonb_build_object('rows',result,'nextCursor',null);
end
$function$;
revoke all on function public.bl_agreement_candidate_export(text,text,uuid,integer,uuid,uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.bl_agreement_candidate_export(text,text,uuid,integer,uuid,uuid[]) to service_role;
commit;
