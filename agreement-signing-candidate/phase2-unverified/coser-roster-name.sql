-- Isolated minimal canonical date-roster name resolver. No full-export snapshot, contact, document or signature.
-- Intended service-only invocation after fresh authorized tenant/session/day check by Worker.
begin;
create function public.bl_agreement_candidate_coser_roster_name(p_t text,p_s text,p_date text,p_reg text,p_role text) returns jsonb
language plpgsql stable security definer set search_path='' as $f$
declare v jsonb; anchor jsonb;
begin
 if p_t is distinct from 'tuibile' or p_s is distinct from 'SES_46f5567c897d42a181d6' or p_date not in ('2027-03-13','2027-03-14') or p_reg !~ '^REG-COSER-[0-9a-f]{32}-(solo|duo|talent|debut|photographer)$' or p_role not in ('solo','duo-1','duo-2','talent','debut','photographer') then return null; end if;
 -- Reuse exact current eligible dated roster as authority, never infer from preferences.
 select x into anchor from jsonb_array_elements(public.coser_native_date_roster(p_t,p_s,p_date)->'rows') x
 where x->>'registrationId'=p_reg and x->>'role'=p_role and x->>'activityDate'=p_date;
 if anchor is null then return null; end if;
 select case
 when e.kind in ('solo','duo') and (team.ref is not null or st.ref is not null) then jsonb_build_object('sourceKind',e.kind,'memberId',e.member_id,'requestId',receipt.request_id,'ref',e.protected_ref,'ruleVersion',e.rule_version,'envelope',case when e.kind='duo' then team.private_profile else st.solo_private_profile end,'playerIndex',case p_role when 'duo-2' then 1 else 0 end)
 when e.kind in ('talent','debut') and st.ref is not null and st.payload->>'performer'='partner' and partner.ref is not null then jsonb_build_object('sourceKind','duo','memberId',e.member_id,'requestId',receipt.request_id,'ref',duo.protected_ref,'ruleVersion',duo.rule_version,'envelope',partner.private_profile,'playerIndex',1)
 when st.ref is not null and (e.kind='photographer' or e.kind in ('talent','debut') and st.payload->>'performer'='applicant') and member.member_id is not null then jsonb_build_object('sourceKind','verified-current-member','name',member.name)
 else null end into v
 from public.registrations reg
 join public.coser_receipt receipt on receipt.id=reg.coser_native_core_receipt_id and receipt.tenant_id=p_t and receipt.session_id=p_s
 join public.coser_entry e on (e.tenant_id,e.session_id,e.receipt_id,e.member_id,e.kind)=(receipt.tenant_id,receipt.session_id,receipt.id,receipt.member_id,reg.coser_native_core_kind)
 join public.coser_native_settings retention on (retention.tenant_id,retention.session_id)=(e.tenant_id,e.session_id) and retention.approved and retention.private_until>statement_timestamp()
 left join public.coser_wire_team_once team on e.kind='duo' and team.discard_at>statement_timestamp() and team.rule_version=e.rule_version and team.request_id=receipt.request_id and (team.tenant_id,team.session_id,team.member_id,team.receipt_id,team.ref)=(e.tenant_id,e.session_id,e.member_id,e.receipt_id,e.protected_ref)
 left join public.coser_wire_staged_show st on e.kind<>'duo' and st.expires>statement_timestamp() and (st.t,st.s,st.m,st.request_id,st.kind,st.ref)=(e.tenant_id,e.session_id,e.member_id,receipt.request_id,e.kind,e.protected_ref)
 left join public.coser_entry duo on e.kind in ('talent','debut') and st.payload->>'performer'='partner' and (duo.tenant_id,duo.session_id,duo.receipt_id,duo.member_id,duo.kind)=(e.tenant_id,e.session_id,e.receipt_id,e.member_id,'duo')
 left join public.coser_wire_team_once partner on duo.kind='duo' and partner.discard_at>statement_timestamp() and partner.rule_version=duo.rule_version and partner.request_id=receipt.request_id and (partner.tenant_id,partner.session_id,partner.member_id,partner.receipt_id,partner.ref)=(duo.tenant_id,duo.session_id,duo.member_id,duo.receipt_id,duo.protected_ref)
 left join public.members member on (member.tenant_id,member.member_id)=(receipt.tenant_id,receipt.member_id)
 where reg.id=p_reg and reg.tenant_id=p_t and reg.session_id=p_s and e.kind=anchor->>'kind' and receipt.id::text=anchor->>'receipt';
 if v is null then return null; end if;
 return jsonb_build_object('tenant',p_t,'sessionId',p_s,'activityDate',p_date,'registrationId',p_reg,'role',p_role,'source',v);
end $f$;
revoke all on function public.bl_agreement_candidate_coser_roster_name(text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.bl_agreement_candidate_coser_roster_name(text,text,text,text,text) to service_role;
commit;
