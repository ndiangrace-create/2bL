-- Candidate wrapper for the tracked team-once receive RPC. NOT a live migration.
-- No change in existing receipt / capacity / finance; call existing RPC inside
-- same transaction, create scopes only for brand-new receipt, never on replay.
begin;
create function public.bl_agreement_candidate_coser_receive(t text,s text,m text,req uuid,h text,entries jsonb,plans jsonb)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare saved jsonb; rid uuid; receipt_created timestamptz; item jsonb; role text; k text; expected_kind text; n int;
begin
 if jsonb_typeof(plans) is distinct from 'array' or jsonb_array_length(plans)>10 then
  raise exception 'Invalid signing scope plan' using errcode='23514';
 end if;
 saved:=public.coser_wire_team_once_submit(t,s,m,req,h,entries);
 if not coalesce((saved->>'ok')::boolean,false) or coalesce((saved->>'replayed')::boolean,false) then return saved; end if;
 rid:=(saved->>'receipt')::uuid;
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
 -- If a duo is eligible for electronic signing, insist on both distinct signer roles.
 select count(*) into n from bl_agreement_private.signing_scopes x where x.tenant=t and x.session_id=s and x.registration_id=rid::text and x.role in ('duo-1','duo-2');
 if n<>0 and (n<>2 or (select count(distinct x.signer_id) from bl_agreement_private.signing_scopes x where x.tenant=t and x.session_id=s and x.registration_id=rid::text and x.role in ('duo-1','duo-2'))<>2) then
   raise exception 'Duo signing roles must be independent' using errcode='23514';
 end if;
 return saved;
end
$f$;
revoke all on function public.bl_agreement_candidate_coser_receive(text,text,text,uuid,text,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.bl_agreement_candidate_coser_receive(text,text,text,uuid,text,jsonb,jsonb) to service_role;
commit;
