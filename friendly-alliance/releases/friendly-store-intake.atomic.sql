-- 2BL friendly-store intake only. Do not run until the exact release is approved.
begin;
set local statement_timeout='25s';
set local lock_timeout='3s';
do $precheck$
begin
 if to_regnamespace('friendly_alliance') is not null then raise exception 'Existing alliance schema needs reconciliation'; end if;
 if to_regclass('public.sessions') is null or to_regclass('public.staff') is null then raise exception '2BL base schema not found'; end if;
end
$precheck$;
-- Candidate migration: review tenant/auth integration before applying. No existing tables modified.
create schema if not exists friendly_alliance;
revoke all on schema friendly_alliance from public, anon, authenticated;
create table friendly_alliance.stores (
 id uuid primary key default gen_random_uuid(),
 tenant_id text not null check(length(trim(tenant_id))>0),
 source text not null check(source in ('manual','import','application')),
 name text not null check(length(trim(name))>0),
 city text not null, address text not null,
 latitude double precision check(latitude between -90 and 90),
 longitude double precision check(longitude between -180 and 180),
 hours text, store_type text, description text, website text,
 product_categories text[] not null default '{}',
 slug text not null,
 unique(tenant_id,slug),
 status text not null default 'pending' check(status in ('pending','discussing','active','paused')),
 public_consent boolean not null default false,
 created_at timestamptz not null default now(),
 check(status <> 'active' or (public_consent and latitude is not null and longitude is not null))
);
create table friendly_alliance.contacts (
 store_id uuid primary key references friendly_alliance.stores(id) on delete cascade,
 owner_name text, phone text, email text, line_id text, internal_notes text
);
create table friendly_alliance.offers (
 id uuid primary key default gen_random_uuid(),
 store_id uuid not null references friendly_alliance.stores(id) on delete cascade,
 kind text not null check(kind in ('consignment','rental','residency','popup','workshop','cross_promotion')),
 application_url text check(application_url ~ '^https://[^[:space:]]+$'),
 application_verified_url text,
 application_verified_at timestamptz,
 public_terms text, private_terms text, benefit text,
 benefit_start date, benefit_end date, once_per_brand boolean not null default false,
 unique(store_id,kind),
 check((application_verified_url is null) = (application_verified_at is null)),
 check(application_verified_url is null or (application_url is not null and application_verified_url=application_url)),
 check(benefit_end is null or benefit_start is null or benefit_end >= benefit_start)
);
-- An edited URL always requires a separate new verification. Switching back
-- to a previously accepted URL must not revive the old approval.
create function friendly_alliance.clear_changed_application_verification()
returns trigger language plpgsql set search_path=pg_catalog as $$
begin
  if new.application_url is distinct from old.application_url then
    new.application_verified_url := null;
    new.application_verified_at := null;
  end if;
  return new;
end;
$$;
create trigger clear_changed_application_verification
before update of application_url on friendly_alliance.offers
for each row execute function friendly_alliance.clear_changed_application_verification();
create table friendly_alliance.photos (
 id uuid primary key default gen_random_uuid(),
 store_id uuid not null references friendly_alliance.stores(id) on delete cascade,
 object_path text not null, public_consent boolean not null default false, sort_order integer not null default 0
);
create table friendly_alliance.review_log (
 id bigint generated always as identity primary key,
 store_id uuid not null references friendly_alliance.stores(id),
 actor_id uuid not null, previous_status text, next_status text not null, note text,
 created_at timestamptz not null default now()
);
create table friendly_alliance.social_outbox (
 id uuid primary key default gen_random_uuid(),
 store_id uuid not null references friendly_alliance.stores(id),
 channel text not null, event_key text not null, draft text,
 state text not null default 'draft' check(state in ('draft','approved','published','cancelled')),
 published_url text, created_at timestamptz not null default now(),
 unique(store_id,channel,event_key)
);
create index friendly_stores_city_status on friendly_alliance.stores(tenant_id,status,city);
alter table friendly_alliance.stores enable row level security;
alter table friendly_alliance.contacts enable row level security;
alter table friendly_alliance.offers enable row level security;
alter table friendly_alliance.photos enable row level security;
alter table friendly_alliance.review_log enable row level security;
alter table friendly_alliance.social_outbox enable row level security;
-- No public grants or policies. Worker must authenticate tenant and project explicit public fields.
-- Approval transaction, URL verification, storage policies and API integration remain to be implemented.

