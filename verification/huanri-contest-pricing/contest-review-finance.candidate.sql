-- Candidate only: original review decision and native receivable in one transaction.
-- Called only after the original staff permission checks, also preserving legacy free.
begin;
create function public.coser_review_native_transfer(p_t text,p_s text,p_r uuid,p_k text,p_expected text,p_next text,
 p_actor text,p_note text,p_profile_id text,p_snapshot jsonb)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare e public.coser_entry%rowtype; reg public.registrations%rowtype; res jsonb; native jsonb;
begin
 if p_t is distinct from 'tuibile' or p_s is distinct from 'SES_46f5567c897d42a181d6' or p_k not in('solo','duo')
 then return jsonb_build_object('ok',false,'code','scope');end if;
 perform 1 from public.coser_event_config where (tenant_id,session_id)=(p_t,p_s) for update;
 select * into e from public.coser_entry where (tenant_id,session_id,receipt_id,kind)=(p_t,p_s,p_r,p_k) for update;
 if not found then return jsonb_build_object('ok',false,'code','missing');end if;
 if p_next<>'accepted' and e.contest_native_reg_id is not null then
  select * into reg from public.registrations where (tenant_id,session_id,id)=(p_t,p_s,e.contest_native_reg_id) for update;
  -- Once reported or paid, do not silently undo a financial event through Review.
  if not found or reg.payment_status not in ('未繳費','免收') or coalesce(reg.paid_amount,0)>0 or e.contest_transfer_request is not null
  then return jsonb_build_object('ok',false,'code','finance-review-required');end if;
 end if;
 res:=public.coser_review(p_t,p_s,p_r,p_k,p_expected,p_next,p_actor,p_note);
 if res->>'ok' is distinct from 'true' then return res;end if;
 if p_next='accepted' and e.contest_fee_twd>0 then
  if e.contest_native_reg_id is not null then
   update public.registrations x set review_status='已錄取',payment_status='未繳費'
   where (x.tenant_id,x.session_id,x.id)=(p_t,p_s,e.contest_native_reg_id) and x.payment_status='免收' and x.paid_amount=0;
  end if;
  native:=public.coser_prepare_native_transfer(p_t,p_s,p_r,p_k,e.member_id,p_profile_id,p_snapshot);
  if native->>'ok' is distinct from 'true' then raise exception using errcode='P2B14';end if;
 elsif p_next<>'accepted' and e.contest_native_reg_id is not null then
  update public.registrations x set review_status='已取消',payment_status='免收'
  where (x.tenant_id,x.session_id,x.id)=(p_t,p_s,e.contest_native_reg_id);
 end if;
 return res;
exception when sqlstate 'P2B14' then
 return jsonb_build_object('ok',false,'code','finance-not-ready');
end $f$;

create function public.coser_read_owned_contest_fee(p_t text,p_s text,p_r uuid,p_k text,p_m text)
returns jsonb language sql security definer set search_path='' as $f$
 select jsonb_build_object('tenant',e.tenant_id,'sessionId',e.session_id,'receiptId',e.receipt_id,
  'kind',e.kind,'memberId',e.member_id,'status',e.status,'feeTwd',e.contest_fee_twd,'priceRevision',e.contest_fee_revision)
 from public.coser_entry e where
 (e.tenant_id,e.session_id,e.receipt_id,e.kind,e.member_id)=(p_t,p_s,p_r,p_k,p_m)
 and p_t='tuibile' and p_s='SES_46f5567c897d42a181d6' and p_k in ('solo','duo')
$f$;
revoke all on function public.coser_review_native_transfer(text,text,uuid,text,text,text,text,text,text,jsonb),
 public.coser_read_owned_contest_fee(text,text,uuid,text,text) from PUBLIC,anon,authenticated;
grant execute on function public.coser_review_native_transfer(text,text,uuid,text,text,text,text,text,text,jsonb),
 public.coser_read_owned_contest_fee(text,text,uuid,text,text) to service_role;
commit;
