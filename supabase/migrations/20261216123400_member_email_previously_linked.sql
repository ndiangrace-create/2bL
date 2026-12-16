begin;
-- Platform superadmin is verified in the Worker. This RPC is callable only by our server.
create or replace function public.admin_relink_one_registration(
 p_tenant text,p_old text,p_new text,p_expected text,p_actor text,p_audit text
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare s public.members%rowtype; d public.members%rowtype; r public.registrations%rowtype; moved public.registrations%rowtype; p text; n integer;
begin
 if p_tenant is distinct from 'tuibile' or nullif(p_actor,'') is null or nullif(p_audit,'') is null
    or p_old is null or p_new is null or p_old=p_new or p_old<>lower(trim(p_old)) or p_new<>lower(trim(p_new))
    or length(p_new)>254 or p_new !~ '^[^ @]+@[A-Za-z0-9.-]+[.][A-Za-z]{2,}$' then return jsonb_build_object('code','invalid');end if;
 if p_expected is not null then
   perform set_config('lock_timeout','1200ms',true);
   lock table public.members,public.registrations,public.consignment_products,public.consignment_registrations,public.registration_resolutions,public.member_credit_ledger,public.session_orders in share row exclusive mode;
   -- A repeated click or lost response never moves a second registration.
   if exists(select 1 from public.audit_logs a join public.registrations g on g.tenant_id=a.tenant_id and g.id=a.target_id
     join public.members m on m.tenant_id=g.tenant_id and m.member_id=g.member_id and lower(trim(g.email))=lower(trim(m.email))
     where a.tenant_id=p_tenant and a.action='admin_registration_relinked' and a.target_id=p_expected and a.actor_email=p_actor and a.meta_json->>'source'='admin_member_edit'
        and a.before_json->>'email'=p_old and a.after_json->>'email'=p_new and lower(trim(m.email))=p_new) then
     return jsonb_build_object('code','ok','registrationId',p_expected);
   end if;
 end if;
 select count(*) into n from public.members where tenant_id=p_tenant and lower(trim(email)) in (p_old,p_new);
 if n<>2 or (select count(*) from public.members where tenant_id=p_tenant and lower(trim(email))=p_old)<>1 then
    return jsonb_build_object('code','not_eligible');
 end if;
 select * into s from public.members where tenant_id=p_tenant and lower(trim(email))=p_old;
 select * into d from public.members where tenant_id=p_tenant and lower(trim(email))=p_new;
 if coalesce(trim(s.member_id::text),'') in ('',p_old) or coalesce(trim(d.member_id::text),'') in ('',p_new)
    or s.member_id=d.member_id or position('@' in s.member_id::text)>0 or position('@' in d.member_id::text)>0 then return jsonb_build_object('code','not_eligible'); end if;
 p:=regexp_replace(coalesce(s.phone,''),'[^0-9]','','g');
 if p!~'^09[0-9]{8}$' or p<>regexp_replace(coalesce(d.phone,''),'[^0-9]','','g') then
    return jsonb_build_object('code','not_eligible');
 end if;
 -- An existing audit plus a live, exact ID binding means the job already ran.
 -- This is a read-only result, even after review/payment has advanced.
 SELECT g.* INTO r FROM public.registrations g
 WHERE g.tenant_id=p_tenant AND g.member_id=d.member_id AND lower(trim(g.email))=p_new
   AND NOT EXISTS (
     SELECT 1 FROM public.registrations pending
     WHERE pending.tenant_id=p_tenant AND (pending.member_id=s.member_id OR lower(trim(pending.email))=p_old)
   )
   AND EXISTS (
     SELECT 1 FROM public.audit_logs a WHERE a.tenant_id=p_tenant AND a.target_table='registrations' AND a.target_id=g.id
       AND a.action='admin_registration_relinked' AND a.actor_role='platform_super_admin'
       AND a.before_json->>'member_id'=s.member_id::text AND a.after_json->>'member_id'=d.member_id::text
       AND ((a.meta_json->>'source'='admin_member_edit' AND a.before_json->>'email'=p_old AND a.after_json->>'email'=p_new)
         OR (a.meta_json->>'scope'='one_registration_only' AND a.meta_json->>'reason'='owner_confirmed_same_person_2026_12_16'
           AND a.meta_json->>'session_id'=to_jsonb(g)->>'session_id'))
   )
 ORDER BY g.id LIMIT 1;
 IF FOUND THEN
   IF p_expected IS NULL THEN RETURN jsonb_build_object('code','relink_available','registrationId',r.id,'reviewStatus','已接回','paymentStatus',to_jsonb(r)->>'payment_status'); END IF;
   IF p_expected=r.id THEN RETURN jsonb_build_object('code','ok','registrationId',r.id); END IF;
   RETURN jsonb_build_object('code','stale');
 END IF;
 if coalesce(nullif(trim(to_jsonb(d)->>'name'),''),nullif(trim(to_jsonb(d)->>'display_name'),''),'')<>''
    or coalesce(nullif(trim(to_jsonb(d)->>'brand_name'),''),nullif(trim(to_jsonb(d)->>'brand'),''),'')<>''
    or exists(select 1 from public.registrations g where g.tenant_id=p_tenant and (g.member_id=d.member_id or lower(trim(g.email))=p_new))
    or exists(select 1 from public.session_orders o where o.tenant_id=p_tenant and (o.member_id=d.member_id or lower(trim(o.member_email))=p_new))
    or exists(select 1 from public.member_credit_ledger l where l.tenant_id=p_tenant and lower(trim(l.member_email)) in (p_old,p_new)) then
   return jsonb_build_object('code','not_eligible');
 end if;
 select count(*) into n from public.registrations g where g.tenant_id=p_tenant and (g.member_id=s.member_id or lower(trim(g.email))=p_old);
 if n<>1 then return jsonb_build_object('code','not_eligible');end if;
 select * into r from public.registrations g where g.tenant_id=p_tenant and g.member_id=s.member_id and lower(trim(g.email))=p_old;
 if not found or p<>regexp_replace(coalesce(r.phone,''),'[^0-9]','','g')
    or to_jsonb(r)->>'status' is distinct from '待審核' or to_jsonb(r)->>'payment_status' is distinct from '未繳費'
    or exists(select 1 from public.consignment_registrations x where x.tenant_id=p_tenant and x.registration_id=r.id)
    or exists(select 1 from public.consignment_products x where x.tenant_id=p_tenant and x.registration_id=r.id)
    or exists(select 1 from public.registration_resolutions x where x.tenant_id=p_tenant and x.source_registration_id=r.id)
    or exists(select 1 from public.session_orders o where o.tenant_id=p_tenant and (o.member_id=s.member_id or lower(trim(o.member_email))=p_old)) then
  return jsonb_build_object('code','not_eligible');
 end if;
 if p_expected is null then return jsonb_build_object('code','relink_available','registrationId',r.id,'reviewStatus','待審核','paymentStatus','未繳費');end if;
 if p_expected is distinct from r.id then return jsonb_build_object('code','stale'); end if;
 update public.registrations g set email=p_new,member_id=d.member_id where g.tenant_id=p_tenant and g.id=r.id and g.member_id=s.member_id and g.email=r.email returning * into moved;
 if not found then return jsonb_build_object('code','stale');end if;
 -- Prove that a trigger did not change another column, except timestamp.
 if (to_jsonb(r)-'email'-'member_id'-'updated_at') is distinct from (to_jsonb(moved)-'email'-'member_id'-'updated_at') then
   raise exception 'relink_changed_unrelated_registration_fields';
 end if;
 insert into public.audit_logs(id,tenant_id,actor_email,actor_role,action,target_table,target_id,before_json,after_json,meta_json,created_at)
 values(p_audit,p_tenant,p_actor,'platform_super_admin','admin_registration_relinked','registrations',r.id,
 jsonb_build_object('email',p_old,'member_id',s.member_id),jsonb_build_object('email',p_new,'member_id',d.member_id),jsonb_build_object('source','admin_member_edit'),now());
 return jsonb_build_object('code','ok','registrationId',r.id);
end;
$$;
revoke all on function public.admin_relink_one_registration(text,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.admin_relink_one_registration(text,text,text,text,text,text) to service_role;
commit;
