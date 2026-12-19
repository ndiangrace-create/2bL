-- Private owner upload registration; Worker must verify immutable storage.
begin;
alter table friendly_alliance.review_log drop constraint review_log_action_check,
 add constraint review_log_action_check check (action in ('status','verify_consignment_url','intake_manual','intake_import','public_consent','correct_consignment_url','correct_profile','correct_offer','correct_contact','remove_offer','photo_consent','photo_upload'));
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
commit;
