begin;
create table if not exists public.admin_retired_member_emails (
  tenant_id text not null,
  email text not null,
  member_id text not null,
  primary key (tenant_id, email)
);
alter table public.admin_retired_member_emails enable row level security;
revoke all on public.admin_retired_member_emails from public, anon, authenticated;
grant select,insert on public.admin_retired_member_emails to service_role;
drop policy if exists retired_member_service_select on public.admin_retired_member_emails;
create policy retired_member_service_select on public.admin_retired_member_emails for select to service_role using (true);
drop policy if exists retired_member_service_insert on public.admin_retired_member_emails;
create policy retired_member_service_insert on public.admin_retired_member_emails for insert to service_role with check (true);

create or replace function public.prevent_retired_member_email()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if old.email is not distinct from new.email and old.tenant_id is not distinct from new.tenant_id then return new; end if;
  end if;
  if exists (select 1 from public.admin_retired_member_emails x
    where x.tenant_id = new.tenant_id::text and x.email = pg_catalog.lower(pg_catalog.btrim(new.email))) then
    raise exception using errcode = '23514', message = 'retired_member_email';
  end if;
  return new;
end;
$$;
revoke all on function public.prevent_retired_member_email() from public, anon, authenticated;
grant execute on function public.prevent_retired_member_email() to service_role;
drop trigger if exists prevent_retired_member_email on public.members;
create trigger prevent_retired_member_email before insert or update of email,tenant_id on public.members
for each row execute function public.prevent_retired_member_email();
drop trigger if exists prevent_retired_member_email on public.registrations;
create trigger prevent_retired_member_email before insert or update of email,tenant_id on public.registrations
for each row execute function public.prevent_retired_member_email();

