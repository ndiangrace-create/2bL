-- Production ordinary-registration exact agreement snapshot guard; no effect on legacy rows/updates.
-- Apply only after dynamic template schema verified; production signing requires dynamic gate true.
begin;
create function bl_agreement_private.assert_native_current_agreement() returns trigger
language plpgsql security definer set search_path='' as $f$
declare s jsonb; a jsonb; required text; title text; content text; v_version text; explicit_title text; n integer;
begin
 if new.role<>'registrant' then return new; end if;
 select to_jsonb(x) into s from public.sessions x where x.tenant_id=new.tenant and x.id=new.session_id for share;
 if s is null then raise exception 'Native signing session unavailable' using errcode='23514';end if;
 required:=lower(coalesce(s->>'agreement_required',''));
 if required in ('false','0','no','off') then raise exception 'Native agreement no longer required' using errcode='23514';end if;
 explicit_title:=nullif(s->>'agreement_title','');title:=coalesce(explicit_title,'報名合約／活動細則與攤商規範');content:=coalesce(s->>'agreement_content','');v_version:=coalesce(s->>'agreement_version','');
 if content ~ '^[[:space:]]*$' then
  -- Serialize rare template edits against fallback selection; supplementary slots never become fallback.
  lock table public.tenant_agreement_templates in share mode;
  if v_version<>'' or (explicit_title is not null and explicit_title<>'報名合約／活動細則與攤商規範') then
   -- Explicit session selection is authoritative, including supplementary slots; ambiguity is never a legacy fallback.
   select count(*)::int into n from public.tenant_agreement_templates x where x.tenant_id=new.tenant and (v_version='' or x.version=v_version) and (explicit_title is null or x.title=explicit_title) and coalesce(x.content,'') !~ '^[[:space:]]*
  if a is not null then title:=coalesce(nullif(a->>'title',''),title);content:=coalesce(a->>'content','');v_version:=coalesce(nullif(a->>'version',''),v_version);end if;
 end if;
 if content ~ '^[[:space:]]*$' or v_version='' or new.document->>'title' is distinct from title or new.document->>'content' is distinct from content or new.document->>'version' is distinct from v_version then
  raise exception 'Native agreement changed before receipt commit' using errcode='23514';
 end if;
 return new;
end $f$;
revoke all on function bl_agreement_private.assert_native_current_agreement() from public,anon,authenticated,service_role;
create trigger production_native_terms_current before insert on bl_agreement_private.signing_scopes for each row execute function bl_agreement_private.assert_native_current_agreement();
commit;
;
   if n<>1 then raise exception 'Native selected agreement unavailable or ambiguous' using errcode='23514';end if;
   select to_jsonb(x) into a from public.tenant_agreement_templates x where x.tenant_id=new.tenant and (v_version='' or x.version=v_version) and (explicit_title is null or x.title=explicit_title) and coalesce(x.content,'') !~ '^[[:space:]]*
  if a is not null then title:=coalesce(nullif(a->>'title',''),title);content:=coalesce(a->>'content','');v_version:=coalesce(nullif(a->>'version',''),version);end if;
 end if;
 if content ~ '^[[:space:]]*$' or version='' or new.document->>'title' is distinct from title or new.document->>'content' is distinct from content or new.document->>'version' is distinct from version then
  raise exception 'Native agreement changed before receipt commit' using errcode='23514';
 end if;
 return new;
end $f$;
revoke all on function bl_agreement_private.assert_native_current_agreement() from public,anon,authenticated,service_role;
create trigger production_native_terms_current before insert on bl_agreement_private.signing_scopes for each row execute function bl_agreement_private.assert_native_current_agreement();
commit;
;
  else
   select to_jsonb(x) into a from public.tenant_agreement_templates x where x.tenant_id=new.tenant and (x.slot_no is null or x.slot_no between 1 and 3) and coalesce(x.content,'') !~ '^[[:space:]]*
  if a is not null then title:=coalesce(nullif(a->>'title',''),title);content:=coalesce(a->>'content','');v_version:=coalesce(nullif(a->>'version',''),version);end if;
 end if;
 if content ~ '^[[:space:]]*$' or version='' or new.document->>'title' is distinct from title or new.document->>'content' is distinct from content or new.document->>'version' is distinct from version then
  raise exception 'Native agreement changed before receipt commit' using errcode='23514';
 end if;
 return new;
end $f$;
revoke all on function bl_agreement_private.assert_native_current_agreement() from public,anon,authenticated,service_role;
create trigger production_native_terms_current before insert on bl_agreement_private.signing_scopes for each row execute function bl_agreement_private.assert_native_current_agreement();
commit;
 order by x.slot_no asc,x.created_at asc limit 1;
  end if;
  if a is not null then title:=coalesce(nullif(a->>'title',''),title);content:=coalesce(a->>'content','');v_version:=coalesce(nullif(a->>'version',''),version);end if;
 end if;
 if content ~ '^[[:space:]]*$' or version='' or new.document->>'title' is distinct from title or new.document->>'content' is distinct from content or new.document->>'version' is distinct from version then
  raise exception 'Native agreement changed before receipt commit' using errcode='23514';
 end if;
 return new;
end $f$;
revoke all on function bl_agreement_private.assert_native_current_agreement() from public,anon,authenticated,service_role;
create trigger production_native_terms_current before insert on bl_agreement_private.signing_scopes for each row execute function bl_agreement_private.assert_native_current_agreement();
commit;
