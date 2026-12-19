-- PLANNING ONLY. Approval of this complete scoped release must cover its rollback.
-- No deletion, no change of receivables/settlements/test rows/other registration kinds.
-- If the UI/worker has to return to the prior version, stop new *contest only*
-- intake before turning off price handling so a new request cannot become free.
begin;
set local lock_timeout='3s';
do $f$
begin
  if not exists(select 1 from public.sessions where (tenant_id,id)=('tuibile','SES_46f5567c897d42a181d6'))
  then raise exception '2BL event scope did not match';end if;
  perform 1 from public.coser_event_config where (tenant_id,session_id)=('tuibile','SES_46f5567c897d42a181d6') for update;
  update public.coser_event_option set accepting=false where
    (tenant_id,session_id)=('tuibile','SES_46f5567c897d42a181d6') and kind in ('solo','duo');
  -- Keep price binding enabled where old accepted paid records need to remain visible.
  -- Only stop new submissions here; return of UI/worker needs verified old read continuity.
end $f$;
commit;
