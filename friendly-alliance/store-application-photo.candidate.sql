-- Private recruitment attachment candidate. Never a public photo grant.
begin;
create table friendly_alliance.application_photo_receipts(
 tenant_id text not null check(tenant_id='tuibile'),
 request_id uuid not null,
 store_id uuid unique references friendly_alliance.stores(id) on delete cascade,
 photo_hash bytea not null check(octet_length(photo_hash)=32),
 photo_bytes bytea,
 purged_at timestamptz,
 purged_by uuid,
 purge_note text,
 created_at timestamptz not null default clock_timestamp(),
 primary key(tenant_id,request_id),
 check((purged_at is null)=(purged_by is null) and (purged_at is null)=(purge_note is null)),
 check(purge_note is null or char_length(purge_note) between 1 and 760),
 check((store_id is null and photo_bytes is null and purged_at is null) or
       (store_id is not null and ((photo_bytes is not null and purged_at is null) or (photo_bytes is null and purged_at is not null)))),
 check(photo_bytes is null or octet_length(photo_bytes) between 20 and 200000)
);
alter table friendly_alliance.application_photo_receipts enable row level security;
revoke all on friendly_alliance.application_photo_receipts from public,anon,authenticated;
create function public.friendly_submit_store_application_photo(p_tenant text,p_request_id uuid,p_application jsonb,p_photo_base64 text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare bytes bytea; digest bytea; existing bytea; result jsonb; shop uuid;
begin
 if p_tenant is distinct from 'tuibile' or p_request_id is null or p_photo_base64 is null
 or length(p_photo_base64)>266668 or p_photo_base64 !~ '^[A-Za-z0-9+/]+={0,2}$' then
  raise exception using errcode='22023',message='invalid attachment';
 end if;
 bytes:=decode(p_photo_base64,'base64');
 if octet_length(bytes) not between 20 and 200000
 or replace(encode(bytes,'base64'),chr(10),'')<>p_photo_base64
 or substring(bytes from 1 for 4)<>decode('52494646','hex')
 or substring(bytes from 9 for 4)<>decode('57454250','hex')
 then raise exception using errcode='22023',message='invalid attachment'; end if;
 if get_byte(bytes,4)::bigint+get_byte(bytes,5)*256+get_byte(bytes,6)*65536+get_byte(bytes,7)::bigint*16777216<>octet_length(bytes)-8
 then raise exception using errcode='22023',message='invalid attachment'; end if;
 digest:=sha256(bytes);
 -- The existing receipt/identity locks serialize identical and duplicate
 -- submissions. Attachment and new intake commit or roll back together.
 result:=friendly_alliance.submit_store_application(p_tenant,p_request_id,p_application,'application',null);
 if result->>'outcome'='replayed' then
  select a.photo_hash into existing from friendly_alliance.application_photo_receipts a
   where a.tenant_id=p_tenant and a.request_id=p_request_id;
  if existing is distinct from digest then raise exception using errcode='22023',message='attachment receipt mismatch'; end if;
 elsif result->>'outcome'='added' then
  select s.id into strict shop from friendly_alliance.stores s
   where s.tenant_id=p_tenant and s.source='application'
    and friendly_alliance.intake_key(s.city)=friendly_alliance.intake_key(p_application->>'city')
    and friendly_alliance.intake_key(s.name)=friendly_alliance.intake_key(p_application->>'name')
    and friendly_alliance.intake_key(s.address)=friendly_alliance.intake_key(p_application->>'address');
  insert into friendly_alliance.application_photo_receipts(tenant_id,request_id,store_id,photo_hash,photo_bytes)
   values(p_tenant,p_request_id,shop,digest,bytes);
 elsif result->>'outcome'='duplicate' then
  -- Preserve generic receipt semantics. Never attach to an existing shop.
  insert into friendly_alliance.application_photo_receipts(tenant_id,request_id,photo_hash)
   values(p_tenant,p_request_id,digest);
 else raise exception using errcode='22023',message='unexpected intake result'; end if;
 return '{"accepted":true}'::jsonb;
end;
$$;
create function public.friendly_read_application_photo(p_tenant text,p_store uuid,p_revision integer)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare current_revision integer; current_status text; bytes bytea; received timestamptz; removed timestamptz;
begin
 if p_tenant is distinct from 'tuibile' or p_store is null or p_revision is null or p_revision<0
 then raise exception using errcode='22023',message='invalid attachment query'; end if;
 select s.review_revision,s.status into current_revision,current_status from friendly_alliance.stores s where s.tenant_id=p_tenant and s.id=p_store;
 if not found then return '{"outcome":"not_found"}'::jsonb; end if;
 if current_revision<>p_revision then return '{"outcome":"stale"}'::jsonb; end if;
 select a.photo_bytes,a.created_at,a.purged_at into bytes,received,removed from friendly_alliance.application_photo_receipts a
  where a.tenant_id=p_tenant and a.store_id=p_store;
 if removed is not null then return '{"outcome":"purged"}'::jsonb; end if;
 if bytes is null then return '{"outcome":"empty"}'::jsonb; end if;
 return jsonb_build_object('outcome','found','base64',replace(encode(bytes,'base64'),chr(10),''),'revision',current_revision)
  || case when current_status='paused' and received<=statement_timestamp()-interval '90 days' then '{"purge_eligible":true}'::jsonb else '{}'::jsonb end;
end;
$$;
-- Proposed isolated retention policy: no cron or bulk deletion. Preserve the
-- immutable receipt/hash and record the precise operator/reason.
create function public.friendly_purge_application_photo(p_tenant text,p_actor uuid,p_store uuid,p_revision integer,p_note text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare current_revision integer; current_status text; a friendly_alliance.application_photo_receipts%rowtype;
begin
 if p_tenant is distinct from 'tuibile' or p_actor is null or p_store is null or p_revision is null or p_revision<0
 or p_note is null or char_length(btrim(p_note)) not between 1 and 760
 then raise exception using errcode='22023',message='invalid attachment purge'; end if;
 select s.review_revision,s.status into current_revision,current_status from friendly_alliance.stores s
  where s.tenant_id=p_tenant and s.id=p_store for update;
 if not found then return '{"outcome":"not_found"}'::jsonb; end if;
 if current_revision<>p_revision then return '{"outcome":"stale"}'::jsonb; end if;
 select r.* into a from friendly_alliance.application_photo_receipts r
  where r.tenant_id=p_tenant and r.store_id=p_store for update;
 if not found then return '{"outcome":"not_found"}'::jsonb; end if;
 if a.purged_at is not null then return '{"outcome":"purged"}'::jsonb; end if;
 if current_status<>'paused' or a.created_at>statement_timestamp()-interval '90 days'
 or a.photo_bytes is null then return '{"outcome":"ineligible"}'::jsonb; end if;
 update friendly_alliance.application_photo_receipts set photo_bytes=null,purged_at=clock_timestamp(),purged_by=p_actor,purge_note=btrim(p_note)
  where tenant_id=p_tenant and request_id=a.request_id;
 return '{"outcome":"purged"}'::jsonb;
end;
$$;
revoke all on function public.friendly_purge_application_photo(text,uuid,uuid,integer,text) from public,anon,authenticated;
grant execute on function public.friendly_purge_application_photo(text,uuid,uuid,integer,text) to service_role;
revoke all on function public.friendly_submit_store_application_photo(text,uuid,jsonb,text) from public,anon,authenticated;
revoke all on function public.friendly_read_application_photo(text,uuid,integer) from public,anon,authenticated;
grant execute on function public.friendly_submit_store_application_photo(text,uuid,jsonb,text) to service_role;
grant execute on function public.friendly_read_application_photo(text,uuid,integer) to service_role;
commit;
