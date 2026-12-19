begin;
create function public.coser_open_solo_door_profile(t text,s text,r uuid,a text)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare profile jsonb;
begin
 if t is distinct from 'tuibile' or s is distinct from 'SES_46f5567c897d42a181d6'
 or r is null or a is null or length(a) not between 1 and 160 then return null;end if;
 select jsonb_build_object('memberId',rec.member_id,'ruleVersion',e.rule_version,
   'requestId',rec.request_id,'sealed',show.solo_private_profile) into profile
 from public.coser_entry e
 join public.coser_receipt rec on (rec.tenant_id,rec.session_id,rec.id,rec.member_id)=(e.tenant_id,e.session_id,e.receipt_id,e.member_id)
 join public.coser_wire_staged_show show on (show.t,show.s,show.m,show.request_id,show.kind,show.ref)=(e.tenant_id,e.session_id,e.member_id,rec.request_id,'solo',e.protected_ref)
 where (e.tenant_id,e.session_id,e.receipt_id,e.kind)=($1,$2,$3,'solo') and e.status='accepted'
 and show.expires>clock_timestamp() and show.solo_private_profile is not null
 for share of e,show;
 if profile is null then return null;end if;
 insert into public.coser_wire_door_read_audit(tenant_id,session_id,receipt_id,actor) values($1,$2,$3,$4);
 return profile;
end $f$;
revoke all on function public.coser_open_solo_door_profile(text,text,uuid,text) from PUBLIC,anon,authenticated;
grant execute on function public.coser_open_solo_door_profile(text,text,uuid,text) to service_role;
create or replace function public.coser_review_open_photo(t text,s text,r uuid,k text,a text)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare target public.coser_native_photo%rowtype; external_url text;
begin
 if t is distinct from 'tuibile' or s is distinct from 'SES_46f5567c897d42a181d6'
 or r is null or k is null or k not in ('duo','solo','talent','debut','photographer') or a is null or length(a) not between 1 and 160 then return null;end if;
 select coalesce(team.performance->>'externalPhotoUrl',show.payload->>'externalPhotoUrl') into external_url from public.coser_entry e
 join public.coser_receipt rec on (rec.tenant_id,rec.session_id,rec.id,rec.member_id)=(e.tenant_id,e.session_id,e.receipt_id,e.member_id)
 left join public.coser_wire_team_once team on e.kind='duo' and team.discard_at>clock_timestamp()
  and (team.tenant_id,team.session_id,team.member_id,team.receipt_id,team.ref)=(e.tenant_id,e.session_id,e.member_id,e.receipt_id,e.protected_ref)
 left join public.coser_wire_staged_show show on e.kind<>'duo' and show.expires>clock_timestamp()
  and (show.t,show.s,show.m,show.request_id,show.kind,show.ref)=(e.tenant_id,e.session_id,e.member_id,rec.request_id,e.kind,e.protected_ref)
 where (e.tenant_id,e.session_id,e.receipt_id,e.kind)=($1,$2,$3,$4) and e.status in ('pending','supplement','accepted');
 if public.coser_photo_link_valid(external_url) then
  insert into public.coser_photo_review_audit(tenant_id,session_id,receipt_id,kind,actor_id) values($1,$2,$3,$4,$5);
  return jsonb_build_object('externalPhotoUrl',external_url);
 end if;
 select p.* into target from public.coser_entry e
 join public.coser_receipt rec on (rec.tenant_id,rec.session_id,rec.id,rec.member_id)=(e.tenant_id,e.session_id,e.receipt_id,e.member_id)
 left join public.coser_wire_team_once team on e.kind='duo' and (team.tenant_id,team.session_id,team.member_id,team.receipt_id,team.ref)=(e.tenant_id,e.session_id,e.member_id,e.receipt_id,e.protected_ref)
 left join public.coser_wire_staged_show show on e.kind<>'duo' and (show.t,show.s,show.m,show.request_id,show.kind,show.ref)=(e.tenant_id,e.session_id,e.member_id,rec.request_id,e.kind,e.protected_ref)
 join public.coser_native_photo p on (p.tenant_id,p.session_id,p.member_id,p.request_id,p.kind,p.ref)=(e.tenant_id,e.session_id,e.member_id,rec.request_id,e.kind,coalesce(team.optional_photo,show.photo_ref))
 where (e.tenant_id,e.session_id,e.receipt_id,e.kind)=($1,$2,$3,$4) and e.status in ('pending','supplement','accepted') and p.state='ready' and p.expires>clock_timestamp();
 if not found then return null;end if;
 insert into public.coser_photo_review_audit(tenant_id,session_id,receipt_id,kind,actor_id) values($1,$2,$3,$4,$5);
 return jsonb_build_object('ref',target.ref,'checksum',target.checksum,'mime',target.mime);
end $f$;
commit;
