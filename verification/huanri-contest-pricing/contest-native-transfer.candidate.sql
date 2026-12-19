-- Proposed original 2BL bank-transfer integration. Run only in isolated verification.
-- Every write is to the original registrations/payments tables; Coser entry holds
-- only its immutable native reference. All non-Coser finance remains unchanged.
begin;
alter table public.coser_entry add column contest_transfer_request uuid;

create function public.coser_prepare_native_transfer(p_t text,p_s text,p_r uuid,p_k text,p_m text,p_profile_id text,p_profile_snapshot jsonb)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare e public.coser_entry%rowtype; mem public.members%rowtype; profile public.payment_profiles%rowtype;
 current_profile text; s_event text; native_id text; existing public.registrations%rowtype;
begin
 if p_t is distinct from 'tuibile' or p_s is distinct from 'SES_46f5567c897d42a181d6' or p_r is null
 or p_k not in ('solo','duo') or p_m is null or trim(p_m)='' or p_profile_id is null or p_profile_id=''
 or jsonb_typeof(p_profile_snapshot) is distinct from 'object' or p_profile_snapshot->>'payment_profile_id' is distinct from p_profile_id
 or (p_profile_snapshot->'allowed_methods'->>'bank') is distinct from 'true'
 then return jsonb_build_object('ok',false,'code','scope');end if;
 select * into e from public.coser_entry
 where (tenant_id,session_id,receipt_id,kind,member_id)=(p_t,p_s,p_r,p_k,p_m) for update;
 if not found or e.status<>'accepted' or e.contest_fee_twd is null or e.contest_fee_twd<=0 or e.contest_fee_revision is null
 then return jsonb_build_object('ok',false,'code','not-payable');end if;
 if e.contest_native_reg_id is not null then
  select * into existing from public.registrations
   where (tenant_id,session_id,id)=(p_t,p_s,e.contest_native_reg_id) for share;
  if not found or existing.total_amount is distinct from e.contest_fee_twd or existing.review_status<>'已錄取'
  then return jsonb_build_object('ok',false,'code','native-record-unverified');end if;
  return jsonb_build_object('ok',true,'id',existing.id,'replayed',true);
 end if;
 select payment_profile_id,event_id into current_profile,s_event from public.sessions
  where (tenant_id,id)=(p_t,p_s) for share;
 if not found or (nullif(current_profile,'') is not null and current_profile<>p_profile_id)
  then return jsonb_build_object('ok',false,'code','profile-changed');end if;
 select * into profile from public.payment_profiles where tenant_id=p_t and id=p_profile_id
  and is_enabled and (nullif(current_profile,'') is not null or is_default) for share;
 if not found or coalesce((profile.allowed_methods::jsonb->>'bank')::boolean,false) is not true
 then return jsonb_build_object('ok',false,'code','profile-unavailable');end if;
 select * into mem from public.members where tenant_id=p_t and member_id=p_m for share;
 if not found or nullif(trim(mem.email),'') is null or nullif(trim(mem.phone),'') is null
  then return jsonb_build_object('ok',false,'code','member-record-unverified');end if;
 native_id:='REG-COSER-'||replace(p_r::text,'-','')||'-'||p_k;
 insert into public.registrations(id,tenant_id,session_id,event_id,email,phone,member_id,name,brand_name,
    amount,total_amount,paid_amount,deposit,stall_count,review_status,payment_status,payment_profile_id,
    payment_profile_snapshot,seat_choice_intent,seat_choice_status,created_at)
 values(native_id,p_t,p_s,s_event,mem.email,mem.phone,mem.email,coalesce(nullif(trim(mem.name),''),e.safe_summary),
    case when p_k='solo' then '幻日祭全國賽｜單人組' else '幻日祭全國賽｜雙人組' end,
    e.contest_fee_twd,e.contest_fee_twd,0,0,0,'已錄取','未繳費',p_profile_id,
    p_profile_snapshot,'auto','pending',clock_timestamp());
 update public.coser_entry x set contest_native_reg_id=native_id
 where (x.tenant_id,x.session_id,x.receipt_id,x.kind)=(p_t,p_s,p_r,p_k);
 return jsonb_build_object('ok',true,'id',native_id);
end $f$;

