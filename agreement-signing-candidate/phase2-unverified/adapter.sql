-- Isolated follow-up adapter migration; apply after private-proof.sql in staging only.
begin;
create table bl_agreement_private.pending_challenges(
  id uuid primary key, scope_id uuid not null references bl_agreement_private.signing_scopes(id),
  actor_id uuid not null, revision text not null, code_hmac text not null check (code_hmac ~ '^[a-f0-9]{64}$'),
  issued_at timestamptz not null, expires_at timestamptz not null, attempts integer not null default 0 check(attempts between 0 and 5),
  verified_at timestamptz, check (expires_at>issued_at and expires_at<=issued_at+interval '5 minutes')
);
alter table bl_agreement_private.pending_challenges enable row level security;
revoke all on bl_agreement_private.pending_challenges from public,anon,authenticated,service_role;
create index pending_scope_issued_idx on bl_agreement_private.pending_challenges(scope_id,issued_at desc);

create function public.bl_agreement_candidate_scope(t text,r text,k text,a uuid)
returns jsonb language sql security definer set search_path='' as $f$
  select jsonb_build_object('id',s.id,'tenant',s.tenant,'sessionId',s.session_id,'registrationId',s.registration_id,
    'role',s.role,'signerId',s.signer_id,'signerLabel',s.signer_label,'enabled',s.enabled,
    'isEligibleNewRegistration',s.enabled,'agreement',s.document,'electronicAllowed',bl_agreement_private.effective_paper_reason(s) is null,'requiresGuardian',coalesce(bl_agreement_private.effective_paper_reason(s)='guardian',false),'paperRequiredReason',bl_agreement_private.effective_paper_reason(s))
  from bl_agreement_private.signing_scopes s where s.tenant=t and s.registration_id=r and s.role=k and s.signer_id=a and s.enabled
  limit 1
$f$;
create function public.bl_agreement_candidate_find(s uuid)
returns jsonb language sql security definer set search_path='' as $f$
 select p.proof from bl_agreement_private.signed_proofs p where p.scope_id=s;
$f$;
create function public.bl_agreement_candidate_verification(s uuid,a uuid,r text)
returns jsonb language sql security definer set search_path='' as $f$
 select jsonb_build_object('id',v.id,'scopeId',v.scope_id,'actorId',v.actor_id,'revision',v.revision,'purpose',v.purpose,
 'verifiedAt',to_char(v.verified_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
 'expiresAt',to_char(v.expires_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
 from bl_agreement_private.verified_challenges v where v.scope_id=s and v.actor_id=a and v.revision=r
 and v.expires_at>clock_timestamp() and v.consumed_at is null order by v.verified_at desc limit 1;
$f$;
create function public.bl_agreement_candidate_challenge_start(s uuid,a uuid,r text,c uuid,h text)
returns boolean language plpgsql security definer set search_path='' as $f$
declare at_time timestamptz:=clock_timestamp(); n integer;
begin
 perform 1 from bl_agreement_private.signing_scopes x where x.id=s and x.signer_id=a and x.enabled and bl_agreement_private.effective_paper_reason(x) is null and x.document->>'revision'=r for update;
 if not found or h !~ '^[a-f0-9]{64}$' then return false; end if;
 perform 1 from bl_agreement_private.signed_proofs q where q.scope_id=s;
 if found then return false; end if;
 select count(*) into n from bl_agreement_private.pending_challenges p where p.scope_id=s and p.issued_at>at_time-interval '10 minutes';
 if n>=3 then return false; end if;
 perform 1 from bl_agreement_private.pending_challenges p where p.scope_id=s and p.issued_at>at_time-interval '60 seconds';
 if found then return false; end if;
 insert into bl_agreement_private.pending_challenges(id,scope_id,actor_id,revision,code_hmac,issued_at,expires_at)
 values(c,s,a,r,h,at_time,at_time+interval '5 minutes');
 return true;
end
$f$;
create function public.bl_agreement_candidate_challenge_verify(s uuid,a uuid,r text,c uuid,h text)
returns boolean language plpgsql security definer set search_path='' as $f$
declare at_time timestamptz:=clock_timestamp(); p bl_agreement_private.pending_challenges%rowtype;
begin
 perform 1 from bl_agreement_private.signing_scopes x where x.id=s and x.signer_id=a and x.enabled and bl_agreement_private.effective_paper_reason(x) is null and x.document->>'revision'=r for update;
 if not found then return false; end if;
 select * into p from bl_agreement_private.pending_challenges x where x.id=c and x.scope_id=s and x.actor_id=a and x.revision=r for update;
 if not found or p.verified_at is not null or p.attempts>=5 or p.expires_at<=at_time then return false; end if;
 update bl_agreement_private.pending_challenges x set attempts=attempts+1 where x.id=c;
 if p.code_hmac is distinct from h then return false; end if;
 update bl_agreement_private.pending_challenges x set verified_at=at_time where x.id=c;
 insert into bl_agreement_private.verified_challenges(id,scope_id,actor_id,revision,purpose,verified_at,expires_at)
 values(c,s,a,r,'agreement-signing',at_time,at_time+interval '5 minutes');
 return true;
end
$f$;
revoke all on function public.bl_agreement_candidate_scope(text,text,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.bl_agreement_candidate_scope(text,text,text,uuid) to service_role;
revoke all on function public.bl_agreement_candidate_find(uuid) from public,anon,authenticated,service_role;
grant execute on function public.bl_agreement_candidate_find(uuid) to service_role;
revoke all on function public.bl_agreement_candidate_verification(uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.bl_agreement_candidate_verification(uuid,uuid,text) to service_role;
revoke all on function public.bl_agreement_candidate_challenge_start(uuid,uuid,text,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.bl_agreement_candidate_challenge_start(uuid,uuid,text,uuid,text) to service_role;
revoke all on function public.bl_agreement_candidate_challenge_verify(uuid,uuid,text,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.bl_agreement_candidate_challenge_verify(uuid,uuid,text,uuid,text) to service_role;
commit;
