-- Additive owner-only offer import, based on the exact reviewed venue-photo intake RPC.
begin;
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
  details jsonb := '{}'::jsonb;
  detail record;
  detail_fields jsonb;
  detail_value text;
  start_value date;
  end_value date;
  once_value boolean;
begin
  if p_tenant is distinct from 'tuibile' or p_request_id is null
     or p_source is null or p_source not in ('application','manual','import')
     or ((p_source='application') <> (p_actor is null))
     or jsonb_typeof(p_application) is distinct from 'object'
     or octet_length(p_application::text) > (case when p_source='import' then 42000 else 14000 end) then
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

  -- Explicit offer columns are reserved for owner batch intake. Do not
  -- infer a kind, trust imported consent, or alter old receipt hashes.
  if p_application ? 'offer_details' then
    if p_source<>'import' or jsonb_typeof(p_application->'offer_details') is distinct from 'object' then
      raise exception using errcode='22023', message='invalid imported offer details';
    end if;
    for detail in select e.key,e.value from jsonb_each(p_application->'offer_details') as e loop
      if not (detail.key=any(kinds)) or jsonb_typeof(detail.value) is distinct from 'object'
         or (detail.value-array['private_terms','public_terms','benefit','benefit_start','benefit_end','once_per_brand'])<>'{}'::jsonb then
        raise exception using errcode='22023', message='invalid imported offer kind';
      end if;
      detail_fields:='{}'::jsonb;
      foreach k in array array['private_terms','public_terms','benefit','benefit_start','benefit_end'] loop
        if detail.value ? k then
          if jsonb_typeof(detail.value->k) is distinct from 'string' then
            raise exception using errcode='22023', message='invalid imported offer field';
          end if;
          detail_value:=nullif(btrim(detail.value->>k),'');
          if length(detail_value)>(case when k in ('benefit_start','benefit_end') then 10 else 1800 end) then
            raise exception using errcode='22023', message='imported offer field too long';
          end if;
          if k in ('benefit_start','benefit_end') and detail_value is not null and detail_value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
            raise exception using errcode='22023', message='invalid imported benefit date';
          end if;
          if detail_value is not null then detail_fields:=detail_fields||jsonb_build_object(k,detail_value); end if;
        end if;
      end loop;
      if detail.value ? 'once_per_brand' and jsonb_typeof(detail.value->'once_per_brand') is distinct from 'boolean' then
        raise exception using errcode='22023', message='invalid imported benefit limit';
      end if;
      once_value:=coalesce((detail.value->>'once_per_brand')::boolean,false);
      if detail.value ? 'once_per_brand' then detail_fields:=detail_fields||jsonb_build_object('once_per_brand',once_value); end if;
      begin
        start_value:=(detail_fields->>'benefit_start')::date;
        end_value:=(detail_fields->>'benefit_end')::date;
      exception when datetime_field_overflow or invalid_datetime_format then
        raise exception using errcode='22023', message='invalid imported benefit date';
      end;
      if (start_value is not null and end_value is not null and start_value>end_value)
        or (detail_fields->>'benefit' is null and (start_value is not null or end_value is not null or once_value)) then
        raise exception using errcode='22023', message='invalid imported benefit period';
      end if;
      if detail_fields<>'{}'::jsonb then details:=details||jsonb_build_object(detail.key,detail_fields); end if;
    end loop;
  end if;
  if details<>'{}'::jsonb then fields:=fields||jsonb_build_object('offer_details',details); end if;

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
  insert into friendly_alliance.offers (store_id,kind,application_url,private_terms,public_terms,benefit,benefit_start,benefit_end,once_per_brand)
  select store, knd, case when knd='consignment' then external_form end,
    coalesce(details->knd->>'private_terms',fields->>'private_terms'),details->knd->>'public_terms',
    details->knd->>'benefit',(details->knd->>'benefit_start')::date,(details->knd->>'benefit_end')::date,
    coalesce((details->knd->>'once_per_brand')::boolean,false)
  from unnest(kinds) as kind_list(knd);
  if p_actor is not null then
    insert into friendly_alliance.review_log(store_id,actor_id,previous_status,next_status,action)
    values (store,p_actor,null,'pending',case when p_source='manual' then 'intake_manual' else 'intake_import' end);
  end if;
  return jsonb_build_object('outcome','added');
end;
$$;
revoke all on function friendly_alliance.submit_store_application(text,uuid,jsonb,text,uuid) from public,anon,authenticated;
commit;
