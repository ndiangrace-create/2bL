-- Candidate-only exact one approved electronic proof export. Never expose broad proof list.
begin;
alter table bl_agreement_private.export_audit add column registration_id text,add column signer_role text,add column proof_id uuid;
create function public.bl_agreement_candidate_export_one(p_tenant text,p_session_id text,p_actor uuid,p_registration_id text,p_role text)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare v jsonb; proofid uuid;
begin
 if p_tenant is distinct from 'tuibile' or p_actor is null or p_session_id is null or p_session_id !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$'
 or p_registration_id is null or p_registration_id !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$'
 or p_role is null or p_role not in ('registrant','solo','duo-1','duo-2','talent','debut','photographer') then return null;end if;
 -- DB is service-only. Worker must freshly authorize exact tenant/session both before and after private call.
 perform 1 from bl_agreement_private.production_readiness r where r.tenant=p_tenant and r.enabled for share;
 if not found then return null;end if;
 select q.id,q.proof into proofid,v from bl_agreement_private.signed_proofs q join bl_agreement_private.signing_scopes s on s.id=q.scope_id
 where (s.tenant,s.session_id,s.registration_id,s.role)=(p_tenant,p_session_id,p_registration_id,p_role) and q.mode='electronic';
 insert into bl_agreement_private.export_audit(tenant,session_id,actor_id,returned_count,registration_id,signer_role,proof_id)
 values(p_tenant,p_session_id,p_actor,case when v is null then 0 else 1 end,p_registration_id,p_role,proofid);
 return v;
end $f$;
revoke all on function public.bl_agreement_candidate_export_one(text,text,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.bl_agreement_candidate_export_one(text,text,uuid,text,text) to service_role;
-- Only the unlaunched broad signature candidate API is withdrawn; unrelated live native and generic Excel exports untouched.
revoke all on function public.bl_agreement_candidate_export(text,text,uuid,integer,uuid,uuid[]) from service_role;
commit;