create function public.coser_report_native_transfer(p_t text,p_s text,p_r uuid,p_k text,p_m text,p_req uuid,p_last5 text)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare e public.coser_entry%rowtype; reg public.registrations%rowtype; native_pay_id text;
begin
 if p_t is distinct from 'tuibile' or p_s is distinct from 'SES_46f5567c897d42a181d6' or p_r is null
 or p_k not in ('solo','duo') or p_m is null or p_req is null or p_last5 is null or p_last5 !~ '^[0-9]{5}$'
 then return jsonb_build_object('ok',false,'code','scope');end if;
 select * into e from public.coser_entry where (tenant_id,session_id,receipt_id,kind,member_id)=(p_t,p_s,p_r,p_k,p_m) for update;
 if not found or e.status<>'accepted' or e.contest_native_reg_id is null or e.contest_fee_twd<=0
 then return jsonb_build_object('ok',false,'code','not-payable');end if;
 select * into reg from public.registrations where (tenant_id,session_id,id)=(p_t,p_s,e.contest_native_reg_id) for update;
 if not found or reg.review_status<>'已錄取' or reg.total_amount is distinct from e.contest_fee_twd
  or reg.paid_amount is distinct from 0
 then return jsonb_build_object('ok',false,'code','native-record-unverified');end if;
 native_pay_id:='PAY-COSER-'||replace(p_r::text,'-','')||'-'||p_k;
 if e.contest_transfer_request is not null then
   if e.contest_transfer_request=p_req and exists(select 1 from public.payments p
    where (p.tenant_id,p.session_id,p.id,p.registration_id,p.trade_no,p.status)=(p_t,p_s,native_pay_id,reg.id,p_last5,'待確認'))
   then return jsonb_build_object('ok',true,'status','reported','replayed',true);end if;
   return jsonb_build_object('ok',false,'code','already-reported');
 end if;
 if reg.payment_status<>'未繳費' or (reg.payment_profile_snapshot::jsonb->'allowed_methods'->>'bank') is distinct from 'true'
 then return jsonb_build_object('ok',false,'code','method-unavailable');end if;
 insert into public.payments(id,tenant_id,session_id,reg_id,registration_id,email,amount,method,trade_no,status,
    payment_profile_id,payment_profile_snapshot,created_at)
 values(native_pay_id,p_t,p_s,reg.id,reg.id,reg.email,e.contest_fee_twd,'匯款',p_last5,'待確認',
    reg.payment_profile_id,reg.payment_profile_snapshot,clock_timestamp());
 update public.registrations x set payment_status='付款待確認',payment_method='匯款',payment_last5=p_last5
 where (x.tenant_id,x.session_id,x.id)=(p_t,p_s,reg.id);
 update public.coser_entry x set contest_transfer_request=p_req where (x.tenant_id,x.session_id,x.receipt_id,x.kind)=(p_t,p_s,p_r,p_k);
 return jsonb_build_object('ok',true,'status','reported');
end $f$;

create function public.coser_confirm_native_transfer(p_t text,p_s text,p_reg text)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare e public.coser_entry%rowtype; reg public.registrations%rowtype; pay public.payments%rowtype; stamp timestamptz;
begin
 if p_t is distinct from 'tuibile' or p_s is distinct from 'SES_46f5567c897d42a181d6' or p_reg is null
 then return jsonb_build_object('ok',false,'code','scope');end if;
 select * into e from public.coser_entry where (tenant_id,session_id,contest_native_reg_id)=(p_t,p_s,p_reg) for update;
 if not found or e.status<>'accepted' or e.contest_transfer_request is null
 then return jsonb_build_object('ok',false,'code','not-reported');end if;
 select * into reg from public.registrations where (tenant_id,session_id,id)=(p_t,p_s,p_reg) for update;
 select * into pay from public.payments where (tenant_id,session_id,registration_id,id)=(
  p_t,p_s,p_reg,'PAY-COSER-'||replace(e.receipt_id::text,'-','')||'-'||e.kind) for update;
 if not found or reg.id is null or pay.amount is distinct from e.contest_fee_twd or reg.total_amount is distinct from e.contest_fee_twd
  or reg.review_status is distinct from '已錄取' or pay.payment_profile_id is distinct from reg.payment_profile_id
 then return jsonb_build_object('ok',false,'code','unverified');end if;
 if reg.payment_status='已繳費' and pay.status='已確認' and reg.paid_amount=e.contest_fee_twd
 then return jsonb_build_object('ok',true,'replayed',true);end if;
 if reg.payment_status<>'付款待確認' or pay.status<>'待確認' or reg.paid_amount is distinct from 0 then
  return jsonb_build_object('ok',false,'code','state-changed');end if;
 stamp:=clock_timestamp();
 update public.payments x set status='已確認',paid_at=stamp where (x.tenant_id,x.session_id,x.id)=(p_t,p_s,pay.id);
 update public.registrations x set payment_status='已繳費',paid_amount=e.contest_fee_twd,paid_at=stamp
 where (x.tenant_id,x.session_id,x.id)=(p_t,p_s,p_reg);
 return jsonb_build_object('ok',true);
end $f$;

revoke all on function public.coser_prepare_native_transfer(text,text,uuid,text,text,text,jsonb),
 public.coser_report_native_transfer(text,text,uuid,text,text,uuid,text),
 public.coser_confirm_native_transfer(text,text,text) from PUBLIC,anon,authenticated;
grant execute on function public.coser_prepare_native_transfer(text,text,uuid,text,text,text,jsonb),
 public.coser_report_native_transfer(text,text,uuid,text,text,uuid,text),
 public.coser_confirm_native_transfer(text,text,text) to service_role;
commit;
