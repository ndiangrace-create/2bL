-- Staged durable encrypted delivery queue. Synthetic-only until provider review.
begin;
create table bl_agreement_private.signing_invite_outbox (
 invite_id uuid primary key references bl_agreement_private.signing_invites(id),
 scope_id uuid not null unique references bl_agreement_private.signing_scopes(id),
 tenant text not null, session_id text not null, signer_id uuid not null,
 role text not null check(role in ('duo-1','duo-2','talent','debut','photographer')),
 revision text not null check(revision ~ '^[a-f0-9]{64}$'),
 envelope jsonb check(envelope is null or (jsonb_typeof(envelope)='object' and envelope?&array['keyId','iv','cipher'] and
  (envelope-array['keyId','iv','cipher'])='{}'::jsonb and length(envelope::text)<12000)),
 status text not null default 'pending' check(status in ('pending','leased','sent','dead','expired')),
 attempts int not null default 0 check(attempts between 0 and 8),
 next_at timestamptz not null default clock_timestamp(), lease_id uuid, lease_until timestamptz,
 created_at timestamptz not null default clock_timestamp(), completed_at timestamptz,
 check((status='leased' and lease_id is not null and lease_until is not null) or
   (status<>'leased' and lease_id is null and lease_until is null)),
 check((status in ('pending','leased') and envelope is not null and completed_at is null) or
   (status in ('sent','dead','expired') and envelope is null and completed_at is not null))
);
alter table bl_agreement_private.signing_invite_outbox enable row level security;
revoke all on bl_agreement_private.signing_invite_outbox from public,anon,authenticated,service_role;
create index signing_outbox_ready on bl_agreement_private.signing_invite_outbox(tenant,session_id,next_at)
 where status in ('pending','leased');

-- Invites are only staged by the authoritative receipt transaction, not independently by clients.
create function bl_agreement_private.queue_invite(d jsonb) returns boolean
language plpgsql security definer set search_path='' as $f$
declare sc bl_agreement_private.signing_scopes%rowtype;
begin
 select * into sc from bl_agreement_private.signing_scopes x where x.id=(d->>'scopeId')::uuid and x.enabled for update;
 if not found or sc.tenant is distinct from d->>'tenant' or sc.session_id is distinct from d->>'sessionId'
   or sc.signer_id is distinct from (d->>'signerId')::uuid or sc.role is distinct from d->>'role'
   or sc.role not in ('duo-1','duo-2','talent','debut','photographer') or sc.paper_required_reason is not null or sc.document->>'revision' is distinct from d->>'revision'
   or jsonb_typeof(d->'envelope') is distinct from 'object' then return false;end if;
 if not public.bl_agreement_candidate_issue_invite(sc.id,sc.signer_id,(d->>'inviteId')::uuid,d->>'tokenHmac') then return false;end if;
 insert into bl_agreement_private.signing_invite_outbox(invite_id,scope_id,tenant,session_id,signer_id,role,revision,envelope)
 values((d->>'inviteId')::uuid,sc.id,sc.tenant,sc.session_id,sc.signer_id,sc.role,sc.document->>'revision',d->'envelope');
 return true;
end $f$;
revoke all on function bl_agreement_private.queue_invite(jsonb) from public,anon,authenticated,service_role;

-- Calls existing transactional receipt wrapper; invitation is committed with scopes or everything rolls back.
create function public.bl_agreement_candidate_coser_receive_with_mail(t text,s text,m text,req uuid,h text,entries jsonb,plans jsonb,deliveries jsonb)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare saved jsonb; rid text; n int; d jsonb;
begin
 if jsonb_typeof(deliveries) is distinct from 'array' or jsonb_array_length(deliveries)>1 then
  raise exception 'Invalid invitation plan' using errcode='23514';end if;
 saved:=public.bl_agreement_candidate_coser_receive(t,s,m,req,h,entries,plans);
 if not coalesce((saved->>'ok')::boolean,false) or coalesce((saved->>'replayed')::boolean,false) then return saved;end if;
 rid:=saved->>'receipt';
 select count(*) into n from bl_agreement_private.signing_scopes x where x.tenant=t and x.session_id=s and x.registration_id=rid and x.role in ('duo-1','duo-2');
 if (n=2 and jsonb_array_length(deliveries)<>1) or (n=0 and jsonb_array_length(deliveries)<>0) then
  raise exception 'Duo invitation and signer scopes must commit together' using errcode='23514';end if;
 for d in select value from jsonb_array_elements(deliveries) loop
  if d->>'tenant' is distinct from t or d->>'sessionId' is distinct from s or not exists(
    select 1 from bl_agreement_private.signing_scopes x where x.id=(d->>'scopeId')::uuid and x.tenant=t and x.session_id=s and x.registration_id=rid)
   or not bl_agreement_private.queue_invite(d) then raise exception 'Invalid receipt invitation scope' using errcode='23514';end if;
 end loop;
 return saved;
