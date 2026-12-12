-- Isolated candidate; the trusted Worker must separately verify the acting
-- tenant owner against the current 2BL authorization before invoking this RPC.
begin;
alter table friendly_alliance.stores add column review_revision integer not null default 0 check (review_revision >= 0);
alter table friendly_alliance.review_log add column action text not null default 'status'
  check (action in ('status','verify_consignment_url','intake_manual','intake_import','public_consent'));

create function friendly_alliance.review_store(p_tenant text,p_actor uuid,p_store uuid,
  p_expected_revision integer,p_action text,p_change jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare
  item friendly_alliance.stores%rowtype;
  next_status text;
  lat double precision;
  lon double precision;
  url text;
  note text;
  revision integer;
begin
  if p_tenant is distinct from 'tuibile' or p_actor is null or p_store is null
    or p_expected_revision is null or p_expected_revision < 0
    or jsonb_typeof(p_change) is distinct from 'object' or octet_length(p_change::text)>5000
    or p_action is null or p_action not in ('status','verify_consignment_url','public_consent') then
    raise exception using errcode='22023', message='invalid review';
  end if;
  if p_change ? 'note' and (jsonb_typeof(p_change->'note') is distinct from 'string' or length(p_change->>'note')>800) then
    raise exception using errcode='22023', message='invalid note';
  end if;
  note := nullif(btrim(p_change->>'note'),'');
  select s.* into item from friendly_alliance.stores s
   where s.tenant_id=p_tenant and s.id=p_store for update;
  if not found then return jsonb_build_object('outcome','not_found'); end if;
  if item.review_revision<>p_expected_revision then
    return jsonb_build_object('outcome','stale');
  end if;

  if p_action='status' then
    if (p_change - array['status','latitude','longitude','note']) <> '{}'::jsonb
      or jsonb_typeof(p_change->'status') is distinct from 'string'
      or ((p_change ? 'latitude') <> (p_change ? 'longitude')) then
      raise exception using errcode='22023', message='invalid status change';
    end if;
    next_status:=p_change->>'status';
    if next_status=item.status or not (
      (item.status='pending' and next_status in ('discussing','active','paused')) or
      (item.status='discussing' and next_status in ('active','paused')) or
      (item.status='active' and next_status='paused') or
      (item.status='paused' and next_status in ('discussing','active'))) then
      return jsonb_build_object('outcome','invalid_transition');
    end if;
    lat:=item.latitude; lon:=item.longitude;
    if p_change ? 'latitude' then
      if next_status<>'active' or jsonb_typeof(p_change->'latitude') is distinct from 'number'
        or jsonb_typeof(p_change->'longitude') is distinct from 'number'
        or (p_change->>'latitude')::numeric not between -90 and 90
        or (p_change->>'longitude')::numeric not between -180 and 180 then
        raise exception using errcode='22023', message='invalid coordinates';
      end if;
      lat:=(p_change->>'latitude')::double precision;
      lon:=(p_change->>'longitude')::double precision;
    end if;
    if next_status='active' and (not item.public_consent or lat is null or lon is null) then
      return jsonb_build_object('outcome','missing_public_requirements');
    end if;
    update friendly_alliance.stores s set status=next_status, latitude=lat, longitude=lon,
      review_revision=s.review_revision+1 where s.id=p_store returning s.review_revision into revision;
  elsif p_action='public_consent' then
    if (p_change - array['consent','note']) <> '{}'::jsonb or note is null
      or jsonb_typeof(p_change->'consent') is distinct from 'boolean' then
      raise exception using errcode='22023', message='documented consent required';
    end if;
    next_status:=case when item.status='active' and not (p_change->>'consent')::boolean
                      then 'paused' else item.status end;
    update friendly_alliance.stores s
     set public_consent=(p_change->>'consent')::boolean, status=next_status,review_revision=s.review_revision+1
     where s.id=p_store returning s.review_revision into revision;
  else
    if (p_change - array['url','note']) <> '{}'::jsonb or jsonb_typeof(p_change->'url') is distinct from 'string'
       or length(p_change->>'url') not between 1 and 1500 then
      raise exception using errcode='22023', message='invalid verification';
    end if;
    url:=p_change->>'url';
    -- Record exactly the link the owner reviewed, never the URL from a stale edit.
    update friendly_alliance.offers o set application_verified_url=url, application_verified_at=now()
     where o.store_id=p_store and o.kind='consignment' and o.application_url=url;
    if not found then return jsonb_build_object('outcome','link_changed'); end if;
    update friendly_alliance.stores s set review_revision=s.review_revision+1
     where s.id=p_store returning s.review_revision into revision;
    next_status:=item.status;
  end if;
  insert into friendly_alliance.review_log(store_id,actor_id,previous_status,next_status,note,action)
   values(p_store,p_actor,item.status,next_status,note,p_action);
  return jsonb_build_object('outcome','saved','status',next_status,'revision',revision);
end;
$$;
revoke all on function friendly_alliance.review_store(text,uuid,uuid,integer,text,jsonb) from public,anon,authenticated;
create function public.friendly_review_store(p_tenant text,p_actor uuid,p_store uuid,
  p_expected_revision integer,p_action text,p_change jsonb)
returns jsonb language sql security definer set search_path=pg_catalog as $$
  select friendly_alliance.review_store(p_tenant,p_actor,p_store,p_expected_revision,p_action,p_change)
$$;
revoke all on function public.friendly_review_store(text,uuid,uuid,integer,text,jsonb) from public,anon,authenticated;
grant execute on function public.friendly_review_store(text,uuid,uuid,integer,text,jsonb) to service_role;
commit;
