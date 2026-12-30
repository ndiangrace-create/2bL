-- Staged opaque partner link: no raw token or contact details stored.
begin;
create table bl_agreement_private.signing_invites(
 id uuid primary key,scope_id uuid not null references bl_agreement_private.signing_scopes(id),
 token_hmac text not null unique check (token_hmac ~ '^[a-f0-9]{64}$'),
 issued_at timestamptz not null default clock_timestamp(),
 expires_at timestamptz not null, claimed_at timestamptz, revoked_at timestamptz,
 check(expires_at>issued_at and expires_at<=issued_at+interval '7 days')
);
alter table bl_agreement_private.signing_invites enable row level security;
revoke all on bl_agreement_private.signing_invites from public,anon,authenticated,service_role;
create index signing_invites_scope_idx on bl_agreement_private.signing_invites(scope_id);
create function public.bl_agreement_candidate_issue_invite(s uuid,a uuid,i uuid,h text)
returns boolean language plpgsql security definer set search_path='' as $f$
declare at_time timestamptz:=clock_timestamp();
begin
 perform 1 from bl_agreement_private.signing_scopes x where x.id=s and x.signer_id=a and x.enabled and x.paper_required_reason is null and x.role in ('duo-1','duo-2','talent','debut','photographer') for update;
 if not found or h !~ '^[a-f0-9]{64}$' then return false; end if;
 perform 1 from bl_agreement_private.signed_proofs p where p.scope_id=s; if found then return false; end if;
 perform 1 from bl_agreement_private.signing_invites q where q.scope_id=s and q.revoked_at is null and q.expires_at>at_time;
 if found then return false; end if;
 insert into bl_agreement_private.signing_invites(id,scope_id,token_hmac,issued_at,expires_at) values(i,s,h,at_time,at_time+interval '7 days');
 return true;
end
$f$;
create function public.bl_agreement_candidate_claim_invite(t text,a uuid,h text)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare q bl_agreement_private.signing_invites%rowtype; s bl_agreement_private.signing_scopes%rowtype;
begin
 select i.* into q from bl_agreement_private.signing_invites i join bl_agreement_private.signing_scopes x on x.id=i.scope_id
 where i.token_hmac=h and i.revoked_at is null and i.expires_at>clock_timestamp() and x.tenant=t and x.signer_id=a and x.enabled for update of i;
 if not found then return null; end if;
 select * into s from bl_agreement_private.signing_scopes where id=q.scope_id;
 -- Same authenticated signer can reopen until expiry; claim is NOT consent/signature.
 if q.claimed_at is null then update bl_agreement_private.signing_invites set claimed_at=clock_timestamp() where id=q.id; end if;
 return jsonb_build_object('registrationId',s.registration_id,'agreementSigningAvailable',true,'agreementSigningRole',s.role,'electronicAllowed',s.paper_required_reason is null,'requiresGuardian',coalesce(s.paper_required_reason='guardian',false),'paperRequiredReason',s.paper_required_reason);
end
$f$;
revoke all on function public.bl_agreement_candidate_issue_invite(uuid,uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.bl_agreement_candidate_issue_invite(uuid,uuid,uuid,text) to service_role;
revoke all on function public.bl_agreement_candidate_claim_invite(text,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.bl_agreement_candidate_claim_invite(text,uuid,text) to service_role;
commit;
