-- Isolated candidate: the Worker must verify fresh tenant-wide owner access.
begin;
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
commit;
