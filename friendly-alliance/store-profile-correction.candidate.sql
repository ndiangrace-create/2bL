-- Additive candidate: audited correction of private/unlisted public profile.
-- Never modifies contacts, offers, intake receipts, photo objects or legacy booking.
begin;
alter table friendly_alliance.review_log drop constraint review_log_action_check,
 add constraint review_log_action_check check (action in ('status','verify_consignment_url','intake_manual','intake_import','public_consent','correct_consignment_url','correct_profile'));

create function public.friendly_correct_store_profile(p_tenant text,p_actor uuid,p_store uuid,p_expected_revision integer,p_change jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare
 item friendly_alliance.stores%rowtype;
 fields jsonb:='{}'::jsonb;
 k text;
 v text;
 categories text[];
 note text;
 moved boolean;
 revision integer;
begin
 if p_tenant is distinct from 'tuibile' or p_actor is null or p_store is null
  or p_expected_revision is null or p_expected_revision<0 or p_expected_revision>=2147483647
  or jsonb_typeof(p_change) is distinct from 'object' or octet_length(p_change::text)>14000
  or (p_change-array['name','city','address','hours','store_type','description','website','categories','note'])<>'{}'::jsonb
  or jsonb_typeof(p_change->'note') is distinct from 'string'
  or length(p_change->>'note')>800 then
  raise exception using errcode='22023', message='invalid profile correction';
 end if;
 note:=nullif(btrim(p_change->>'note'),'');
 if note is null then raise exception using errcode='22023', message='documented correction required'; end if;
 foreach k in array array['name','city','address','hours','store_type','description','website'] loop
  if jsonb_typeof(p_change->k) is distinct from 'string' then
   raise exception using errcode='22023', message='invalid profile field';
  end if;
  v:=nullif(trim(regexp_replace(p_change->>k,'[[:space:]]+',' ','g')),'');
  if length(v)>(case when k='description' then 1800 when k='website' then 1500 else 240 end) then
   raise exception using errcode='22023', message='profile field too long';
  end if;
  fields:=fields||jsonb_build_object(k,v);
 end loop;
 fields:=fields||jsonb_build_object('city',replace(fields->>'city','台','臺'));
 if fields->>'name' is null or fields->>'address' is null
  or coalesce(fields->>'city','')<>all(array['臺北市','新北市','基隆市','桃園市','新竹市','新竹縣',
    '苗栗縣','臺中市','彰化縣','南投縣','雲林縣','嘉義市','嘉義縣','臺南市','高雄市','屏東縣',
    '宜蘭縣','花蓮縣','臺東縣','澎湖縣','金門縣','連江縣']) then
  raise exception using errcode='22023', message='invalid profile identity';
 end if;
 if jsonb_typeof(p_change->'categories') is distinct from 'array' then
  raise exception using errcode='22023', message='invalid profile categories';
 end if;
 if jsonb_array_length(p_change->'categories')>12 or exists(
  select 1 from jsonb_array_elements(p_change->'categories') e
  where jsonb_typeof(e)<>'string' or length(trim(e#>>'{}')) not between 1 and 40) then
  raise exception using errcode='22023', message='invalid profile categories';
 end if;
 select coalesce(array_agg(distinct trim(e) order by trim(e)),'{}') into categories
  from jsonb_array_elements_text(p_change->'categories') e;
 v:=fields->>'website';
 if v is not null and (v !~ '^https://[A-Za-z0-9-]+([.][A-Za-z0-9-]+)+([/?#][^[:space:][:cntrl:]]*)?$' or strpos(v,chr(92))>0) then
  raise exception using errcode='22023', message='invalid profile website';
 end if;
 select s.* into item from friendly_alliance.stores s where s.tenant_id=p_tenant and s.id=p_store for update;
 if not found then return jsonb_build_object('outcome','not_found'); end if;
 if item.review_revision<>p_expected_revision then return jsonb_build_object('outcome','stale'); end if;
 if item.status='active' then return jsonb_build_object('outcome','invalid_transition'); end if;
 if row(item.name,item.city,item.address,item.hours,item.store_type,item.description,item.website,item.product_categories)
  is not distinct from row(fields->>'name',fields->>'city',fields->>'address',fields->>'hours',fields->>'store_type',fields->>'description',fields->>'website',categories) then
  raise exception using errcode='22023', message='unchanged profile';
 end if;
 -- Use the same identity lock as intake so concurrent additions cannot race
 -- this correction into the same normalized identity.
 perform pg_advisory_xact_lock(hashtextextended(jsonb_build_array(p_tenant,
  friendly_alliance.intake_key(fields->>'city'),friendly_alliance.intake_key(fields->>'name'),
  friendly_alliance.intake_key(fields->>'address'))::text,0));
 if exists(select 1 from friendly_alliance.stores s where s.tenant_id=p_tenant and s.id<>p_store
  and friendly_alliance.intake_key(s.city)=friendly_alliance.intake_key(fields->>'city')
  and friendly_alliance.intake_key(s.name)=friendly_alliance.intake_key(fields->>'name')
  and friendly_alliance.intake_key(s.address)=friendly_alliance.intake_key(fields->>'address')) then
  return jsonb_build_object('outcome','duplicate');
 end if;
 moved:=row(item.city,item.address) is distinct from row(fields->>'city',fields->>'address');
 update friendly_alliance.stores s set name=fields->>'name',city=fields->>'city',address=fields->>'address',
  hours=fields->>'hours',store_type=fields->>'store_type',description=fields->>'description',website=fields->>'website',
  product_categories=categories,latitude=case when moved then null else s.latitude end,
  longitude=case when moved then null else s.longitude end,public_consent=false,review_revision=s.review_revision+1
  where s.id=p_store returning s.review_revision into revision;
 insert into friendly_alliance.review_log(store_id,actor_id,previous_status,next_status,note,action)
  values(p_store,p_actor,item.status,item.status,note,'correct_profile');
 return jsonb_build_object('outcome','saved','status',item.status,'revision',revision);
end;
$$;
revoke all on function public.friendly_correct_store_profile(text,uuid,uuid,integer,jsonb) from public,anon,authenticated;
grant execute on function public.friendly_correct_store_profile(text,uuid,uuid,integer,jsonb) to service_role;
commit;
