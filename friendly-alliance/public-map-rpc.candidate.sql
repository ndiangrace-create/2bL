-- Candidate: install after schema.candidate.sql in an isolated DB; never auto-deploy.
-- Only the trusted Worker may call this RPC. No public table access or private fields.
begin;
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
commit;
