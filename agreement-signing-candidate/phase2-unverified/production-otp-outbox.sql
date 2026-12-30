-- Production-capable candidate migration. DO NOT APPLY until approved; default disabled.
begin;
create table bl_agreement_private.production_readiness(
 tenant text primary key check(tenant='tuibile'),revision text not null check(revision='2bl-signing-production-v1-20261231'),enabled boolean not null default false
);
alter table bl_agreement_private.production_readiness enable row level security;
revoke all on bl_agreement_private.production_readiness from public,anon,authenticated,service_role;
insert into bl_agreement_private.production_readiness(tenant,revision,enabled) values('tuibile','2bl-signing-production-v1-20261231',false);
create function public.bl_agreement_candidate_production_readiness(p_tenant text,p_revision text) returns jsonb
language sql stable security definer set search_path='' as $f$
 select jsonb_build_object('tenant',r.tenant,'revision',r.revision,'ready',r.enabled)
 from bl_agreement_private.production_readiness r where r.tenant=p_tenant and r.revision=p_revision
$f$;
create table bl_agreement_private.otp_delivery_outbox(
 challenge_id uuid primary key references bl_agreement_private.pending_challenges(id),
 scope_id uuid not null,actor_id uuid not null,tenant text not null check(tenant='tuibile'),session_id text not null,revision text not null,
 envelope jsonb,expires_at timestamptz not null,
 state text not null default 'queued' check(state in ('queued','leased','retry','sent','dead')),
 lease_id uuid,lease_until timestamptz,next_attempt_at timestamptz not null default clock_timestamp(),attempts integer not null default 0 check(attempts between 0 and 5),
 created_at timestamptz not null default clock_timestamp(),completed_at timestamptz,
 check((state in ('sent','dead'))=(envelope is null)),
 check((state='leased')=(lease_id is not null and lease_until is not null))
);
alter table bl_agreement_private.otp_delivery_outbox enable row level security;
revoke all on bl_agreement_private.otp_delivery_outbox from public,anon,authenticated,service_role;
create index otp_outbox_ready on bl_agreement_private.otp_delivery_outbox(tenant,next_attempt_at,expires_at) where state in ('queued','leased','retry');

-- Existing issue limits and exact role/revision check remain authoritative, then durable delivery is inserted in the same transaction.
create function public.bl_agreement_candidate_challenge_start_queued(s uuid,a uuid,r text,c uuid,h text,p_tenant text,p_session text,p_envelope jsonb) returns boolean
language plpgsql security definer set search_path='' as $f$
declare exp timestamptz;
begin
 perform 1 from bl_agreement_private.production_readiness z where z.tenant=p_tenant and z.enabled for share;
 if not found or p_tenant is distinct from 'tuibile' or
 jsonb_typeof(p_envelope) is distinct from 'object' or (select count(*) from jsonb_object_keys(p_envelope))<>3 or
 coalesce(p_envelope->>'keyId','') !~ '^[A-Za-z0-9_-]{8,80}$' or coalesce(p_envelope->>'iv','') !~ '^[a-f0-9]{24}$' or
 length(coalesce(p_envelope->>'cipher','')) not between 24 and 8000 or coalesce(p_envelope->>'cipher','') !~ '^[A-Za-z0-9+/]+={0,2}$' then return false; end if;
 perform 1 from bl_agreement_private.signing_scopes x where x.id=s and x.tenant=p_tenant and x.session_id=p_session and x.signer_id=a and x.enabled and bl_agreement_private.effective_paper_reason(x) is null and x.document->>'revision'=r for update;
 if not found then return false; end if;
 if public.bl_agreement_candidate_challenge_start(s,a,r,c,h) is not true then return false; end if;
 select expires_at into strict exp from bl_agreement_private.pending_challenges x where x.id=c and x.scope_id=s and x.actor_id=a;
 insert into bl_agreement_private.otp_delivery_outbox(challenge_id,scope_id,actor_id,tenant,session_id,revision,envelope,expires_at) values(c,s,a,p_tenant,p_session,r,p_envelope,exp);
 return true;
end $f$;

create function public.bl_agreement_candidate_otp_mail_lease(p_tenant text,p_lease uuid) returns jsonb
language plpgsql security definer set search_path='' as $f$
declare at_time timestamptz:=clock_timestamp(); x bl_agreement_private.otp_delivery_outbox%rowtype;
begin
 perform 1 from bl_agreement_private.production_readiness z where z.tenant=p_tenant and z.enabled for share;
 if not found or p_tenant is distinct from 'tuibile' or p_lease is null then return null; end if;
 update bl_agreement_private.otp_delivery_outbox o set state='dead',envelope=null,lease_id=null,lease_until=null,completed_at=at_time where o.tenant=p_tenant and o.state in ('queued','leased','retry') and (o.expires_at<=at_time or (o.attempts>=5 and (o.lease_until is null or o.lease_until<=at_time)));
 select o.* into x from bl_agreement_private.otp_delivery_outbox o
 join bl_agreement_private.pending_challenges p on p.id=o.challenge_id and p.scope_id=o.scope_id and p.actor_id=o.actor_id
 join bl_agreement_private.signing_scopes s on s.id=o.scope_id and s.tenant=o.tenant and s.session_id=o.session_id and s.signer_id=o.actor_id and s.enabled and bl_agreement_private.effective_paper_reason(s) is null and s.document->>'revision'=o.revision
 where o.tenant=p_tenant and o.state in ('queued','leased','retry') and (o.state<>'leased' or o.lease_until<=at_time) and o.next_attempt_at<=at_time and o.attempts<5 and o.expires_at>at_time+interval '15 seconds' and p.verified_at is null
 order by o.next_attempt_at,o.created_at for update of o skip locked limit 1;
 if not found then return null; end if;
 update bl_agreement_private.otp_delivery_outbox o set state='leased',lease_id=p_lease,lease_until=at_time+interval '30 seconds',attempts=o.attempts+1 where o.challenge_id=x.challenge_id;
 return jsonb_build_object('tenant',x.tenant,'sessionId',x.session_id,'scopeId',x.scope_id,'actorId',x.actor_id,'revision',x.revision,'challengeId',x.challenge_id,'envelope',x.envelope,'expiresAt',x.expires_at,'leaseId',p_lease);
