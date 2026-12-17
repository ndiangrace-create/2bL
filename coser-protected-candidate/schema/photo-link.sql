-- Coser photo links only. Existing reservations and uploaded proofs are untouched.
begin;
set local lock_timeout='3s';
create function public.coser_photo_link_valid(u text) returns boolean
language sql immutable set search_path='' as $f$
 select coalesce(length(u) between 9 and 1200 and
   u ~ '^https://[A-Za-z0-9.-]+\.[A-Za-z0-9.-]+([/?#][^[:space:][:cntrl:]]*)?$' and
   position(chr(92) in u)=0,false)
$f$;
revoke all on function public.coser_photo_link_valid(text) from PUBLIC,anon,authenticated,service_role;
alter table public.coser_wire_staged_show alter column photo_ref drop not null;
alter table public.coser_wire_staged_show add constraint coser_show_evidence
 check ((photo_ref is not null and not (payload ? 'externalPhotoUrl')) or
        (photo_ref is null and public.coser_photo_link_valid(payload->>'externalPhotoUrl'))) not valid;
alter table public.coser_wire_staged_show validate constraint coser_show_evidence;

create function public.coser_photo_link_ready(t text,s text) returns boolean
language sql stable set search_path='' as $f$
 select t='tuibile' and s='SES_46f5567c897d42a181d6'
$f$;
revoke all on function public.coser_photo_link_ready(text,text) from PUBLIC,anon,authenticated;
grant execute on function public.coser_photo_link_ready(text,text) to service_role;

create function public.coser_wire_stage_show_link(p_t text,p_s text,p_m text,p_req uuid,p_kind text,p_hash text,p_payload jsonb,p_exp timestamptz)
returns uuid language plpgsql security definer set search_path='' as $f$
declare target_exp timestamptz; result uuid;
begin
 if public.coser_photo_link_ready(p_t,p_s) is not true or p_m is null or length(p_m) not between 1 and 160 or p_req is null
 or p_kind is null or p_kind not in ('debut','talent') or p_hash is null or p_hash !~ '^[0-9a-f]{64}$'
 or jsonb_typeof(p_payload) is distinct from 'object' or length(p_payload::text)>10000
 or (p_payload-array['performer','character','social','externalPhotoUrl','title','description','duration','needs'])<>'{}'::jsonb
 or not public.coser_photo_link_valid(p_payload->>'externalPhotoUrl')
 or p_exp is null or p_exp<=clock_timestamp() then return null;end if;
 select least(cs.private_until,p_exp) into target_exp from public.coser_native_settings cs
 where (cs.tenant_id,cs.session_id)=(p_t,p_s) and cs.approved and cs.public_enabled and cs.private_until>clock_timestamp() for share;
 if target_exp is null then return null;end if;
 insert into public.coser_wire_staged_show as x(t,s,m,request_id,kind,hash,photo_ref,payload,expires)
 values(p_t,p_s,p_m,p_req,p_kind,p_hash,null,p_payload,target_exp)
 on conflict(t,s,m,request_id,kind,hash) do update set expires=greatest(x.expires,excluded.expires)
 where x.photo_ref is null and x.payload=excluded.payload
 returning ref into result;
 return result;
end $f$;
revoke all on function public.coser_wire_stage_show_link(text,text,text,uuid,text,text,jsonb,timestamptz) from PUBLIC,anon,authenticated;
grant execute on function public.coser_wire_stage_show_link(text,text,text,uuid,text,text,jsonb,timestamptz) to service_role;

create or replace function public.coser_wire_team_once_stage(t text,s text,m text,req uuid,h text,v text,r uuid,p jsonb,pr jsonb,expiry timestamptz,photo uuid)
returns uuid language plpgsql security definer set search_path='' as $body$
declare result uuid;
begin
 if t is distinct from 'tuibile' or s is distinct from 'SES_46f5567c897d42a181d6' or m is null or length(m) not between 1 and 160 or req is null
 or nullif(v,'') is null or r is null or length(p::text)>12000 or length(pr::text)>24000 or jsonb_typeof(pr) is distinct from 'object'
 or not (pr ?& array['keyId','expiry','iv','cipher']) or (pr-array['keyId','expiry','iv','cipher'])<>'{}'::jsonb
 or jsonb_typeof(p) is distinct from 'object' or (p-array['performance','intro','workType','times','props','audio','propsDetail','audioDetail','photoMode','photoExpected','externalPhotoUrl'])<>'{}'::jsonb
 or (p ? 'externalPhotoUrl' and (p->>'photoMode' is distinct from 'now' or photo is not null
     or not public.coser_photo_link_valid(p->>'externalPhotoUrl')))
 or expiry is null or expiry<=clock_timestamp() or
 (photo is not null and public.coser_wire_verify_photo(t,s,m,req,'duo',photo) is null) then return null;end if;
 insert into public.coser_wire_team_once as x(ref,tenant_id,session_id,member_id,request_id,hash,rule_version,optional_photo,performance,private_profile,discard_at)
 values(r,t,s,m,req,h,v,photo,p,pr,expiry)
 on conflict(tenant_id,session_id,member_id,request_id,hash) do update set hash=x.hash
  where (x.receipt_id is not null or x.discard_at>clock_timestamp()) and x.performance=excluded.performance
  and x.rule_version=excluded.rule_version and x.optional_photo is not distinct from excluded.optional_photo
 returning ref into result;
 return result;
