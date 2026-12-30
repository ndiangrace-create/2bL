-- Additive active-signature compatible Coser wrapper. Original wire/core functions remain untouched.
-- Candidate only: exact active body and rule columns must be checked before release.
begin;
create table bl_agreement_private.coser_intake_marker(
 tenant text not null,session_id text not null,member_id text not null,request_id uuid not null,receipt_hmac text not null,
 receipt_id uuid,primary key(tenant,session_id,member_id,request_id)
);
alter table bl_agreement_private.coser_intake_marker enable row level security;
revoke all on bl_agreement_private.coser_intake_marker from public,anon,authenticated,service_role;
create function bl_agreement_private.mark_coser_insert()
returns trigger language plpgsql security definer set search_path='' as $f$
begin
 update bl_agreement_private.coser_intake_marker x set receipt_id=new.id
 where x.tenant=new.tenant_id and x.session_id=new.session_id and x.member_id=new.member_id and x.request_id=new.request_id
  and x.receipt_hmac=new.hmac and x.receipt_id is null;
 return new;
end $f$;
revoke all on function bl_agreement_private.mark_coser_insert() from public,anon,authenticated,service_role;
create trigger bl_agreement_mark_current_coser_insert after insert on public.coser_receipt
for each row execute function bl_agreement_private.mark_coser_insert();

create function bl_agreement_private.coser_receive_active(t text,s text,m text,req uuid,h text,entries jsonb,plans jsonb,priced boolean,price_revision uuid)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare saved jsonb; rid uuid; receipt_created timestamptz; item jsonb; role text; k text; expected_kind text; n int;
begin
 if jsonb_typeof(plans) is distinct from 'array' or jsonb_array_length(plans)>10 then
  raise exception 'Invalid signing scope plan' using errcode='23514';end if;
 if plans='[]'::jsonb then
  if priced then return public.coser_priced_receive(t,s,m,req,h,entries,price_revision);end if;
  return public.coser_wire_team_once_submit(t,s,m,req,h,entries);
 end if;
 begin
  insert into bl_agreement_private.coser_intake_marker(tenant,session_id,member_id,request_id,receipt_hmac) values(t,s,m,req,h);
  if priced then saved:=public.coser_priced_receive(t,s,m,req,h,entries,price_revision);
  else saved:=public.coser_wire_team_once_submit(t,s,m,req,h,entries);end if;
  if saved->>'ok'='false' then raise exception 'BL_SIGNING_COSER_REJECT' using errcode='P2A02';end if;
  if saved->>'ok' is distinct from 'true' then raise exception 'Unknown Coser receipt response' using errcode='23514';end if;
  delete from bl_agreement_private.coser_intake_marker x where (x.tenant,x.session_id,x.member_id,x.request_id)=(t,s,m,req) returning receipt_id into rid;
  if not found then raise exception 'Coser intake marker missing' using errcode='23514';end if;
  if rid is null then
   -- Actual current transaction did not INSERT; never seed any prior receipt, even if original forgot a replay flag.
   if not exists(select 1 from public.coser_receipt r where (r.tenant_id,r.session_id,r.member_id,r.request_id,r.id)=(t,s,m,req,(saved->>'receipt')::uuid) and r.hmac=h)
    then raise exception 'Unknown Coser receipt replay' using errcode='23514';end if;
   return saved||jsonb_build_object('replayed',true);
  end if;
  if rid is distinct from (saved->>'receipt')::uuid then raise exception 'Coser receipt response mismatch' using errcode='23514';end if;
  select r.created_at into receipt_created from public.coser_receipt r
  where (r.tenant_id,r.session_id,r.member_id,r.request_id,r.id)=(t,s,m,req,rid) and r.hmac=h;
  if not found then raise exception 'Missing committed receipt' using errcode='23514';end if;
  for item in select value from jsonb_array_elements(plans) loop
   k:=item->>'kind';role:=item->>'role';
   expected_kind:=case when role in ('duo-1','duo-2') then 'duo' else role end;
   if k is null or k is distinct from expected_kind or k not in ('solo','duo','talent','debut','photographer') or not entries?k
     or item->'agreement'->>'version' is distinct from entries->k->>'rule_version'
     or not exists(select 1 from public.coser_event_option o where (o.tenant_id,o.session_id,o.kind,o.rule_version,o.rule_text)=(t,s,k,item->'agreement'->>'version',item->'agreement'->>'content') for share)
     or not exists(select 1 from public.coser_entry e where (e.tenant_id,e.session_id,e.receipt_id,e.member_id,e.kind,e.rule_version)=(t,s,rid,m,k,item->'agreement'->>'version'))
    then raise exception 'Signing scope does not match committed receipt' using errcode='23514';end if;
   insert into bl_agreement_private.signing_scopes(id,tenant,session_id,registration_id,role,signer_id,signer_label,document,enabled,source_registration_created_at)
    values((item->>'scopeId')::uuid,t,s,rid::text,role,(item->>'signerId')::uuid,item->>'signerLabel',item->'agreement',true,receipt_created);
  end loop;
  select count(*) into n from bl_agreement_private.signing_scopes x where x.tenant=t and x.session_id=s and x.registration_id=rid::text and x.role in ('duo-1','duo-2');
  if n<>0 and (n<>2 or (select count(distinct x.signer_id) from bl_agreement_private.signing_scopes x where x.tenant=t and x.session_id=s and x.registration_id=rid::text and x.role in ('duo-1','duo-2'))<>2) then
   raise exception 'Duo signing roles must be independent' using errcode='23514';end if;
  return saved;
 exception when sqlstate 'P2A02' then
  if saved->>'ok'='false' then return saved;end if;raise;
 end;
end $f$;
revoke all on function bl_agreement_private.coser_receive_active(text,text,text,uuid,text,jsonb,jsonb,boolean,uuid) from public,anon,authenticated,service_role;
create function public.bl_agreement_candidate_coser_receive_active(t text,s text,m text,req uuid,h text,entries jsonb,plans jsonb)
returns jsonb language sql security definer set search_path='' as $f$
 select bl_agreement_private.coser_receive_active(t,s,m,req,h,entries,plans,false,null);
$f$;
create function public.bl_agreement_candidate_coser_priced_receive_active(p_t text,p_s text,p_m text,p_req uuid,p_h text,p_entries jsonb,p_price_revision uuid,p_signing_plans jsonb)
returns jsonb language sql security definer set search_path='' as $f$
 select bl_agreement_private.coser_receive_active(p_t,p_s,p_m,p_req,p_h,p_entries,p_signing_plans,true,p_price_revision);
$f$;
revoke all on function public.bl_agreement_candidate_coser_receive_active(text,text,text,uuid,text,jsonb,jsonb),public.bl_agreement_candidate_coser_priced_receive_active(text,text,text,uuid,text,jsonb,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.bl_agreement_candidate_coser_receive_active(text,text,text,uuid,text,jsonb,jsonb),public.bl_agreement_candidate_coser_priced_receive_active(text,text,text,uuid,text,jsonb,uuid,jsonb) to service_role;
commit;
