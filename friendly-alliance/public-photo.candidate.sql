-- Install after public-map-rpc.candidate.sql. This narrow, service-only lookup
-- deliberately returns no URL, file name, staff details, or source metadata.
begin;
create function public.friendly_public_photo(p_photo uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog as $$
  select jsonb_build_object('store_id',s.id,'photo_id',p.id,'object_path',p.object_path)
  from friendly_alliance.photos p join friendly_alliance.stores s on s.id=p.store_id
  where p.id=p_photo and p.public_consent and s.tenant_id='tuibile'
    and s.status='active' and s.public_consent
    and s.latitude is not null and s.longitude is not null
    and p.object_path='tuibile/'||s.id::text||'/'||p.id::text||'.webp';
$$;
revoke all on function public.friendly_public_photo(uuid) from public,anon,authenticated;
grant execute on function public.friendly_public_photo(uuid) to service_role;
commit;
