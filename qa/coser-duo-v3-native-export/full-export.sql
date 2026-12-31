-- Isolated date projection update; requires approved coser_native_availability migration first. No writes.
-- Server service role only. No mutation of registration data and no public grant.
-- Do not apply to production until the active Worker/SQL schema, retention and owner authorization are reverified.
begin;
create or replace function public.coser_full_export_snapshot(p_t text,p_s text,p_kind text,p_actor text) returns jsonb
language plpgsql security definer set search_path='' stable as $f$
declare v jsonb;
begin
 if p_t is distinct from 'tuibile' or p_s is distinct from 'SES_46f5567c897d42a181d6' or p_actor is null or length(p_actor) not between 1 and 160 or p_kind is null or p_kind not in ('all','solo','duo','talent','debut','photographer') then
  raise exception 'invalid export scope' using errcode='42501';
 end if;
 select jsonb_build_object('tenant',p_t,'sessionId',p_s,'complete',true,'total',count(*),'rows',coalesce(jsonb_agg(jsonb_build_object(
  'tenant',r.tenant_id,'sessionId',r.session_id,'receipt',r.id,'memberId',r.member_id,'requestId',r.request_id,'ref',e.protected_ref,'ruleVersion',e.rule_version,
  'agreementVersion',null,'registeredAt',r.created_at,'kind',e.kind,'status',e.status,'summary',e.safe_summary,'stageOrder',e.stage_order,'checkedInAt',e.checked_in_at,
  'contestFeeTwd',case when e.kind in ('solo','duo') and e.contest_fee_revision is not null then e.contest_fee_twd else null end,
  'availability',case when dates.registration_id is not null then to_jsonb(dates.availability) when native.id is null and e.kind='photographer' and show.ref is not null then show.payload->'availability' else null end,
  'assignedDate',dates.assigned_date,
  'payloadAvailable',case when e.kind='duo' then team.ref is not null else show.ref is not null end,
  'payload',case when e.kind='duo' then team.performance else show.payload end,
  'envelope',case when e.kind='duo' then team.private_profile when e.kind='solo' then show.solo_private_profile else null end,
  'memberContact',case when member.member_id is not null then jsonb_build_object('tenant',member.tenant_id,'memberId',member.member_id,'verified',true,'historical',false,'contact',jsonb_build_object('name',member.name,'nickname',member.display_name,'phone',member.phone,'email',member.email)) else null end
 ) order by r.created_at,r.id,e.kind),'[]'::jsonb)) into v
 from public.coser_receipt r join public.coser_entry e
 on (e.tenant_id,e.session_id,e.receipt_id,e.member_id)=(r.tenant_id,r.session_id,r.id,r.member_id)
 left join public.coser_native_settings retention on (retention.tenant_id,retention.session_id)=(r.tenant_id,r.session_id) and retention.approved and retention.private_until>statement_timestamp()
 left join public.coser_wire_team_once team
 on retention.tenant_id is not null and e.kind='duo' and team.discard_at>statement_timestamp() and team.rule_version=e.rule_version and team.request_id=r.request_id
 and (team.tenant_id,team.session_id,team.member_id,team.receipt_id,team.ref)=(e.tenant_id,e.session_id,e.member_id,e.receipt_id,e.protected_ref)
 left join public.coser_wire_staged_show show on retention.tenant_id is not null and e.kind<>'duo' and show.expires>statement_timestamp()
 and (show.t,show.s,show.m,show.request_id,show.kind,show.ref)=(e.tenant_id,e.session_id,e.member_id,r.request_id,e.kind,e.protected_ref)
 left join public.registrations native on (native.tenant_id,native.session_id,native.id,native.coser_native_core_receipt_id,native.coser_native_core_kind)=(e.tenant_id,e.session_id,e.contest_native_reg_id,e.receipt_id,e.kind)
 and native.id='REG-COSER-'||replace(e.receipt_id::text,'-','')||'-'||e.kind
 left join public.coser_native_availability dates on (dates.tenant_id,dates.session_id,dates.registration_id)=(native.tenant_id,native.session_id,native.id)
 left join public.members member on (member.tenant_id,member.member_id)=(r.tenant_id,r.member_id) and (team.ref is not null or show.ref is not null)
 where r.tenant_id=p_t and r.session_id=p_s and (p_kind='all' or e.kind=p_kind);
 return v;
end $f$;
revoke all on function public.coser_full_export_snapshot(text,text,text,text) from PUBLIC,anon,authenticated;
grant execute on function public.coser_full_export_snapshot(text,text,text,text) to service_role;
commit;
