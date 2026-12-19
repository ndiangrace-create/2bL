-- Additive candidate: audited correction of private/unlisted public profile.
-- Audited profile, offer and private contact corrections; never changes intake receipts, photo objects or legacy booking.
begin;
alter table friendly_alliance.review_log drop constraint review_log_action_check,
 add constraint review_log_action_check check (action in ('status','verify_consignment_url','intake_manual','intake_import','public_consent','correct_consignment_url','correct_profile','correct_offer','correct_contact','remove_offer'));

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
-- Revision-locked per-kind edit. Never change the separate verified URL.
create function public.friendly_correct_store_offer(p_tenant text,p_actor uuid,p_store uuid,p_expected_revision integer,p_change jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare
 item friendly_alliance.stores%rowtype;
 k text; v text; kind_value text; note_value text;
 private_value text; public_value text; benefit_value text;
 start_value date; end_value date; once_value boolean; revision integer;
begin
 if p_tenant is distinct from 'tuibile' or p_actor is null or p_store is null
  or p_expected_revision is null or p_expected_revision<0 or p_expected_revision>=2147483647
  or jsonb_typeof(p_change) is distinct from 'object' or octet_length(p_change::text)>24000
  or (p_change-array['kind','private_terms','public_terms','benefit','benefit_start','benefit_end','once_per_brand','note'])<>'{}'::jsonb
  or jsonb_typeof(p_change->'once_per_brand') is distinct from 'boolean' then
  raise exception using errcode='22023',message='invalid offer correction';
 end if;
 foreach k in array array['kind','private_terms','public_terms','benefit','benefit_start','benefit_end','note'] loop
  if jsonb_typeof(p_change->k) is distinct from 'string' then
   raise exception using errcode='22023',message='invalid offer field';
  end if;
  v:=p_change->>k;
  if length(v)>(case when k='note' then 800 when k='kind' then 40 when k in ('benefit_start','benefit_end') then 10 else 1800 end) then
   raise exception using errcode='22023',message='offer field too long';
  end if;
 end loop;
 kind_value:=p_change->>'kind'; note_value:=nullif(btrim(p_change->>'note'),'');
 if kind_value not in ('consignment','rental','residency','popup','workshop','cross_promotion') or note_value is null then
  raise exception using errcode='22023',message='invalid offer kind or missing note';
 end if;
 private_value:=nullif(btrim(p_change->>'private_terms'),'');
 public_value:=nullif(btrim(p_change->>'public_terms'),'');
 benefit_value:=nullif(btrim(p_change->>'benefit'),'');
 once_value:=(p_change->>'once_per_brand')::boolean;
 foreach k in array array['benefit_start','benefit_end'] loop
  v:=p_change->>k;
  if v<>'' and v !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
   raise exception using errcode='22023',message='invalid benefit date';
  end if;
 end loop;
 begin
  start_value:=nullif(p_change->>'benefit_start','')::date;
  end_value:=nullif(p_change->>'benefit_end','')::date;
 exception when datetime_field_overflow or invalid_datetime_format then
  raise exception using errcode='22023',message='invalid benefit date';
 end;
 if (start_value is not null and end_value is not null and start_value>end_value)
  or (benefit_value is null and (start_value is not null or end_value is not null or once_value)) then
  raise exception using errcode='22023',message='invalid benefit period';
 end if;
 select s.* into item from friendly_alliance.stores s where s.tenant_id=p_tenant and s.id=p_store for update;
 if not found then return jsonb_build_object('outcome','not_found'); end if;
 if item.review_revision<>p_expected_revision then return jsonb_build_object('outcome','stale'); end if;
 if item.status='active' then return jsonb_build_object('outcome','invalid_transition'); end if;
 if exists(select 1 from friendly_alliance.offers o where o.store_id=p_store and o.kind=kind_value
  and row(o.private_terms,o.public_terms,o.benefit,o.benefit_start,o.benefit_end,o.once_per_brand)
  is not distinct from row(private_value,public_value,benefit_value,start_value,end_value,once_value)) then
  raise exception using errcode='22023',message='unchanged offer';
 end if;
 insert into friendly_alliance.offers(store_id,kind,private_terms,public_terms,benefit,benefit_start,benefit_end,once_per_brand)
 values(p_store,kind_value,private_value,public_value,benefit_value,start_value,end_value,once_value)
 on conflict(store_id,kind) do update set private_terms=excluded.private_terms,public_terms=excluded.public_terms,
 benefit=excluded.benefit,benefit_start=excluded.benefit_start,benefit_end=excluded.benefit_end,once_per_brand=excluded.once_per_brand;
 update friendly_alliance.stores s set public_consent=false,review_revision=s.review_revision+1
  where s.id=p_store returning s.review_revision into revision;
 insert into friendly_alliance.review_log(store_id,actor_id,previous_status,next_status,note,action)
 values(p_store,p_actor,item.status,item.status,note_value,'correct_offer');
 return jsonb_build_object('outcome','saved','status',item.status,'revision',revision);
end;
$$;
revoke all on function public.friendly_correct_store_offer(text,uuid,uuid,integer,jsonb) from public,anon,authenticated;
grant execute on function public.friendly_correct_store_offer(text,uuid,uuid,integer,jsonb) to service_role;
-- Private contact correction: never changes public fields or photo authorization.
create function public.friendly_correct_store_contact(p_tenant text,p_actor uuid,p_store uuid,p_expected_revision integer,p_change jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare
 item friendly_alliance.stores%rowtype;
 old_contact friendly_alliance.contacts%rowtype;
 fields jsonb:='{}'::jsonb;
 k text; v text; note_value text; revision integer;
begin
 if p_tenant is distinct from 'tuibile' or p_actor is null or p_store is null
  or p_expected_revision is null or p_expected_revision<0 or p_expected_revision>=2147483647
  or jsonb_typeof(p_change) is distinct from 'object' or octet_length(p_change::text)>14000
  or (p_change-array['owner_name','phone','email','line_id','venue_photo_url','note'])<>'{}'::jsonb
  or jsonb_typeof(p_change->'note') is distinct from 'string' or length(p_change->>'note')>800 then
  raise exception using errcode='22023',message='invalid contact correction';
 end if;
 note_value:=nullif(btrim(p_change->>'note'),'');
 if note_value is null then raise exception using errcode='22023',message='documented contact correction required'; end if;
 foreach k in array array['owner_name','phone','email','line_id','venue_photo_url'] loop
  if jsonb_typeof(p_change->k) is distinct from 'string' then
   raise exception using errcode='22023',message='invalid contact field';
  end if;
  v:=nullif(trim(regexp_replace(p_change->>k,'[[:space:]]+',' ','g')),'');
  if length(v)>(case when k='venue_photo_url' then 1500 else 240 end) then
   raise exception using errcode='22023',message='contact field too long';
  end if;
  fields:=fields||jsonb_build_object(k,v);
 end loop;
 v:=fields->>'venue_photo_url';
 if v is not null and (v !~ '^https://[A-Za-z0-9-]+([.][A-Za-z0-9-]+)+([/?#][^[:space:][:cntrl:]]*)?$' or strpos(v,chr(92))>0) then
  raise exception using errcode='22023',message='invalid contact photo URL';
 end if;
 select s.* into item from friendly_alliance.stores s where s.tenant_id=p_tenant and s.id=p_store for update;
 if not found then return jsonb_build_object('outcome','not_found'); end if;
 if item.review_revision<>p_expected_revision then return jsonb_build_object('outcome','stale'); end if;
 if item.status='active' then return jsonb_build_object('outcome','invalid_transition'); end if;
 select c.* into old_contact from friendly_alliance.contacts c where c.store_id=p_store;
 if row(old_contact.owner_name,old_contact.phone,old_contact.email,old_contact.line_id,old_contact.venue_photo_url)
  is not distinct from row(fields->>'owner_name',fields->>'phone',fields->>'email',fields->>'line_id',fields->>'venue_photo_url') then
  raise exception using errcode='22023',message='unchanged contact';
 end if;
 insert into friendly_alliance.contacts(store_id,owner_name,phone,email,line_id,venue_photo_url)
 values(p_store,fields->>'owner_name',fields->>'phone',fields->>'email',fields->>'line_id',fields->>'venue_photo_url')
 on conflict(store_id) do update set owner_name=excluded.owner_name,phone=excluded.phone,email=excluded.email,
 line_id=excluded.line_id,venue_photo_url=excluded.venue_photo_url;
 update friendly_alliance.stores s set review_revision=s.review_revision+1
  where s.id=p_store returning s.review_revision into revision;
 insert into friendly_alliance.review_log(store_id,actor_id,previous_status,next_status,note,action)
  values(p_store,p_actor,item.status,item.status,note_value,'correct_contact');
 return jsonb_build_object('outcome','saved','status',item.status,'revision',revision);
end;
$$;
revoke all on function public.friendly_correct_store_contact(text,uuid,uuid,integer,jsonb) from public,anon,authenticated;
grant execute on function public.friendly_correct_store_contact(text,uuid,uuid,integer,jsonb) to service_role;
-- Retire an offer from active projections, retaining the original private record.
create table friendly_alliance.retired_offers (
 id bigint generated always as identity primary key,
 store_id uuid not null references friendly_alliance.stores(id),
 actor_id uuid not null, kind text not null, offer_snapshot jsonb not null,
 review_revision integer not null, retired_at timestamptz not null default now()
);
alter table friendly_alliance.retired_offers enable row level security;
revoke all on friendly_alliance.retired_offers from public,anon,authenticated,service_role;
create function public.friendly_remove_store_offer(p_tenant text,p_actor uuid,p_store uuid,p_expected_revision integer,p_change jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare
 item friendly_alliance.stores%rowtype;
 retired friendly_alliance.offers%rowtype;
 kind_value text; note_value text; revision integer;
begin
 if p_tenant is distinct from 'tuibile' or p_actor is null or p_store is null
  or p_expected_revision is null or p_expected_revision<0 or p_expected_revision>=2147483647
  or jsonb_typeof(p_change) is distinct from 'object' or octet_length(p_change::text)>4000
  or (p_change-array['kind','note','confirmed'])<>'{}'::jsonb
  or jsonb_typeof(p_change->'kind') is distinct from 'string'
  or jsonb_typeof(p_change->'note') is distinct from 'string'
  or p_change->'confirmed' is distinct from 'true'::jsonb
  or length(p_change->>'note')>760 then
  raise exception using errcode='22023',message='invalid offer retirement';
 end if;
 kind_value:=p_change->>'kind'; note_value:=nullif(btrim(p_change->>'note'),'');
 if kind_value not in ('consignment','rental','residency','popup','workshop','cross_promotion') or note_value is null then
  raise exception using errcode='22023',message='invalid retirement kind or note';
 end if;
 select s.* into item from friendly_alliance.stores s where s.tenant_id=p_tenant and s.id=p_store for update;
 if not found then return jsonb_build_object('outcome','not_found'); end if;
 if item.review_revision<>p_expected_revision then return jsonb_build_object('outcome','stale'); end if;
 if item.status='active' then return jsonb_build_object('outcome','invalid_transition'); end if;
 select o.* into retired from friendly_alliance.offers o where o.store_id=p_store and o.kind=kind_value for update;
 if not found then raise exception using errcode='22023',message='offer does not exist'; end if;
 if (select count(*) from friendly_alliance.offers where store_id=p_store)<=1 then
  return jsonb_build_object('outcome','last_offer');
 end if;
 insert into friendly_alliance.retired_offers(store_id,actor_id,kind,offer_snapshot,review_revision)
 values(p_store,p_actor,kind_value,to_jsonb(retired),item.review_revision+1);
 delete from friendly_alliance.offers where id=retired.id and store_id=p_store;
 update friendly_alliance.stores s set public_consent=false,review_revision=s.review_revision+1
  where s.id=p_store returning s.review_revision into revision;
 insert into friendly_alliance.review_log(store_id,actor_id,previous_status,next_status,note,action)
 values(p_store,p_actor,item.status,item.status,kind_value||': '||note_value,'remove_offer');
 return jsonb_build_object('outcome','saved','status',item.status,'revision',revision);
end;
$$;
revoke all on function public.friendly_remove_store_offer(text,uuid,uuid,integer,jsonb) from public,anon,authenticated;
grant execute on function public.friendly_remove_store_offer(text,uuid,uuid,integer,jsonb) to service_role;
commit;
