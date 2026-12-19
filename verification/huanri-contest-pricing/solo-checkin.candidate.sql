-- Add only a boolean gate and use the existing staff action. No document number,
-- electronic signature copy, payment state, or stage ordering is added here.
begin;
alter table public.coser_entry add column solo_door_verified boolean not null default false;
alter table public.coser_entry add constraint coser_solo_door_gate
 check(kind<>'solo' or checked_in_at is null or solo_door_verified);
create function public.coser_clear_solo_door_when_not_accepted() returns trigger
language plpgsql set search_path='' as $f$
begin
 if new.kind='solo' and new.status<>'accepted' then new.solo_door_verified=false;end if;
 return new;
end $f$;
create trigger coser_clear_solo_door_when_not_accepted before update of status on public.coser_entry
 for each row execute function public.coser_clear_solo_door_when_not_accepted();
create function public.coser_solo_checkin(p_t text,p_s text,p_r uuid,p_checked boolean,p_id boolean,p_sign boolean)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare result jsonb;
begin
 if p_t is distinct from 'tuibile' or p_s is distinct from 'SES_46f5567c897d42a181d6' or p_r is null or p_checked is null
 then return jsonb_build_object('ok',false,'code','scope');end if;
 if p_checked and (p_id is distinct from true or p_sign is distinct from true) then
  return jsonb_build_object('ok',false,'code','solo_door_required');end if;
 perform 1 from public.coser_event_config where (tenant_id,session_id)=(p_t,p_s) for update;
 update public.coser_entry set solo_door_verified=p_checked,
   checked_in_at=case when p_checked then coalesce(checked_in_at,clock_timestamp()) else null end
 where (tenant_id,session_id,receipt_id,kind)=(p_t,p_s,p_r,'solo') and status='accepted';
 if not found then return jsonb_build_object('ok',false,'code','missing');end if;
 return jsonb_build_object('ok',true);
end $f$;
revoke all on function public.coser_solo_checkin(text,text,uuid,boolean,boolean,boolean) from PUBLIC,anon,authenticated;
grant execute on function public.coser_solo_checkin(text,text,uuid,boolean,boolean,boolean) to service_role;
commit;