create or replace function public.admin_correct_member_email(p_tenant text, p_old text, p_new text, p_actor text, p_audit text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  target public.members%rowtype;
  n int;
  phone_digits text;
  stable_id text;
begin
  if p_tenant is distinct from 'tuibile' or nullif(p_actor, '') is null or nullif(p_audit, '') is null
     or p_old is null or p_new is null or p_old <> lower(btrim(p_old)) or p_new <> lower(btrim(p_new))
     or p_old = p_new or length(p_new) > 254 or p_new !~ '^[A-Za-z0-9.!#$&*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+[.][A-Za-z]{2,}$'
  then return jsonb_build_object('code','invalid'); end if;

  -- Serialize identity writes only for the duration of the short transaction.
  perform set_config('lock_timeout', '1200ms', true);
  lock table public.members, public.registrations, public.member_credit_ledger, public.member_notifications,
    public.consignment_products, public.consignment_registrations, public.member_invoice_profiles,
    public.registration_resolutions, public.session_manager_applications, public.session_orders in share row exclusive mode;

  select count(*) into n from public.members where tenant_id = p_tenant and lower(btrim(email)) = p_old;
  if n <> 1 then return jsonb_build_object('code','stale'); end if;
  select * into strict target from public.members where tenant_id = p_tenant and lower(btrim(email)) = p_old;
  stable_id := coalesce(nullif(btrim(target.member_id::text),''),'MB_EMAIL_'||p_audit);
  if exists (select 1 from public.members where tenant_id=p_tenant and member_id=stable_id and lower(btrim(email))<>p_old)
  then return jsonb_build_object('code','ambiguous'); end if;

  if exists(select 1 from public.members where tenant_id=p_tenant and (lower(btrim(email))=p_new or (lower(btrim(member_id::text))=p_new and member_id is distinct from target.member_id)))
     or exists(select 1 from public.registrations where tenant_id=p_tenant and (lower(btrim(email))=p_new or (lower(btrim(member_id::text))=p_new and member_id is distinct from target.member_id)))
     or exists(select 1 from public.member_credit_ledger where tenant_id=p_tenant and lower(btrim(member_email))=p_new)
     or exists(select 1 from public.member_notifications where tenant_id=p_tenant and lower(btrim(member_email))=p_new)
     or exists(select 1 from public.member_invoice_profiles where tenant_id=p_tenant and lower(btrim(member_email))=p_new)
     or exists(select 1 from public.consignment_products where tenant_id=p_tenant and lower(btrim(member_email))=p_new)
     or exists(select 1 from public.consignment_registrations where tenant_id=p_tenant and lower(btrim(member_email))=p_new)
     or exists(select 1 from public.registration_resolutions where tenant_id=p_tenant and lower(btrim(member_email))=p_new)
     or exists(select 1 from public.session_manager_applications where tenant_id=p_tenant and lower(btrim(member_email))=p_new)
     or exists(select 1 from public.session_orders where tenant_id=p_tenant and lower(btrim(member_email))=p_new)
     or exists(select 1 from public.admin_retired_member_emails where tenant_id=p_tenant and email=p_new)
  then return jsonb_build_object('code','conflict'); end if;

  phone_digits := regexp_replace(coalesce(target.phone,''),'[^0-9]','','g');
  if phone_digits ~ '^886[0-9]{9,}$' then phone_digits := '0'||substr(phone_digits,4);
  elsif phone_digits ~ '^9[0-9]{8}$' then phone_digits := '0'||phone_digits; end if;

  -- Trust a stable matching member ID; only attach legacy rows when their phone
  -- also agrees. An unrelated stable ID with this address must never move.
  if exists (
    select 1 from public.registrations r
    cross join lateral (select regexp_replace(coalesce(r.phone,''),'[^0-9]','','g') d) digits
    where r.tenant_id=p_tenant and lower(btrim(r.email))=p_old
      and (target.member_id is null or r.member_id is distinct from target.member_id)
      and (coalesce(btrim(r.member_id::text),'') not in ('',p_old)
           or phone_digits='' or phone_digits <> case
              when digits.d ~ '^886[0-9]{9,}$' then '0'||substr(digits.d,4)
              when digits.d ~ '^9[0-9]{8}$' then '0'||digits.d else digits.d end)
  ) then return jsonb_build_object('code','ambiguous'); end if;

  if exists(select 1 from public.session_orders where tenant_id=p_tenant and lower(btrim(member_email))=p_old and member_id is distinct from stable_id)
     or exists(select 1 from public.session_manager_applications where tenant_id=p_tenant and lower(btrim(member_email))=p_old and member_id is distinct from stable_id)
     or exists(select 1 from (
       select registration_id,tenant_id from public.consignment_products where tenant_id=p_tenant and lower(btrim(member_email))=p_old
       union all select registration_id,tenant_id from public.consignment_registrations where tenant_id=p_tenant and lower(btrim(member_email))=p_old
       union all select source_registration_id,tenant_id from public.registration_resolutions where tenant_id=p_tenant and lower(btrim(member_email))=p_old
     ) linked where not exists (select 1 from public.registrations r where r.tenant_id=linked.tenant_id and r.id=linked.registration_id
       and (lower(btrim(r.email))=p_old or r.member_id=stable_id)))
  then return jsonb_build_object('code','ambiguous'); end if;

  update public.members set email=p_new,member_id=stable_id,updated_at=now() where tenant_id=p_tenant and lower(btrim(email))=p_old;
  update public.registrations set email=p_new,member_id=stable_id
    where tenant_id=p_tenant and lower(btrim(email))=p_old;
  get diagnostics n=row_count;
  update public.member_credit_ledger set member_email=p_new where tenant_id=p_tenant and lower(btrim(member_email))=p_old;
  update public.member_notifications set member_email=p_new where tenant_id=p_tenant and lower(btrim(member_email))=p_old;
  update public.consignment_products set member_email=p_new where tenant_id=p_tenant and lower(btrim(member_email))=p_old;
  update public.consignment_registrations set member_email=p_new where tenant_id=p_tenant and lower(btrim(member_email))=p_old;
  update public.member_invoice_profiles set member_email=p_new where tenant_id=p_tenant and lower(btrim(member_email))=p_old;
  update public.registration_resolutions set member_email=p_new where tenant_id=p_tenant and lower(btrim(member_email))=p_old;
  update public.session_manager_applications set member_email=p_new where tenant_id=p_tenant and member_id=stable_id and lower(btrim(member_email))=p_old;
  update public.session_orders set member_email=p_new where tenant_id=p_tenant and member_id=stable_id and lower(btrim(member_email))=p_old;
  insert into public.audit_logs(id,tenant_id,actor_email,actor_role,action,target_table,target_id,before_json,after_json,meta_json,created_at)
  values(p_audit,p_tenant,p_actor,'platform_super_admin','admin_member_email_corrected','members',p_new,
    jsonb_build_object('email',p_old),jsonb_build_object('email',p_new),jsonb_build_object('registration_count',n),now());
  insert into public.admin_retired_member_emails(tenant_id,email,member_id) values(p_tenant,p_old,stable_id);
  return jsonb_build_object('code','ok','email',p_new,'registrationCount',n);
end;
$$;
revoke all on function public.admin_correct_member_email(text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.admin_correct_member_email(text,text,text,text,text) to service_role;
commit;
