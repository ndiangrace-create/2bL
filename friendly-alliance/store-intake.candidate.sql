-- Staging candidate only. Connect only behind the trusted Worker; the public
-- form must pass server-side abuse checks before the Worker calls this RPC.
begin;
create table friendly_alliance.intake_receipts (
 tenant_id text not null,
 request_id uuid not null,
 payload_hash bytea not null,
 created_at timestamptz not null default now(),
 source text not null check(source in ('application','manual','import')),
 primary key (tenant_id, source, request_id)
);
alter table friendly_alliance.intake_receipts enable row level security;
revoke all on friendly_alliance.intake_receipts from public, anon, authenticated;

-- Taiwan display spelling, whitespace and full-width forms compare consistently.
create function friendly_alliance.intake_key(value text)
returns text language sql immutable strict set search_path = pg_catalog as $$
  select lower(replace(regexp_replace(normalize(value, NFKC), '[[:space:]]+', '', 'g'), '台', '臺'))
$$;
create index friendly_stores_intake_identity on friendly_alliance.stores
  (tenant_id, friendly_alliance.intake_key(city), friendly_alliance.intake_key(name), friendly_alliance.intake_key(address));

create function friendly_alliance.submit_store_application(p_tenant text, p_request_id uuid, p_application jsonb,p_source text,p_actor uuid)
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
                            'owner_name','phone','email','line_id','consignment_url','private_terms'] loop
    if p_application ? k and jsonb_typeof(p_application->k) not in ('string','null') then
      raise exception using errcode='22023', message='invalid application field';
    end if;
    value := nullif(trim(regexp_replace(coalesce(p_application->>k,''),'[[:space:]]+',' ','g')),'');
    if length(value) > (case when k in ('description','private_terms') then 1800
                            when k in ('website','consignment_url') then 1500 else 240 end) then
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
  foreach value in array array[external_form,fields->>'website'] loop
    if value is not null and (value !~ '^https://[A-Za-z0-9-]+([.][A-Za-z0-9-]+)+([/?#][^[:space:][:cntrl:]]*)?$'
       or strpos(value,chr(92))>0) then
      raise exception using errcode='22023', message='invalid website URL';
    end if;
  end loop;
  fields := fields || jsonb_build_object('kinds',kinds,'categories',categories,'public_consent',case when p_source='application' then p_application->'public_consent' else 'false'::jsonb end);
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
  insert into friendly_alliance.contacts (store_id,owner_name,phone,email,line_id)
  values (store,fields->>'owner_name',fields->>'phone',fields->>'email',fields->>'line_id');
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
revoke all on function friendly_alliance.submit_store_application(text,uuid,jsonb,text,uuid) from public, anon, authenticated;
-- Private function remains inaccessible through a browser or direct Data API.
-- Narrow public trampoline is intentionally service_role only.
create function public.friendly_submit_store_application(p_tenant text, p_request_id uuid, p_application jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
begin
  perform friendly_alliance.submit_store_application(p_tenant,p_request_id,p_application,'application',null);
  return '{"accepted":true}'::jsonb;
end;
$$;
revoke all on function public.friendly_submit_store_application(text,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.friendly_submit_store_application(text,uuid,jsonb) to service_role;

commit;
