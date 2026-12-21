-- Private owner upload registration; Worker must verify immutable storage.
begin;
alter table friendly_alliance.review_log drop constraint review_log_action_check,
 add constraint review_log_action_check check (action in ('status','verify_consignment_url','intake_manual','intake_import','public_consent','correct_consignment_url','correct_profile','correct_offer','correct_contact','remove_offer','photo_consent','photo_upload'));
-- Commit journal before storage I/O; unknown outcomes remain pending.
-- Preserve evidence even if a store is subsequently removed.
create table friendly_alliance.photo_upload_attempts(
 photo_id uuid primary key, store_id uuid not null, actor_id uuid not null,
 tenant_id text not null check(tenant_id='tuibile'),
 expected_revision integer not null check(expected_revision>=0),
 state text not null default 'pending' check(state in ('pending','registered','removed')),
 created_at timestamptz not null default clock_timestamp(), resolved_at timestamptz,
 cleanup_ready_at timestamptz, cleanup_actor uuid, cleanup_note text,
 check((cleanup_ready_at is null)=(cleanup_actor is null) and (cleanup_actor is null)=(cleanup_note is null)),
 check(cleanup_note is null or length(cleanup_note) between 1 and 760),
 check(state<>'registered' or cleanup_ready_at is null),
 check((state='pending')=(resolved_at is null))
);
create index photo_upload_attempts_store_time on friendly_alliance.photo_upload_attempts(store_id,created_at desc,photo_id);
alter table friendly_alliance.photo_upload_attempts enable row level security;
revoke all on table friendly_alliance.photo_upload_attempts from public,anon,authenticated;
create function public.friendly_begin_photo_upload(p_tenant text,p_actor uuid,p_store uuid,p_expected_revision integer,p_photo uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare item friendly_alliance.stores%rowtype;
begin
 if p_tenant is distinct from 'tuibile' or p_actor is null or p_store is null or p_photo is null
 or p_expected_revision is null or p_expected_revision<0 or p_expected_revision>=2147483647 then
  raise exception using errcode='22023',message='invalid photo upload attempt';
 end if;
 select s.* into item from friendly_alliance.stores s where s.id=p_store and s.tenant_id=p_tenant for update;
 if not found then return jsonb_build_object('outcome','not_found'); end if;
 if item.review_revision<>p_expected_revision or item.status='active' then return jsonb_build_object('outcome','stale'); end if;
 if (select count(*) from friendly_alliance.photos p where p.store_id=p_store)>=12 then return jsonb_build_object('outcome','photo_limit'); end if;
 insert into friendly_alliance.photo_upload_attempts(photo_id,store_id,actor_id,tenant_id,expected_revision)
 values(p_photo,p_store,p_actor,p_tenant,p_expected_revision);
 return jsonb_build_object('outcome','started','photo_id',p_photo);
end;
$$;
-- Fence only a confirmed immutable write whose registration has not started
-- or has been explicitly rejected. A manual retry cannot create this fence.
-- Both registration and cleanup compete for the same journal row.
create function public.friendly_prepare_photo_upload_cleanup(p_tenant text,p_store uuid,p_photo uuid,p_actor uuid,p_note text,p_retry boolean)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
begin
 if p_tenant is distinct from 'tuibile' or p_store is null or p_photo is null or p_actor is null
 or p_retry is null or nullif(btrim(p_note),'') is null or length(btrim(p_note))>760 then
  raise exception using errcode='22023',message='invalid photo cleanup';
 end if;
 update friendly_alliance.photo_upload_attempts a set cleanup_ready_at=coalesce(a.cleanup_ready_at,clock_timestamp()),
  cleanup_actor=p_actor,cleanup_note=btrim(p_note)
 where a.tenant_id=p_tenant and a.store_id=p_store and a.photo_id=p_photo and a.state='pending'
 and (case when p_retry then a.cleanup_ready_at is not null else a.cleanup_ready_at is null and a.actor_id=p_actor end)
 and not exists(select 1 from friendly_alliance.photos p where p.id=p_photo or
  p.object_path=p_tenant||'/'||p_store::text||'/'||p_photo::text||'.webp');
 if found then return jsonb_build_object('outcome','ready'); end if;
 return jsonb_build_object('outcome','ineligible');
end;
$$;
revoke all on function public.friendly_prepare_photo_upload_cleanup(text,uuid,uuid,uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.friendly_prepare_photo_upload_cleanup(text,uuid,uuid,uuid,text,boolean) to service_role;
-- Mark confirmed Storage API compensation only; no object deletion here.
create function public.friendly_mark_photo_upload_removed(p_tenant text,p_store uuid,p_photo uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
begin
 if p_tenant is distinct from 'tuibile' or p_store is null or p_photo is null then
  raise exception using errcode='22023',message='invalid photo upload attempt';
 end if;
 update friendly_alliance.photo_upload_attempts a set state='removed',resolved_at=clock_timestamp()
 where a.tenant_id=p_tenant and a.store_id=p_store and a.photo_id=p_photo and a.state='pending'
 and a.cleanup_ready_at is not null
 and not exists(select 1 from friendly_alliance.photos p where p.id=p_photo or p.object_path=p_tenant||'/'||p_store::text||'/'||p_photo::text||'.webp');
 if found then return jsonb_build_object('outcome','removed'); end if;
 return jsonb_build_object('outcome','unconfirmed');
end;
$$;
create function public.friendly_photo_upload_attempts(p_tenant text,p_store uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
begin
 if p_tenant is distinct from 'tuibile' or p_store is null then
  raise exception using errcode='22023',message='invalid photo upload attempts query';
 end if;
 if not exists(select 1 from friendly_alliance.stores s where s.tenant_id=p_tenant and s.id=p_store)
 and not exists(select 1 from friendly_alliance.photo_upload_attempts a where a.tenant_id=p_tenant and a.store_id=p_store) then
  return jsonb_build_object('outcome','not_found');
 end if;
 return jsonb_build_object('outcome','found','pending',
  (select count(*) from friendly_alliance.photo_upload_attempts a where a.tenant_id=p_tenant and a.store_id=p_store and a.state='pending'),
  'rows',(select coalesce(jsonb_agg(to_jsonb(x) order by (x.state='pending') desc,x.created_at desc,x.photo_id),'[]'::jsonb) from
    (select a.photo_id,a.state,a.created_at,a.resolved_at from friendly_alliance.photo_upload_attempts a
     where a.tenant_id=p_tenant and a.store_id=p_store order by (a.state='pending') desc,a.created_at desc,a.photo_id limit 50) x));
end;
$$;
revoke all on function public.friendly_begin_photo_upload(text,uuid,uuid,integer,uuid) from public,anon,authenticated;
revoke all on function public.friendly_mark_photo_upload_removed(text,uuid,uuid) from public,anon,authenticated;
revoke all on function public.friendly_photo_upload_attempts(text,uuid) from public,anon,authenticated;
grant execute on function public.friendly_begin_photo_upload(text,uuid,uuid,integer,uuid) to service_role;
grant execute on function public.friendly_mark_photo_upload_removed(text,uuid,uuid) to service_role;
grant execute on function public.friendly_photo_upload_attempts(text,uuid) to service_role;
-- Owner overview includes pending attempts whose store no longer exists.
-- Bound the grouped list and never expose actor, object path or private contacts.
create index photo_upload_attempts_pending_store on friendly_alliance.photo_upload_attempts(tenant_id,store_id,created_at) where state='pending';
create function public.friendly_photo_upload_overview(p_tenant text,p_after uuid,p_limit integer)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
begin
 if p_tenant is distinct from 'tuibile' or p_limit is null or p_limit<1 or p_limit>51 then
  raise exception using errcode='22023',message='invalid photo upload overview query';
 end if;
 return jsonb_build_object('rows',(
  select coalesce(jsonb_agg(to_jsonb(x) order by x.store_id),'[]'::jsonb)
  from (
   select a.store_id,s.name,s.status::text as status,count(*) as pending,min(a.created_at) as oldest_at
   from friendly_alliance.photo_upload_attempts a
   left join friendly_alliance.stores s on s.id=a.store_id and s.tenant_id=a.tenant_id
   where a.tenant_id=p_tenant and a.state='pending' and (p_after is null or a.store_id>p_after)
   group by a.store_id,s.name,s.status order by a.store_id limit p_limit
  ) x
 ));
end;
$$;
revoke all on function public.friendly_photo_upload_overview(text,uuid,integer) from public,anon,authenticated;
grant execute on function public.friendly_photo_upload_overview(text,uuid,integer) to service_role;
create function public.friendly_register_private_photo(p_tenant text,p_actor uuid,p_store uuid,p_expected_revision integer,p_photo uuid,p_note text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare item friendly_alliance.stores%rowtype; revision integer; ord integer;
begin
 if p_tenant is distinct from 'tuibile' or p_actor is null or p_store is null or p_photo is null
 or p_expected_revision is null or p_expected_revision<0 or p_expected_revision>=2147483647
 or nullif(btrim(p_note),'') is null or length(p_note)>760 then
  raise exception using errcode='22023',message='invalid private photo registration';
 end if;
 select s.* into item from friendly_alliance.stores s where s.id=p_store and s.tenant_id=p_tenant for update;
 if not found then return jsonb_build_object('outcome','not_found'); end if;
 if item.review_revision<>p_expected_revision then return jsonb_build_object('outcome','stale'); end if;
 if item.status='active' then return jsonb_build_object('outcome','invalid_transition'); end if;
 if (select count(*) from friendly_alliance.photos p where p.store_id=p_store)>=12 then return jsonb_build_object('outcome','photo_limit'); end if;
 select coalesce(max(p.sort_order),-1) into ord from friendly_alliance.photos p where p.store_id=p_store;
 if ord>=2147483647 then return jsonb_build_object('outcome','photo_limit'); end if;
 -- Resolve journal and photo in the same transaction.
 update friendly_alliance.photo_upload_attempts a set state='registered',resolved_at=clock_timestamp()
 where a.tenant_id=p_tenant and a.store_id=p_store and a.photo_id=p_photo and a.actor_id=p_actor
 and a.expected_revision=p_expected_revision and a.state='pending' and a.cleanup_ready_at is null;
 if not found then raise exception using errcode='22023',message='unconfirmed photo upload attempt'; end if;
 insert into friendly_alliance.photos(id,store_id,object_path,public_consent,sort_order)
 values(p_photo,p_store,p_tenant||'/'||p_store::text||'/'||p_photo::text||'.webp',false,ord+1);
 update friendly_alliance.stores s set review_revision=s.review_revision+1 where s.id=p_store returning s.review_revision into revision;
 insert into friendly_alliance.review_log(store_id,actor_id,previous_status,next_status,note,action)
 values(p_store,p_actor,item.status,item.status,p_photo::text||' private upload: '||btrim(p_note),'photo_upload');
 return jsonb_build_object('outcome','saved','status',item.status,'revision',revision,'photo_id',p_photo);
end;
$$;
revoke all on function public.friendly_register_private_photo(text,uuid,uuid,integer,uuid,text) from public,anon,authenticated;
grant execute on function public.friendly_register_private_photo(text,uuid,uuid,integer,uuid,text) to service_role;
-- Exact read-only observation of a journaled attempt, including a removed store.
create function public.friendly_inspect_photo_upload(p_tenant text,p_store uuid,p_photo uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare a friendly_alliance.photo_upload_attempts%rowtype;
begin
 if p_tenant is distinct from 'tuibile' or p_store is null or p_photo is null then
  raise exception using errcode='22023',message='invalid photo upload observation';
 end if;
 select j.* into a from friendly_alliance.photo_upload_attempts j
 where j.tenant_id=p_tenant and j.store_id=p_store and j.photo_id=p_photo;
 if not found then return jsonb_build_object('outcome','not_found'); end if;
 return jsonb_build_object('outcome','found','state',a.state,'cleanup_ready',a.state='pending' and a.cleanup_ready_at is not null,
  'store_exists',exists(select 1 from friendly_alliance.stores s where s.id=p_store and s.tenant_id=p_tenant),
  'linked',exists(select 1 from friendly_alliance.photos p where p.id=p_photo and p.store_id=p_store
     and p.object_path=p_tenant||'/'||p_store::text||'/'||p_photo::text||'.webp'));
end;
$$;
revoke all on function public.friendly_inspect_photo_upload(text,uuid,uuid) from public,anon,authenticated;
grant execute on function public.friendly_inspect_photo_upload(text,uuid,uuid) to service_role;
-- Complete pending-only review; keep the existing recent-history query.
create index photo_upload_attempts_pending_photo on friendly_alliance.photo_upload_attempts(tenant_id,store_id,photo_id) where state='pending';
create function public.friendly_pending_photo_upload_page(p_tenant text,p_store uuid,p_after uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
begin
 if p_tenant is distinct from 'tuibile' or p_store is null then
  raise exception using errcode='22023',message='invalid pending photo upload query';
 end if;
 if not exists(select 1 from friendly_alliance.stores s where s.tenant_id=p_tenant and s.id=p_store)
 and not exists(select 1 from friendly_alliance.photo_upload_attempts a where a.tenant_id=p_tenant and a.store_id=p_store) then
  return jsonb_build_object('outcome','not_found');
 end if;
 return jsonb_build_object('outcome','found','pending',
  (select count(*) from friendly_alliance.photo_upload_attempts a where a.tenant_id=p_tenant and a.store_id=p_store and a.state='pending'),
  'rows',(select coalesce(jsonb_agg(to_jsonb(x) order by x.photo_id),'[]'::jsonb) from
    (select a.photo_id,a.state,a.created_at,a.resolved_at from friendly_alliance.photo_upload_attempts a
     where a.tenant_id=p_tenant and a.store_id=p_store and a.state='pending'
     and (p_after is null or a.photo_id>p_after) order by a.photo_id limit 51) x));
end;
$$;
revoke all on function public.friendly_pending_photo_upload_page(text,uuid,uuid) from public,anon,authenticated;
grant execute on function public.friendly_pending_photo_upload_page(text,uuid,uuid) to service_role;
commit;