end $f$;
create function public.bl_agreement_candidate_otp_mail_finish(p_tenant text,p_challenge uuid,p_lease uuid,p_outcome text) returns boolean
language plpgsql security definer set search_path='' as $f$
declare x bl_agreement_private.otp_delivery_outbox%rowtype;at_time timestamptz:=clock_timestamp(); terminal boolean;
begin
 if p_tenant is distinct from 'tuibile' or p_outcome not in ('sent','retry','dead') then return false; end if;
 select o.* into x from bl_agreement_private.otp_delivery_outbox o where o.tenant=p_tenant and o.challenge_id=p_challenge and o.lease_id=p_lease and o.state='leased' and o.lease_until>at_time for update;
 if not found then return false; end if;
 terminal:=p_outcome in ('sent','dead') or x.attempts>=5 or x.expires_at<=at_time+interval '15 seconds';
 update bl_agreement_private.otp_delivery_outbox o set state=case when p_outcome='sent' then 'sent' when terminal then 'dead' else 'retry' end,envelope=case when terminal then null else o.envelope end,lease_id=null,lease_until=null,next_attempt_at=at_time+interval '20 seconds',completed_at=case when terminal then at_time else null end where o.challenge_id=p_challenge;
 return true;
end $f$;
revoke all on function public.bl_agreement_candidate_production_readiness(text,text),public.bl_agreement_candidate_challenge_start_queued(uuid,uuid,text,uuid,text,text,text,jsonb),public.bl_agreement_candidate_otp_mail_lease(text,uuid),public.bl_agreement_candidate_otp_mail_finish(text,uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.bl_agreement_candidate_production_readiness(text,text),public.bl_agreement_candidate_challenge_start_queued(uuid,uuid,text,uuid,text,text,text,jsonb),public.bl_agreement_candidate_otp_mail_lease(text,uuid),public.bl_agreement_candidate_otp_mail_finish(text,uuid,uuid,text) to service_role;
-- Lock readiness inside actual scope/proof insert transaction; stale Worker attestation cannot persist a proof after emergency disable.
create function bl_agreement_private.require_production_ready() returns trigger
language plpgsql security definer set search_path='' as $f$
declare t text;
begin
 if tg_table_name='signing_scopes' then t:=new.tenant;
 elsif tg_table_name='signed_proofs' then select s.tenant into t from bl_agreement_private.signing_scopes s where s.id=new.scope_id;
 else raise exception 'invalid readiness guard';end if;
 perform 1 from bl_agreement_private.production_readiness r where r.tenant=t and r.enabled for share;
 if not found then raise exception 'signature rollout not ready' using errcode='42501';end if;
 return new;
end $f$;
create trigger production_scope_ready before insert on bl_agreement_private.signing_scopes for each row execute function bl_agreement_private.require_production_ready();
create trigger production_proof_ready before insert on bl_agreement_private.signed_proofs for each row execute function bl_agreement_private.require_production_ready();
revoke all on function bl_agreement_private.require_production_ready() from public,anon,authenticated,service_role;
-- Production verify cannot use a challenge created outside the durable queue.
create function public.bl_agreement_candidate_challenge_verify_queued(s uuid,a uuid,r text,c uuid,h text,p_tenant text) returns boolean
language plpgsql security definer set search_path='' as $f$
begin
 perform 1 from bl_agreement_private.production_readiness z where z.tenant=p_tenant and z.enabled for share;
 if not found or not exists(select 1 from bl_agreement_private.otp_delivery_outbox o where o.challenge_id=c and o.scope_id=s and o.actor_id=a and o.tenant=p_tenant and o.revision=r) then return false;end if;
 return public.bl_agreement_candidate_challenge_verify(s,a,r,c,h);
end $f$;
revoke all on function public.bl_agreement_candidate_challenge_verify_queued(uuid,uuid,text,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.bl_agreement_candidate_challenge_verify_queued(uuid,uuid,text,uuid,text,text) to service_role;
revoke all on function public.bl_agreement_candidate_challenge_verify(uuid,uuid,text,uuid,text) from service_role;
-- Release only after confirmed production route uses durable queue.
revoke all on function public.bl_agreement_candidate_challenge_start(uuid,uuid,text,uuid,text) from service_role;
commit;
