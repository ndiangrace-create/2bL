-- Existing managed photo consent only; no storage writes or external URLs.
begin;
alter table friendly_alliance.review_log drop constraint review_log_action_check,
 add constraint review_log_action_check check (action in ('status','verify_consignment_url','intake_manual','intake_import','public_consent','correct_consignment_url','correct_profile','correct_offer','correct_contact','remove_offer','photo_consent'));
create function public.friendly_review_photo_consent(p_tenant text,p_actor uuid,p_store uuid,p_expected_revision integer,p_change jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare item friendly_alliance.stores%rowtype; photo uuid; wanted boolean; reason text; revision integer;
begin
 if p_tenant is distinct from 'tuibile' or p_actor is null or p_store is null
 or p_expected_revision is null or p_expected_revision<0 or p_expected_revision>=2147483647
 or jsonb_typeof(p_change) is distinct from 'object' or octet_length(p_change::text)>5000
 or (p_change-array['photo_id','consent','note','confirmed'])<>'{}'::jsonb
 or jsonb_typeof(p_change->'photo_id') is distinct from 'string'
 or (p_change->>'photo_id') !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
 or jsonb_typeof(p_change->'consent') is distinct from 'boolean'
 or jsonb_typeof(p_change->'note') is distinct from 'string'
 or length(p_change->>'note')>800
 or (p_change->'confirmed') is distinct from 'true'::jsonb then
  raise exception using errcode='22023', message='invalid photo consent';
 end if;
 reason:=nullif(btrim(p_change->>'note'),'');
 if reason is null then raise exception using errcode='22023',message='documented photo consent required'; end if;
 photo:=(p_change->>'photo_id')::uuid; wanted:=(p_change->>'consent')::boolean;
 select s.* into item from friendly_alliance.stores s where s.id=p_store and s.tenant_id=p_tenant for update;
 if not found then return jsonb_build_object('outcome','not_found'); end if;
 if item.review_revision<>p_expected_revision then return jsonb_build_object('outcome','stale'); end if;
 -- Withdrawal is immediate even on an active listing; a new grant requires
 -- an inactive shop and explicit subsequent store approval.
 if wanted and item.status='active' then return jsonb_build_object('outcome','invalid_transition'); end if;
 update friendly_alliance.photos p set public_consent=wanted
 where p.id=photo and p.store_id=p_store
 and p.object_path=p_tenant||'/'||p_store::text||'/'||photo::text||'.webp'
 and p.public_consent is distinct from wanted;
 if not found then raise exception using errcode='22023',message='unknown or unchanged managed photo'; end if;
 update friendly_alliance.stores s set review_revision=s.review_revision+1
 where s.id=p_store returning s.review_revision into revision;
 insert into friendly_alliance.review_log(store_id,actor_id,previous_status,next_status,note,action)
 values(p_store,p_actor,item.status,item.status,photo::text||case when wanted then ' grant: ' else ' withdraw: ' end||reason,'photo_consent');
 return jsonb_build_object('outcome','saved','status',item.status,'revision',revision);
end;
$$;
revoke all on function public.friendly_review_photo_consent(text,uuid,uuid,integer,jsonb) from public,anon,authenticated;
grant execute on function public.friendly_review_photo_consent(text,uuid,uuid,integer,jsonb) to service_role;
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
   'photos',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'consent',p.public_consent,'sort_order',p.sort_order) order by p.sort_order,p.id) from friendly_alliance.photos p where p.store_id=s.id and p.object_path='tuibile/'||s.id::text||'/'||p.id::text||'.webp'),'[]'::jsonb),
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
commit;
