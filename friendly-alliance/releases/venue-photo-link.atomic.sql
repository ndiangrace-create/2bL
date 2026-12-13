-- Additive follow-up to deployed friendly-store-intake.atomic.sql. Apply only after audited baseline verification.
-- Do not drop tables or reset receipts; no public projection is changed.
begin;
alter table friendly_alliance.contacts add column if not exists venue_photo_url text;
create or replace function friendly_alliance.submit_store_application(p_tenant text, p_request_id uuid, p_application jsonb,p_source text,p_actor uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  k text;
  fields jsonb := '{}'::jsonb;
  value text;
  kinds text[];
  categories text[];
  external_form text;
  payload_hash bytea;
  recorded_hash bytea;
  store uuid := gen_random_uuid();
begin
  if p_tenant is distinct from 'tuibile' or p_request_id is null
     or p_source is null or p_source not in ('application','manual','import')
     or ((p_source='application') <> (p_actor is null))
     or jsonb_typeof(p_application) is distinct from 'object'
     or octet_length(p_application::text) > 14000 then
    raise exception using errcode='22023', message='invalid application';
  end if;

  foreach k in array array['name','city','address','hours','store_type','description','website',
                            'owner_name','phone','email','line_id','consignment_url','private_terms','venue_photo_url'] loop
    if p_application ? k and jsonb_typeof(p_application->k) not in ('string','null') then
      raise exception using errcode='22023', message='invalid application field';
    end if;
    value := nullif(trim(regexp_replace(coalesce(p_application->>k,''),'[[:space:]]+',' ','g')),'');
    if length(value) > (case when k in ('description','private_terms') then 1800
                            when k in ('website','consignment_url','venue_photo_url') then 1500 else 240 end) then
      raise exception using errcode='22023', message='application field too long';
    end if;
    fields := fields || jsonb_build_object(k,value);
  end loop;
  if fields->>'name' is null or fields->>'address' is null 
     or (p_source='application' and (fields->>'owner_name' is null
       or coalesce(fields->>'phone',fields->>'email',fields->>'line_id') is null
       or jsonb_typeof(p_application->'public_consent') is distinct from 'boolean'
       or jsonb_typeof(p_application->'kinds') is distinct from 'array'))
     or (p_application ? 'public_consent' and jsonb_typeof(p_application->'public_consent') <> 'boolean')
     or (p_application ? 'kinds' and jsonb_typeof(p_application->'kinds') <> 'array')
     or (p_application ? 'categories' and jsonb_typeof(p_application->'categories') <> 'array') then
    raise exception using errcode='22023', message='incomplete application';
  end if;
  fields := fields || jsonb_build_object('city', replace(fields->>'city','台','臺'));
  if coalesce(fields->>'city','') <> all(array['臺北市','新北市','基隆市','桃園市','新竹市','新竹縣',
      '苗栗縣','臺中市','彰化縣','南投縣','雲林縣','嘉義市','嘉義縣','臺南市','高雄市','屏東縣',
      '宜蘭縣','花蓮縣','臺東縣','澎湖縣','金門縣','連江縣']) then
    raise exception using errcode='22023', message='invalid city';
  end if;
  if coalesce(jsonb_array_length(p_application->'kinds'),0) not between (case when p_source='application' then 1 else 0 end) and 6
     or coalesce(jsonb_array_length(p_application->'categories'),0)>12
     or exists (select 1 from jsonb_array_elements(p_application->'kinds') e
              where jsonb_typeof(e)<>'string' or e#>>'{}' not in ('consignment','rental','residency','popup','workshop','cross_promotion'))
     or exists (select 1 from jsonb_array_elements(p_application->'categories') e
              where jsonb_typeof(e)<>'string' or length(trim(e#>>'{}')) not between 1 and 40) then
    raise exception using errcode='22023', message='invalid collaboration types or categories';
  end if;
  select coalesce(array_agg(distinct e order by e),'{}') into kinds from jsonb_array_elements_text(p_application->'kinds') e;
  select coalesce(array_agg(distinct trim(e) order by trim(e)),'{}') into categories
    from jsonb_array_elements_text(p_application->'categories') e;

  external_form := fields->>'consignment_url';
  if external_form is not null and not ('consignment'=any(kinds)) then
    raise exception using errcode='22023', message='unexpected consignment URL';
  end if;
  foreach value in array array[external_form,fields->>'website',fields->>'venue_photo_url'] loop
    if value is not null and (value !~ '^https://[A-Za-z0-9-]+([.][A-Za-z0-9-]+)+([/?#][^[:space:][:cntrl:]]*)?$'
       or strpos(value,chr(92))>0) then
      raise exception using errcode='22023', message='invalid website URL';
    end if;
  end loop;
  fields := fields || jsonb_build_object('kinds',kinds,'categories',categories,'public_consent',case when p_source='application' then p_application->'public_consent' else 'false'::jsonb end);
  -- Preserve existing receipt hashes for old or empty photo fields.
  if fields->>'venue_photo_url' is null then fields := fields - 'venue_photo_url'; end if;
  payload_hash := sha256(convert_to(fields::text,'UTF8'));
  insert into friendly_alliance.intake_receipts (tenant_id,source,request_id,payload_hash) values (p_tenant,p_source,p_request_id,payload_hash)
    on conflict (tenant_id,source,request_id) do nothing;
  if not found then
    select r.payload_hash into recorded_hash from friendly_alliance.intake_receipts r
      where r.tenant_id=p_tenant and r.source=p_source and r.request_id=p_request_id;
    if recorded_hash is distinct from payload_hash then
      raise exception using errcode='22023', message='request ID already used';
    end if;
    return jsonb_build_object('outcome','replayed');
  end if;

  -- Serializes simultaneous requests for the same shop, without exposing
  -- whether there is already a private submission or public listing.
  perform pg_advisory_xact_lock(hashtextextended(jsonb_build_array(p_tenant,
    friendly_alliance.intake_key(fields->>'city'),friendly_alliance.intake_key(fields->>'name'),
    friendly_alliance.intake_key(fields->>'address'))::text,0));
  if exists(select 1 from friendly_alliance.stores s where s.tenant_id=p_tenant
       and friendly_alliance.intake_key(s.city)=friendly_alliance.intake_key(fields->>'city')
       and friendly_alliance.intake_key(s.name)=friendly_alliance.intake_key(fields->>'name')
       and friendly_alliance.intake_key(s.address)=friendly_alliance.intake_key(fields->>'address')) then
    return jsonb_build_object('outcome','duplicate');
  end if;

  insert into friendly_alliance.stores (id,tenant_id,source,name,city,address,hours,store_type,description,website,
    product_categories,slug,status,public_consent)
  values (store,p_tenant,p_source,fields->>'name',fields->>'city',fields->>'address',
    fields->>'hours',fields->>'store_type',fields->>'description',fields->>'website',
    categories,'shop-'||replace(store::text,'-',''),'pending',(fields->>'public_consent')::boolean);
  insert into friendly_alliance.contacts (store_id,owner_name,phone,email,line_id,venue_photo_url)
  values (store,fields->>'owner_name',fields->>'phone',fields->>'email',fields->>'line_id',fields->>'venue_photo_url');
  insert into friendly_alliance.offers (store_id,kind,application_url,private_terms)
  select store, kind, case when kind='consignment' then external_form end, fields->>'private_terms'
  from unnest(kinds) kind;
  if p_actor is not null then
    insert into friendly_alliance.review_log(store_id,actor_id,previous_status,next_status,action)
    values (store,p_actor,null,'pending',case when p_source='manual' then 'intake_manual' else 'intake_import' end);
  end if;
  return jsonb_build_object('outcome','added');
end;
$$;
create or replace function public.friendly_store_admin_read(p_tenant text,p_actor uuid,p_status text,
 p_after uuid,p_limit integer,p_id uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare result jsonb;
begin
 if p_tenant is distinct from 'tuibile' or p_actor is null
   or p_status is null or p_status not in ('pending','discussing','active','paused')
   or p_limit is null or p_limit not between 1 and 51
   or (p_id is not null and p_after is not null) then
  raise exception using errcode='22023', message='invalid admin store query';
 end if;
 if p_id is null then
  select coalesce(jsonb_agg(q.payload order by q.id),'[]'::jsonb) into result
  from (
   select s.id,jsonb_build_object('id',s.id,'name',s.name,'city',s.city,'source',s.source,'status',s.status,
     'revision',s.review_revision,'consent',s.public_consent,'created_at',s.created_at) as payload
   from friendly_alliance.stores s
   where s.tenant_id=p_tenant and s.status=p_status and (p_after is null or s.id>p_after)
   order by s.id limit p_limit
  ) q;
  return jsonb_build_object('rows',result);
 end if;

 select jsonb_build_object('id',s.id,'name',s.name,'city',s.city,'address',s.address,
   'latitude',s.latitude,'longitude',s.longitude,'slug',s.slug,'hours',s.hours,'store_type',s.store_type,
   'description',s.description,'website',s.website,'product_categories',s.product_categories,
   'source',s.source,'status',s.status,'revision',s.review_revision,'consent',s.public_consent,
   'contact',case when c.store_id is null then null else jsonb_build_object(
     'owner_name',c.owner_name,'phone',c.phone,'email',c.email,'line_id',c.line_id,'internal_notes',c.internal_notes,'venue_photo_url',c.venue_photo_url) end,
   'offers',coalesce((select jsonb_agg(jsonb_build_object('kind',o.kind,'application_url',o.application_url,
     'verified',o.application_verified_url is not null and o.application_verified_url=o.application_url,
     'private_terms',o.private_terms,'public_terms',o.public_terms,'benefit',o.benefit,'benefit_start',o.benefit_start,
     'benefit_end',o.benefit_end,'once_per_brand',o.once_per_brand) order by o.kind)
     from friendly_alliance.offers o where o.store_id=s.id),'[]'::jsonb),
   'recent_reviews',coalesce((select jsonb_agg(h.payload order by h.id desc)
     from (select l.id,jsonb_build_object('action',l.action,'previous_status',l.previous_status,
       'next_status',l.next_status,'note',l.note,'created_at',l.created_at) payload
       from friendly_alliance.review_log l where l.store_id=s.id order by l.id desc limit 20) h),'[]'::jsonb))
 into result
 from friendly_alliance.stores s left join friendly_alliance.contacts c on c.store_id=s.id
 where s.tenant_id=p_tenant and s.id=p_id;
 return jsonb_build_object('store',result);
end;
$$;
revoke all on function friendly_alliance.submit_store_application(text,uuid,jsonb,text,uuid) from public, anon, authenticated;
revoke all on function public.friendly_store_admin_read(text,uuid,text,uuid,integer,uuid) from public,anon,authenticated;
grant execute on function public.friendly_store_admin_read(text,uuid,text,uuid,integer,uuid) to service_role;
commit;
