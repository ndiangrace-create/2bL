-- Additive, isolated candidate; never apply to production without authorization.
-- Existing review RPC and original intake receipts remain unchanged.
begin;
alter table friendly_alliance.review_log drop constraint review_log_action_check,
 add constraint review_log_action_check check (action in ('status','verify_consignment_url','intake_manual','intake_import','public_consent','correct_consignment_url'));

create function public.friendly_correct_store_consignment(p_tenant text,p_actor uuid,p_store uuid,p_expected_revision integer,p_change jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare
 item friendly_alliance.stores%rowtype;
 new_url text;
 old_url text;
 note text;
 revision integer;
begin
 if p_tenant is distinct from 'tuibile' or p_actor is null or p_store is null
  or p_expected_revision is null or p_expected_revision<0 or p_expected_revision>=2147483647
  or jsonb_typeof(p_change) is distinct from 'object' or octet_length(p_change::text)>10000
  or (p_change-array['url','note'])<>'{}'::jsonb
  or jsonb_typeof(p_change->'url') is distinct from 'string'
  or jsonb_typeof(p_change->'note') is distinct from 'string'
  or length(p_change->>'url')>1500 or length(p_change->>'note')>800 then
  raise exception using errcode='22023', message='invalid correction';
 end if;
 new_url:=nullif(btrim(p_change->>'url'),'');
 note:=nullif(btrim(p_change->>'note'),'');
 if note is null or (new_url is not null and
  (new_url !~ '^https://[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+([/?#][^[:space:][:cntrl:]]*)?$'
   or strpos(new_url,chr(92))>0)) then
  raise exception using errcode='22023', message='invalid correction URL or note';
 end if;
 select s.* into item from friendly_alliance.stores s
  where s.tenant_id=p_tenant and s.id=p_store for update;
 if not found then return jsonb_build_object('outcome','not_found'); end if;
 if item.review_revision<>p_expected_revision then return jsonb_build_object('outcome','stale'); end if;
 if item.status='active' then return jsonb_build_object('outcome','invalid_transition'); end if;
 select o.application_url into old_url from friendly_alliance.offers o
  where o.store_id=p_store and o.kind='consignment' for update;
 if not found then return jsonb_build_object('outcome','not_found'); end if;
 if new_url is not distinct from old_url then
  raise exception using errcode='22023', message='unchanged URL';
 end if;
 -- The baseline trigger also clears verification; clear explicitly so a prior
 -- approval can never be inherited, even when reverting to an old URL.
 update friendly_alliance.offers set application_url=new_url,application_verified_url=null,application_verified_at=null
  where store_id=p_store and kind='consignment';
 update friendly_alliance.stores s set review_revision=s.review_revision+1
  where s.id=p_store returning s.review_revision into revision;
 insert into friendly_alliance.review_log(store_id,actor_id,previous_status,next_status,note,action)
  values(p_store,p_actor,item.status,item.status,note,'correct_consignment_url');
 return jsonb_build_object('outcome','saved','status',item.status,'revision',revision);
end;
$$;
revoke all on function public.friendly_correct_store_consignment(text,uuid,uuid,integer,jsonb) from public,anon,authenticated;
grant execute on function public.friendly_correct_store_consignment(text,uuid,uuid,integer,jsonb) to service_role;
commit;