-- Candidate: install after schema.candidate.sql in an isolated DB; never auto-deploy.
-- Only the trusted Worker may call this RPC. No public table access or private fields.
create function public.friendly_map_page(p_city text,p_kind text,p_category text,p_query text,p_slug text,p_after uuid,p_limit integer)
returns jsonb language sql stable security definer set search_path=pg_catalog as $$
  select coalesce(jsonb_agg(t.payload order by t.id),'[]'::jsonb)
  from (
    select s.id,jsonb_build_object(
      'id',s.id,'slug',s.slug,'name',s.name,'city',s.city,'address',s.address,
      'latitude',s.latitude,'longitude',s.longitude,'hours',s.hours,'store_type',s.store_type,
      'description',s.description,'website',s.website,'product_categories',s.product_categories,
      'tenant_id',s.tenant_id,'status',s.status,'public_consent',s.public_consent,
      'offers',coalesce((select jsonb_agg(jsonb_build_object(
        'kind',o.kind,'application_url',case
          when o.application_verified_at is not null and o.application_verified_url=o.application_url
          then o.application_url else null end,'public_terms',o.public_terms,
        'benefit',o.benefit,'benefit_start',o.benefit_start,'benefit_end',o.benefit_end
      ) order by o.kind) from friendly_alliance.offers o where o.store_id=s.id),'[]'::jsonb),
      'photos',coalesce((select jsonb_agg(jsonb_build_object(
        'object_path',p.object_path,'public_consent',true,'sort_order',p.sort_order
      ) order by p.sort_order,p.id) from friendly_alliance.photos p where p.store_id=s.id and p.public_consent),'[]'::jsonb)
    ) payload
    from friendly_alliance.stores s
    where s.tenant_id='tuibile' and s.status='active' and s.public_consent
      and s.latitude is not null and s.longitude is not null
      and (p_after is null or s.id>p_after)
      and (coalesce(p_city,'')='' or replace(s.city,'臺','台')=replace(p_city,'臺','台'))
      and (coalesce(p_slug,'')='' or s.slug=p_slug)
      and (coalesce(p_kind,'')='' or exists(select 1 from friendly_alliance.offers o where o.store_id=s.id and o.kind=p_kind
        and (o.kind<>'consignment' or (o.application_verified_at is not null and o.application_verified_url=o.application_url))))
      and (coalesce(p_category,'')='' or p_category=any(s.product_categories))
      and (coalesce(p_query,'')='' or strpos(lower(concat_ws(' ',s.name,s.city,s.address,s.description,array_to_string(s.product_categories,' '))),lower(left(p_query,100)))>0)
    order by s.id
    limit greatest(1,least(coalesce(p_limit,51),101))
  ) t;
$$;
revoke all on function public.friendly_map_page(text,text,text,text,text,uuid,integer) from public,anon,authenticated;
grant execute on function public.friendly_map_page(text,text,text,text,text,uuid,integer) to service_role;
create index friendly_stores_public_page on friendly_alliance.stores(tenant_id,id) where status='active' and public_consent;

-- Staging candidate only. Connect only behind the trusted Worker; the public
-- form must pass server-side abuse checks before the Worker calls this RPC.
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


-- Isolated candidate; the trusted Worker must separately verify the acting
-- tenant owner against the current 2BL authorization before invoking this RPC.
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

-- Install after the review candidate; trusted Worker only.
create function public.friendly_add_store_rows(p_tenant text,p_actor uuid,p_source text,p_rows jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare
  row_data jsonb;
  row_result jsonb;
  results jsonb := '[]'::jsonb;
  row_no integer := 0;
  key uuid;
begin
  if p_tenant is distinct from 'tuibile' or p_actor is null or p_source is null or p_source not in ('manual','import')
     or jsonb_typeof(p_rows) is distinct from 'array' or octet_length(p_rows::text)>320000 then
    raise exception using errcode='22023',message='invalid store batch';
  end if;
  if jsonb_array_length(p_rows) not between 1 and 100
     or (p_source='manual' and jsonb_array_length(p_rows)<>1) then
    raise exception using errcode='22023',message='invalid store batch count';
  end if;
  -- All owner batches acquire one lock to avoid inversions between overlapping
  -- lists. The existing per-store lock handles races with public submissions.
  perform pg_advisory_xact_lock(hashtextextended('friendly-alliance-owner-batch:'||p_tenant,0));
  for row_data in select value from jsonb_array_elements(p_rows) loop
    row_no:=row_no+1;
    begin
      if jsonb_typeof(row_data) is distinct from 'object'
         or (row_data-array['request_id','shop']) <> '{}'::jsonb
         or coalesce(row_data->>'request_id','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
        raise exception using errcode='22023',message='invalid row';
      end if;
      key:=(row_data->>'request_id')::uuid;
      row_result:=friendly_alliance.submit_store_application(p_tenant,key,row_data->'shop',p_source,p_actor);
      results:=results||jsonb_build_array(jsonb_build_object('row',row_no,'outcome',row_result->>'outcome'));
    exception
      when invalid_parameter_value then
        results:=results||jsonb_build_array(jsonb_build_object('row',row_no,'outcome','invalid'));
    end;
  end loop;
  return jsonb_build_object('rows',results);
end;
$$;
revoke all on function public.friendly_add_store_rows(text,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.friendly_add_store_rows(text,uuid,text,jsonb) to service_role;

-- Isolated candidate: the Worker must verify fresh tenant-wide owner access.
create index friendly_store_owner_queue
 on friendly_alliance.stores(tenant_id,status,id);

create function public.friendly_store_admin_read(p_tenant text,p_actor uuid,p_status text,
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
     'owner_name',c.owner_name,'phone',c.phone,'email',c.email,'line_id',c.line_id,'internal_notes',c.internal_notes) end,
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
revoke all on function public.friendly_store_admin_read(text,uuid,text,uuid,integer,uuid) from public,anon,authenticated;
grant execute on function public.friendly_store_admin_read(text,uuid,text,uuid,integer,uuid) to service_role;
create index friendly_review_log_by_store
 on friendly_alliance.review_log(store_id,id desc);

do $acl$
begin
 if has_schema_privilege('anon','friendly_alliance','USAGE')
  or has_schema_privilege('authenticated','friendly_alliance','USAGE')
  or has_function_privilege('anon','public.friendly_submit_store_application(text,uuid,jsonb)','EXECUTE')
  or has_function_privilege('authenticated','public.friendly_submit_store_application(text,uuid,jsonb)','EXECUTE')
  or not has_function_privilege('service_role','public.friendly_submit_store_application(text,uuid,jsonb)','EXECUTE')
 then raise exception 'Unexpected intake permissions'; end if;
end
$acl$;
commit;
