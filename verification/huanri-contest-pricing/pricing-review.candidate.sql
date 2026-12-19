-- Preserve all original review filters, roles and record IDs. Excludes finance from check-in.
begin;
create or replace function public.coser_wire_staff_roster(p_t text,p_s text,p_onsite boolean) returns jsonb
language sql security definer set search_path='' as $f$
 select jsonb_build_object('entries',coalesce(jsonb_agg(jsonb_build_object(
 'receipt',r.id,'registeredAt',r.created_at,'kind',e.kind,'status',e.status,'summary',e.safe_summary,
 'stageOrder',e.stage_order,'checkedInAt',e.checked_in_at,'sequence',e.sequence

 ) || case when not p_onsite and e.kind in ('solo','duo') and e.contest_fee_revision is not null
   then jsonb_build_object('contestFeeTwd',e.contest_fee_twd) else '{}'::jsonb end
   || case when not p_onsite and e.kind='photographer' and show.payload ? 'availability' then jsonb_build_object('availability',show.payload->'availability','experience',left(show.payload->>'experience',650)) else '{}'::jsonb end || case when not p_onsite and e.status in ('pending','supplement','accepted') and public.coser_photo_link_valid(coalesce(team.performance->>'externalPhotoUrl',show.payload->>'externalPhotoUrl')) then jsonb_build_object('externalPhotoUrl',coalesce(team.performance->>'externalPhotoUrl',show.payload->>'externalPhotoUrl')) else '{}'::jsonb end order by r.created_at desc,r.id,e.kind),'[]'::jsonb))
 from public.coser_receipt r join (
 select entry.*, (row_number() over(order by rec.created_at,rec.id,entry.kind))::int as sequence
 from public.coser_entry entry join public.coser_receipt rec
 on (entry.tenant_id,entry.session_id,entry.receipt_id,entry.member_id)=(rec.tenant_id,rec.session_id,rec.id,rec.member_id)
 where entry.tenant_id=p_t and entry.session_id=p_s
) e ON (e.tenant_id,e.session_id,e.receipt_id,e.member_id)=(r.tenant_id,r.session_id,r.id,r.member_id)
 left join public.coser_wire_team_once team on e.kind='duo' and team.discard_at>clock_timestamp()
  and (team.tenant_id,team.session_id,team.member_id,team.receipt_id,team.ref)=(e.tenant_id,e.session_id,e.member_id,e.receipt_id,e.protected_ref)
 left join public.coser_wire_staged_show show on e.kind<>'duo' and show.expires>clock_timestamp()
  and (show.t,show.s,show.m,show.request_id,show.kind,show.ref)=(e.tenant_id,e.session_id,e.member_id,r.request_id,e.kind,e.protected_ref)
 where r.tenant_id=p_t and r.session_id=p_s and p_t='tuibile'
 and p_s='SES_46f5567c897d42a181d6' and p_onsite is not null
 and (not p_onsite or (e.status='accepted' and e.kind<>'photographer'));
$f$;
commit;