end $body$;

create or replace function public.coser_wire_team_once_submit(t text,s text,m text,req uuid,h text,entries jsonb)
returns jsonb language plpgsql security definer set search_path='' as $body$
declare team public.coser_wire_team_once%rowtype; saved jsonb; rid uuid; k text;
begin
 if t is distinct from 'tuibile' or s is distinct from 'SES_46f5567c897d42a181d6' then return jsonb_build_object('ok',false,'code','scope');end if;
 if not exists(select 1 from public.coser_native_settings cs where(cs.tenant_id,cs.session_id)=(t,s)
  and cs.approved and cs.public_enabled and cs.private_until>clock_timestamp() for share) then
   return jsonb_build_object('ok',false,'code','closed');
 end if;
 for k in select keys from jsonb_object_keys(entries) keys where keys in ('debut','talent') loop
  if not exists(select 1 from public.coser_wire_staged_show x
    where (x.t,x.s,x.m,x.request_id,x.kind,x.hash,x.ref)=($1,$2,$3,req,k,h,(entries->k->>'protected_ref')::uuid)
    and ((x.photo_ref is not null and public.coser_native_photo_verify($1,$2,$3,req,k,x.photo_ref) is not null)
      or (x.photo_ref is null and x.expires>clock_timestamp() and public.coser_photo_link_valid(x.payload->>'externalPhotoUrl')))) then
    return jsonb_build_object('ok',false,'code','photo','kind',k);
  end if;
 end loop;
 if entries?'duo' then
  select * into team from public.coser_wire_team_once x where(x.tenant_id,x.session_id,x.member_id,x.request_id,x.hash,x.ref)=
   (t,s,m,req,h,(entries->'duo'->>'protected_ref')::uuid) and x.rule_version=entries->'duo'->>'rule_version' for update;
  if not found or (team.receipt_id is null and (team.discard_at<=clock_timestamp() or team.private_profile is null or
   (team.performance->>'photoMode'='now' and (not public.coser_photo_link_valid(team.performance->>'externalPhotoUrl') and
     (team.optional_photo is null or public.coser_wire_verify_photo(t,s,m,req,'duo',team.optional_photo) is null)))))then
   return jsonb_build_object('ok',false,'code','team');
  end if;
 end if;
 saved:=public.coser_receive(t,s,m,req,h,entries);
 if not (entries?'duo') or not coalesce((saved->>'ok')::boolean,false) then return saved;end if;
 rid:=(saved->>'receipt')::uuid;
 if team.receipt_id is not null and team.receipt_id is distinct from rid then raise exception using errcode='P2B05';end if;
 update public.coser_wire_team_once x set receipt_id=rid where x.ref=team.ref;
 return saved;
exception when sqlstate 'P2B05' then return jsonb_build_object('ok',false,'code','team');
end $body$;

create or replace function public.coser_wire_staff_roster(p_t text,p_s text,p_onsite boolean) returns jsonb
language sql security definer set search_path='' as $f$
 select jsonb_build_object('entries',coalesce(jsonb_agg(jsonb_build_object(
 'receipt',r.id,'registeredAt',r.created_at,'kind',e.kind,'status',e.status,'summary',e.safe_summary,
 'stageOrder',e.stage_order,'checkedInAt',e.checked_in_at,'sequence',e.sequence
 ) || case when not p_onsite and e.status in ('pending','supplement','accepted') and public.coser_photo_link_valid(coalesce(team.performance->>'externalPhotoUrl',show.payload->>'externalPhotoUrl')) then jsonb_build_object('externalPhotoUrl',coalesce(team.performance->>'externalPhotoUrl',show.payload->>'externalPhotoUrl')) else '{}'::jsonb end order by r.created_at desc,r.id,e.kind),'[]'::jsonb))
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
 and (not p_onsite or e.status='accepted');
$f$;

create or replace function public.coser_review_open_photo(t text,s text,r uuid,k text,a text)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare target public.coser_native_photo%rowtype; external_url text;
begin
 if t is distinct from 'tuibile' or s is distinct from 'SES_46f5567c897d42a181d6'
 or r is null or k is null or k not in ('duo','talent','debut') or a is null or length(a) not between 1 and 160 then return null;end if;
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

notify pgrst,'reload schema';
commit;
