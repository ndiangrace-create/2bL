-- Isolated proposal only. Does not create a duplicate registration, payment,
-- pending-review row, stall assignment, or participant communication.
-- Bind only a pre-established canonical native account record. A separate
-- scoped transaction must create that original payment record on acceptance.
begin;
alter table public.coser_entry add column contest_native_reg_id text;
create unique index coser_unique_native_charge on public.coser_entry(tenant_id,contest_native_reg_id) where contest_native_reg_id is not null;

create function public.coser_read_native_charge(p_t text,p_s text,p_r uuid,p_k text,p_m text)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare x record;
begin
 if p_t is distinct from 'tuibile' or p_s is distinct from 'SES_46f5567c897d42a181d6' or p_r is null or p_m is null
 or p_k not in ('solo','duo') then return null;end if;
 select reg.id, e.contest_fee_twd due, reg.paid_amount settled, reg.review_status, reg.payment_status, reg.payment_profile_id
 into x
 from public.coser_entry e join public.registrations reg on (reg.tenant_id,reg.session_id,reg.id)=(e.tenant_id,e.session_id,e.contest_native_reg_id)
 where (e.tenant_id,e.session_id,e.receipt_id,e.kind,e.member_id)=(p_t,p_s,p_r,p_k,p_m)
 and e.status='accepted' and e.contest_fee_twd>0 and e.contest_fee_revision is not null
 and reg.total_amount=e.contest_fee_twd;
 if not found or x.review_status<>'已錄取' or x.settled is null or x.settled<0 or x.settled>x.due or x.payment_profile_id is null
 then return null;end if;
 return jsonb_build_object('id',x.id,'tenant',p_t,'sessionId',p_s,'receiptId',p_r,'kind',p_k,'memberId',p_m,
  'amountTwd',x.due,'settledTwd',x.settled,'paymentProfileId',x.payment_profile_id,
  'revision',concat_ws(':',x.payment_status,x.settled::text,x.payment_profile_id::text),
  'reportStatus',case when x.payment_status in ('待確認','付款待確認','待核對') then 'pending'
   when x.payment_status='未繳費' then 'unreported' else 'unknown' end);
end $f$;
revoke all on function public.coser_read_native_charge(text,text,uuid,text,text) from PUBLIC,anon,authenticated;
grant execute on function public.coser_read_native_charge(text,text,uuid,text,text) to service_role;
commit;