end $f$;

-- Lease one exact-tenant queue job, never its plaintext. Expired leases retry with stable invite ID.
create function public.bl_agreement_candidate_invite_mail_lease(t text,s text,l uuid)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare job bl_agreement_private.signing_invite_outbox%rowtype; stamp timestamptz:=clock_timestamp();
begin
 update bl_agreement_private.signing_invite_outbox o set status='expired',envelope=null,completed_at=stamp,lease_id=null,lease_until=null
 from bl_agreement_private.signing_invites i where i.id=o.invite_id and o.tenant=t and o.session_id=s
  and o.status in ('pending','leased') and (o.status='pending' or o.lease_until<=stamp)
  and (i.expires_at<=stamp or i.revoked_at is not null or exists(select 1 from bl_agreement_private.signed_proofs p where p.scope_id=o.scope_id) or not exists(select 1 from bl_agreement_private.signing_scopes sc where sc.id=o.scope_id and sc.enabled));
 update bl_agreement_private.signing_invite_outbox o set status='dead',envelope=null,completed_at=stamp,lease_id=null,lease_until=null
 where o.tenant=t and o.session_id=s and o.status in ('pending','leased') and (o.attempts>=8 or o.created_at<=stamp-interval '20 hours')
  and (o.status='pending' or o.lease_until<=stamp);
 select o.* into job from bl_agreement_private.signing_invite_outbox o join bl_agreement_private.signing_invites i on i.id=o.invite_id
 where o.tenant=t and o.session_id=s and o.attempts<8 and o.created_at>stamp-interval '20 hours' and i.expires_at>stamp and i.revoked_at is null
   and not exists(select 1 from bl_agreement_private.signed_proofs p where p.scope_id=o.scope_id)
   and exists(select 1 from bl_agreement_private.signing_scopes sc where sc.id=o.scope_id and sc.enabled)
   and ((o.status='pending' and o.next_at<=stamp) or(o.status='leased' and o.lease_until<=stamp))
 order by o.next_at,o.invite_id for update of o skip locked limit 1;
 if not found then return null;end if;
 update bl_agreement_private.signing_invite_outbox o set status='leased',attempts=o.attempts+1,lease_id=l,lease_until=stamp+interval '5 minutes'
 where o.invite_id=job.invite_id;
 return jsonb_build_object('inviteId',job.invite_id,'scopeId',job.scope_id,'signerId',job.signer_id,'tenant',job.tenant,
 'sessionId',job.session_id,'role',job.role,'revision',job.revision,'envelope',job.envelope,'leaseId',l,'attempt',job.attempts+1);
end $f$;
create function public.bl_agreement_candidate_invite_mail_finish(t text,s text,i uuid,l uuid,outcome text)
returns boolean language plpgsql security definer set search_path='' as $f$
declare job bl_agreement_private.signing_invite_outbox%rowtype; stamp timestamptz:=clock_timestamp();
begin
 if outcome not in ('sent','retry','dead') then return false;end if;
 select * into job from bl_agreement_private.signing_invite_outbox o where o.invite_id=i and o.tenant=t and o.session_id=s and o.status='leased' and o.lease_id=l for update;
 if not found then return false;end if;
 if outcome='sent' or outcome='dead' or job.attempts>=8 then
  update bl_agreement_private.signing_invite_outbox o set status=case when outcome='sent' then 'sent' else 'dead' end,
   completed_at=stamp,envelope=null,lease_id=null,lease_until=null where o.invite_id=i;
 else
  update bl_agreement_private.signing_invite_outbox o set status='pending',next_at=stamp+make_interval(mins=>least(120,2^job.attempts)::int),
   lease_id=null,lease_until=null where o.invite_id=i;
 end if;
 return true;
end $f$;
revoke all on function public.bl_agreement_candidate_coser_receive_with_mail(text,text,text,uuid,text,jsonb,jsonb,jsonb),
 public.bl_agreement_candidate_invite_mail_lease(text,text,uuid),public.bl_agreement_candidate_invite_mail_finish(text,text,uuid,uuid,text)
 from public,anon,authenticated,service_role;
grant execute on function public.bl_agreement_candidate_coser_receive_with_mail(text,text,text,uuid,text,jsonb,jsonb,jsonb),
 public.bl_agreement_candidate_invite_mail_lease(text,text,uuid),public.bl_agreement_candidate_invite_mail_finish(text,text,uuid,uuid,text)
 to service_role;
commit;
