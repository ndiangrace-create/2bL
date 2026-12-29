begin;
create or replace function public.admin_safe_member_cleanup_v1(
p_tenant text,p_target text,p_keep text,p_expected text,p_confirm text,p_actor text,p_audit text
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 changed boolean := p_confirm is not null;
 d public.members%rowtype;
 k public.members%rowtype;
 demail text := lower(btrim(p_target));
 kemail text := lower(btrim(p_keep));
 dphone text; kphone text;
 dreasons text[] := array[]::text[]; kreasons text[] := array[]::text[];
 pair_count int;
 result jsonb;
begin
 if p_tenant is distinct from 'tuibile' or p_actor is null or p_audit is null
 or length(demail)>254 or length(kemail)>254 or demail is null or kemail is null
 or demail !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' or kemail !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
 or demail=kemail or (changed and (lower(btrim(p_confirm)) is distinct from demail or p_expected is null)) then
  return jsonb_build_object('code','invalid');
 end if;
 if changed then
   lock table public.admin_retired_member_emails, public.consignment_products, public.consignment_registrations, public.coser_native_photo, public.coser_receipt, public.groupbuy_managers, public.groupbuy_promoter_permissions, public.groupbuy_session_owners, public.invoices, public.member_credit_ledger, public.member_invoice_profiles, public.members, public.payments, public.platform_staff, public.registration_resolutions, public.registrations, public.session_manager_applications, public.session_orders, public.session_promoter_payout_profiles, public.session_promoter_payout_requests, public.staff, public.staff_session_permissions in share row exclusive mode nowait;
 end if;
 select count(*) into pair_count from public.members where tenant_id=p_tenant and lower(btrim(email)) in (demail,kemail);
 if pair_count<>2 then return jsonb_build_object('code','stale'); end if;
 select * into strict d from public.members where tenant_id=p_tenant and lower(btrim(email))=demail;
 select * into strict k from public.members where tenant_id=p_tenant and lower(btrim(email))=kemail;
 if changed and (d.updated_at::text is distinct from p_expected) then return jsonb_build_object('code','stale'); end if;
 select regexp_replace(regexp_replace(coalesce(d.phone,''),'[^0-9]','','g'),'^886(9[0-9]{8})$','0\1'),
        regexp_replace(regexp_replace(coalesce(k.phone,''),'[^0-9]','','g'),'^886(9[0-9]{8})$','0\1')
 into dphone,kphone;
 if dphone !~ '^09[0-9]{8}$' or dphone is distinct from kphone
 or nullif(lower(btrim(d.name)),'') is null or lower(btrim(d.name)) is distinct from lower(btrim(k.name))
 or nullif(lower(btrim(coalesce(nullif(d.brand_name,''),d.brand))),'') is null
 or lower(btrim(coalesce(nullif(d.brand_name,''),d.brand))) is distinct from lower(btrim(coalesce(nullif(k.brand_name,''),k.brand))) then
   dreasons:=array_append(dreasons,'手機、姓名或品牌不一致');
 end if;
 if nullif(btrim(d.member_id::text),'') is null or d.member_id is not distinct from k.member_id or d.updated_at is null
 or exists(select 1 from public.members x where x.tenant_id=p_tenant and x.member_id=d.member_id and lower(btrim(x.email))<>demail)
 then dreasons:=array_append(dreasons,'會員識別不明確'); end if;
 if nullif(btrim(d.google_sub),'') is not null then dreasons:=array_append(dreasons,'已綁定 Google'); end if;
 if exists(select 1 from public.admin_retired_member_emails x where x.tenant_id=p_tenant and x.email=demail) then dreasons:=array_append(dreasons,'Email 已註記停用'); end if;
  if exists(select 1 from public.registrations x where x.tenant_id=p_tenant and (lower(btrim(x.email::text))=demail or lower(btrim(x.member_id::text)) in (demail,coalesce(nullif(lower(btrim(d.member_id::text)),''),demail)))) then dreasons:=array_append(dreasons,'報名'); end if;
  if exists(select 1 from public.payments x where x.tenant_id=p_tenant and (lower(btrim(x.email::text))=demail)) then dreasons:=array_append(dreasons,'付款'); end if;
  if exists(select 1 from public.invoices x where x.tenant_id=p_tenant and (lower(btrim(x.email::text))=demail)) then dreasons:=array_append(dreasons,'發票'); end if;
  if exists(select 1 from public.member_credit_ledger x where x.tenant_id=p_tenant and (lower(btrim(x.member_email::text))=demail)) then dreasons:=array_append(dreasons,'活動金'); end if;
  if exists(select 1 from public.session_orders x where x.tenant_id=p_tenant and (lower(btrim(x.member_email::text))=demail or lower(btrim(x.member_id::text)) in (demail,coalesce(nullif(lower(btrim(d.member_id::text)),''),demail)) or lower(btrim(x.promoter_member_id::text)) in (demail,coalesce(nullif(lower(btrim(d.member_id::text)),''),demail)) or lower(btrim(x.collection_owner_member_id::text)) in (demail,coalesce(nullif(lower(btrim(d.member_id::text)),''),demail)))) then dreasons:=array_append(dreasons,'訂單'); end if;
  if exists(select 1 from public.consignment_products x where x.tenant_id=p_tenant and (lower(btrim(x.member_email::text))=demail)) then dreasons:=array_append(dreasons,'寄賣'); end if;
  if exists(select 1 from public.consignment_registrations x where x.tenant_id=p_tenant and (lower(btrim(x.member_email::text))=demail)) then dreasons:=array_append(dreasons,'寄賣'); end if;
  if exists(select 1 from public.registration_resolutions x where x.tenant_id=p_tenant and (lower(btrim(x.member_email::text))=demail)) then dreasons:=array_append(dreasons,'報名異動'); end if;
  if exists(select 1 from public.member_invoice_profiles x where x.tenant_id=p_tenant and (lower(btrim(x.member_email::text))=demail)) then dreasons:=array_append(dreasons,'發票資料'); end if;
  if exists(select 1 from public.session_manager_applications x where x.tenant_id=p_tenant and (lower(btrim(x.member_email::text))=demail or lower(btrim(x.member_id::text)) in (demail,coalesce(nullif(lower(btrim(d.member_id::text)),''),demail)))) then dreasons:=array_append(dreasons,'營運申請'); end if;
  if exists(select 1 from public.groupbuy_managers x where x.tenant_id=p_tenant and (lower(btrim(x.member_id::text)) in (demail,coalesce(nullif(lower(btrim(d.member_id::text)),''),demail)))) then dreasons:=array_append(dreasons,'團購權限'); end if;
  if exists(select 1 from public.groupbuy_promoter_permissions x where x.tenant_id=p_tenant and (lower(btrim(x.member_id::text)) in (demail,coalesce(nullif(lower(btrim(d.member_id::text)),''),demail)))) then dreasons:=array_append(dreasons,'團購權限'); end if;
  if exists(select 1 from public.groupbuy_session_owners x where x.tenant_id=p_tenant and (lower(btrim(x.supplier_member_id::text)) in (demail,coalesce(nullif(lower(btrim(d.member_id::text)),''),demail)))) then dreasons:=array_append(dreasons,'團購權限'); end if;
  if exists(select 1 from public.session_promoter_payout_profiles x where x.tenant_id=p_tenant and (lower(btrim(x.promoter_member_id::text)) in (demail,coalesce(nullif(lower(btrim(d.member_id::text)),''),demail)))) then dreasons:=array_append(dreasons,'請款資料'); end if;
  if exists(select 1 from public.session_promoter_payout_requests x where x.tenant_id=p_tenant and (lower(btrim(x.promoter_member_id::text)) in (demail,coalesce(nullif(lower(btrim(d.member_id::text)),''),demail)))) then dreasons:=array_append(dreasons,'請款紀錄'); end if;
  if exists(select 1 from public.coser_receipt x where x.tenant_id=p_tenant and (lower(btrim(x.member_id::text)) in (demail,coalesce(nullif(lower(btrim(d.member_id::text)),''),demail)))) then dreasons:=array_append(dreasons,'幻日祭報名'); end if;
  if exists(select 1 from public.coser_native_photo x where x.tenant_id=p_tenant and (lower(btrim(x.member_id::text)) in (demail,coalesce(nullif(lower(btrim(d.member_id::text)),''),demail)))) then dreasons:=array_append(dreasons,'官方攝影資料'); end if;
  if exists(select 1 from public.staff x where x.tenant_id=p_tenant and (lower(btrim(x.email::text))=demail)) then dreasons:=array_append(dreasons,'管理權限'); end if;
  if exists(select 1 from public.staff_session_permissions x where x.tenant_id=p_tenant and (lower(btrim(x.staff_email::text))=demail)) then dreasons:=array_append(dreasons,'管理權限'); end if;
  if exists(select 1 from public.platform_staff x where (lower(btrim(x.email::text))=demail)) then dreasons:=array_append(dreasons,'平台管理權限'); end if;
  if exists(select 1 from public.registrations x where x.tenant_id=p_tenant and (lower(btrim(x.email::text))=kemail or lower(btrim(x.member_id::text)) in (kemail,coalesce(nullif(lower(btrim(k.member_id::text)),''),kemail)))) then kreasons:=array_append(kreasons,'報名'); end if;
  if exists(select 1 from public.payments x where x.tenant_id=p_tenant and (lower(btrim(x.email::text))=kemail)) then kreasons:=array_append(kreasons,'付款'); end if;
  if exists(select 1 from public.invoices x where x.tenant_id=p_tenant and (lower(btrim(x.email::text))=kemail)) then kreasons:=array_append(kreasons,'發票'); end if;
  if exists(select 1 from public.member_credit_ledger x where x.tenant_id=p_tenant and (lower(btrim(x.member_email::text))=kemail)) then kreasons:=array_append(kreasons,'活動金'); end if;
  if exists(select 1 from public.session_orders x where x.tenant_id=p_tenant and (lower(btrim(x.member_email::text))=kemail or lower(btrim(x.member_id::text)) in (kemail,coalesce(nullif(lower(btrim(k.member_id::text)),''),kemail)) or lower(btrim(x.promoter_member_id::text)) in (kemail,coalesce(nullif(lower(btrim(k.member_id::text)),''),kemail)) or lower(btrim(x.collection_owner_member_id::text)) in (kemail,coalesce(nullif(lower(btrim(k.member_id::text)),''),kemail)))) then kreasons:=array_append(kreasons,'訂單'); end if;
  if exists(select 1 from public.consignment_products x where x.tenant_id=p_tenant and (lower(btrim(x.member_email::text))=kemail)) then kreasons:=array_append(kreasons,'寄賣'); end if;
  if exists(select 1 from public.consignment_registrations x where x.tenant_id=p_tenant and (lower(btrim(x.member_email::text))=kemail)) then kreasons:=array_append(kreasons,'寄賣'); end if;
  if exists(select 1 from public.registration_resolutions x where x.tenant_id=p_tenant and (lower(btrim(x.member_email::text))=kemail)) then kreasons:=array_append(kreasons,'報名異動'); end if;
  if exists(select 1 from public.member_invoice_profiles x where x.tenant_id=p_tenant and (lower(btrim(x.member_email::text))=kemail)) then kreasons:=array_append(kreasons,'發票資料'); end if;
  if exists(select 1 from public.session_manager_applications x where x.tenant_id=p_tenant and (lower(btrim(x.member_email::text))=kemail or lower(btrim(x.member_id::text)) in (kemail,coalesce(nullif(lower(btrim(k.member_id::text)),''),kemail)))) then kreasons:=array_append(kreasons,'營運申請'); end if;
  if exists(select 1 from public.groupbuy_managers x where x.tenant_id=p_tenant and (lower(btrim(x.member_id::text)) in (kemail,coalesce(nullif(lower(btrim(k.member_id::text)),''),kemail)))) then kreasons:=array_append(kreasons,'團購權限'); end if;
  if exists(select 1 from public.groupbuy_promoter_permissions x where x.tenant_id=p_tenant and (lower(btrim(x.member_id::text)) in (kemail,coalesce(nullif(lower(btrim(k.member_id::text)),''),kemail)))) then kreasons:=array_append(kreasons,'團購權限'); end if;
  if exists(select 1 from public.groupbuy_session_owners x where x.tenant_id=p_tenant and (lower(btrim(x.supplier_member_id::text)) in (kemail,coalesce(nullif(lower(btrim(k.member_id::text)),''),kemail)))) then kreasons:=array_append(kreasons,'團購權限'); end if;
  if exists(select 1 from public.session_promoter_payout_profiles x where x.tenant_id=p_tenant and (lower(btrim(x.promoter_member_id::text)) in (kemail,coalesce(nullif(lower(btrim(k.member_id::text)),''),kemail)))) then kreasons:=array_append(kreasons,'請款資料'); end if;
  if exists(select 1 from public.session_promoter_payout_requests x where x.tenant_id=p_tenant and (lower(btrim(x.promoter_member_id::text)) in (kemail,coalesce(nullif(lower(btrim(k.member_id::text)),''),kemail)))) then kreasons:=array_append(kreasons,'請款紀錄'); end if;
  if exists(select 1 from public.coser_receipt x where x.tenant_id=p_tenant and (lower(btrim(x.member_id::text)) in (kemail,coalesce(nullif(lower(btrim(k.member_id::text)),''),kemail)))) then kreasons:=array_append(kreasons,'幻日祭報名'); end if;
  if exists(select 1 from public.coser_native_photo x where x.tenant_id=p_tenant and (lower(btrim(x.member_id::text)) in (kemail,coalesce(nullif(lower(btrim(k.member_id::text)),''),kemail)))) then kreasons:=array_append(kreasons,'官方攝影資料'); end if;
  if exists(select 1 from public.staff x where x.tenant_id=p_tenant and (lower(btrim(x.email::text))=kemail)) then kreasons:=array_append(kreasons,'管理權限'); end if;
  if exists(select 1 from public.staff_session_permissions x where x.tenant_id=p_tenant and (lower(btrim(x.staff_email::text))=kemail)) then kreasons:=array_append(kreasons,'管理權限'); end if;
  if exists(select 1 from public.platform_staff x where (lower(btrim(x.email::text))=kemail)) then kreasons:=array_append(kreasons,'平台管理權限'); end if;
 result:=jsonb_build_object('code','preview','target',demail,'keep',kemail,'expected',d.updated_at::text,'blocked',to_jsonb(dreasons),'keptRecords',to_jsonb(kreasons),'permitted',cardinality(dreasons)=0);
 if not changed then return result; end if;
 if cardinality(dreasons)>0 then return jsonb_set(result,'{code}','"blocked"'); end if;
 -- This is the only business-row deletion. Keep the protected counterpart untouched.
 delete from public.members where tenant_id=p_tenant and email=d.email and updated_at=d.updated_at;
 if not found then raise exception 'membership changed'; end if;
 insert into public.admin_retired_member_emails(tenant_id,email,member_id) values(p_tenant,demail,d.member_id);
 insert into public.audit_logs(id,tenant_id,actor_email,actor_role,action,target_table,target_id,before_json,after_json,meta_json,created_at)
 values(p_audit,p_tenant,p_actor,'platform_super_admin','admin_duplicate_member_cleanup','members',demail,
 jsonb_build_object('email',demail,'member_id',d.member_id),jsonb_build_object('retained_email',kemail),jsonb_build_object('rule','no-linked-records-v1'),now());
 return jsonb_build_object('code','ok','removed',demail,'keep',kemail);
exception when lock_not_available then
 return jsonb_build_object('code','busy');
end;
$$;
revoke all on function public.admin_safe_member_cleanup_v1(text,text,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.admin_safe_member_cleanup_v1(text,text,text,text,text,text,text) to service_role;
commit;
