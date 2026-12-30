-- Prospective date/person attendance detail for the existing canonical Coser registration.
-- No historical arrival inference or new signature proof. Existing core overall status is rollup target.
BEGIN;
CREATE TABLE public.coser_native_attendance_readiness(
 tenant_id text NOT NULL CHECK(tenant_id='tuibile'),session_id text NOT NULL CHECK(session_id='SES_46f5567c897d42a181d6'),
 enabled boolean NOT NULL DEFAULT false,updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,session_id)
);
INSERT INTO public.coser_native_attendance_readiness(tenant_id,session_id) VALUES('tuibile','SES_46f5567c897d42a181d6');
ALTER TABLE public.coser_native_attendance_readiness ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.coser_native_attendance_readiness FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE public.coser_native_photo_workdays(
 tenant_id text NOT NULL CHECK(tenant_id='tuibile'),session_id text NOT NULL CHECK(session_id='SES_46f5567c897d42a181d6'),
 registration_id text PRIMARY KEY REFERENCES public.coser_native_availability(registration_id)
 CHECK(registration_id LIKE '%-photographer'),work_dates text[] NOT NULL CHECK(cardinality(work_dates)<=31),
 revision uuid NOT NULL DEFAULT gen_random_uuid(),actor_id text NOT NULL,updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE public.coser_native_dated_arrivals(
 tenant_id text NOT NULL CHECK(tenant_id='tuibile'),session_id text NOT NULL CHECK(session_id='SES_46f5567c897d42a181d6'),
 registration_id text NOT NULL REFERENCES public.coser_native_availability(registration_id),
 activity_date text NOT NULL CHECK(activity_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
 person_role text NOT NULL CHECK(person_role IN ('solo','duo-1','duo-2','talent','debut','photographer')),
 checked_in_at timestamptz,identity_verified boolean NOT NULL,onsite_signature_verified boolean NOT NULL,
 revision uuid NOT NULL DEFAULT gen_random_uuid(),actor_id text NOT NULL,updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(registration_id,activity_date,person_role),
 CHECK(person_role NOT IN ('solo','duo-1','duo-2') OR checked_in_at IS NULL OR (identity_verified AND onsite_signature_verified))
);
CREATE TABLE public.coser_native_attendance_audit(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id text NOT NULL CHECK(tenant_id='tuibile'),session_id text NOT NULL CHECK(session_id='SES_46f5567c897d42a181d6'),
 registration_id text NOT NULL REFERENCES public.coser_native_availability(registration_id),actor_id text NOT NULL,
 event_type text NOT NULL CHECK(event_type IN ('workdays','arrival')),before_state jsonb NOT NULL,after_state jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.coser_native_photo_workdays ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coser_native_dated_arrivals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coser_native_attendance_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.coser_native_photo_workdays,public.coser_native_dated_arrivals,public.coser_native_attendance_audit FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.coser_native_attendance_enabled(p_t text,p_s text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT coalesce((SELECT enabled FROM public.coser_native_attendance_readiness WHERE (tenant_id,session_id)=(p_t,p_s)),false)
$f$;
REVOKE ALL ON FUNCTION public.coser_native_attendance_enabled(text,text) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.coser_native_attendance_readiness_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'attendance readiness retained'; END IF;
 IF (NEW.tenant_id,NEW.session_id) IS DISTINCT FROM (OLD.tenant_id,OLD.session_id) THEN RAISE EXCEPTION 'attendance scope immutable'; END IF;
 IF OLD.enabled AND NOT NEW.enabled AND (EXISTS(SELECT 1 FROM public.coser_native_dated_arrivals) OR EXISTS(SELECT 1 FROM public.coser_native_photo_workdays))
 THEN RAISE EXCEPTION 'attendance evidence exists; rollback must retain protected route'; END IF;
 IF NOT OLD.enabled AND NEW.enabled AND EXISTS(SELECT 1 FROM public.coser_entry e
 JOIN public.coser_native_availability a ON (a.tenant_id,a.session_id,a.registration_id)=(e.tenant_id,e.session_id,e.contest_native_reg_id)
 WHERE (e.tenant_id,e.session_id)=(NEW.tenant_id,NEW.session_id)
 AND (e.checked_in_at IS NOT NULL OR e.solo_door_verified IS TRUE OR e.door_a_verified IS TRUE OR e.door_b_verified IS TRUE))
 THEN RAISE EXCEPTION 'existing overall attendance or door verification needs reconciliation'; END IF;
 NEW.updated_at:=clock_timestamp();RETURN NEW;
END $f$;
CREATE TRIGGER coser_native_attendance_readiness_guard BEFORE UPDATE OR DELETE ON public.coser_native_attendance_readiness
 FOR EACH ROW EXECUTE FUNCTION public.coser_native_attendance_readiness_guard();
REVOKE ALL ON FUNCTION public.coser_native_attendance_readiness_guard() FROM PUBLIC,anon,authenticated,service_role;
-- Internal helpers are not callable from a browser or by the service role directly.
CREATE FUNCTION public.coser_native_attendance_fee_ready(r public.registrations) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $f$
 SELECT coalesce((r.total_amount=0 AND r.payment_status='免費') OR
 (r.total_amount>0 AND r.payment_status='已繳費' AND r.paid_amount=r.total_amount),false)
$f$;
REVOKE ALL ON FUNCTION public.coser_native_attendance_fee_ready(public.registrations) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.coser_native_photo_workdays(
 p_t text,p_s text,p_reg text,p_dates jsonb,p_expected uuid,p_actor text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE r public.registrations%rowtype; e public.coser_entry%rowtype; av public.coser_native_availability%rowtype;
 old public.coser_native_photo_workdays%rowtype; wanted text[]; prior text[]; rev uuid;
BEGIN
 IF p_t IS DISTINCT FROM 'tuibile' OR p_s IS DISTINCT FROM 'SES_46f5567c897d42a181d6' OR p_reg IS NULL OR p_reg NOT LIKE '%-photographer'
 OR nullif(trim(p_actor),'') IS NULL OR length(p_actor)>200 OR jsonb_typeof(p_dates) IS DISTINCT FROM 'array'
 THEN RETURN jsonb_build_object('ok',false,'code','invalid'); END IF;
 IF jsonb_array_length(p_dates)>31 OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_dates) x WHERE jsonb_typeof(x)<>'string' OR x#>>'{}' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
 THEN RETURN jsonb_build_object('ok',false,'code','invalid-date'); END IF;
 SELECT coalesce(array_agg(DISTINCT x ORDER BY x),'{}'::text[]) INTO wanted FROM jsonb_array_elements_text(p_dates) x;
 IF cardinality(wanted)<>jsonb_array_length(p_dates) THEN RETURN jsonb_build_object('ok',false,'code','duplicate-date'); END IF;
 PERFORM 1 FROM public.coser_native_attendance_readiness WHERE (tenant_id,session_id)=(p_t,p_s) AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','attendance-not-ready'); END IF;
 PERFORM 1 FROM public.coser_native_settings WHERE (tenant_id,session_id)=(p_t,p_s) FOR SHARE;
 PERFORM 1 FROM public.coser_event_config WHERE (tenant_id,session_id)=(p_t,p_s) FOR UPDATE;
 PERFORM 1 FROM public.sessions WHERE (tenant_id,id)=(p_t,p_s) FOR SHARE;
 PERFORM 1 FROM public.coser_event_option WHERE (tenant_id,session_id,kind)=(p_t,p_s,'photographer') FOR SHARE;
 SELECT * INTO e FROM public.coser_entry WHERE (tenant_id,session_id,contest_native_reg_id,kind)=(p_t,p_s,p_reg,'photographer') FOR UPDATE;
 IF NOT FOUND OR e.status<>'accepted' THEN RETURN jsonb_build_object('ok',false,'code','not-accepted'); END IF;
 SELECT * INTO r FROM public.registrations WHERE (tenant_id,session_id,id,coser_native_core_receipt_id,coser_native_core_kind)=(p_t,p_s,p_reg,e.receipt_id,e.kind) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','native-mapping-missing'); END IF;
 SELECT * INTO av FROM public.coser_native_availability WHERE (tenant_id,session_id,registration_id)=(p_t,p_s,p_reg) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','availability-missing'); END IF;
 IF NOT wanted<@av.availability OR NOT wanted<@public.coser_native_allowed_dates(p_t,p_s,'photographer')
 THEN RETURN jsonb_build_object('ok',false,'code','invalid-date'); END IF;
 SELECT * INTO old FROM public.coser_native_photo_workdays WHERE (tenant_id,session_id,registration_id)=(p_t,p_s,p_reg) FOR UPDATE;
 IF old.revision IS DISTINCT FROM p_expected THEN RETURN jsonb_build_object('ok',false,'code','stale'); END IF;
 prior:=coalesce(old.work_dates,'{}'::text[]);
 IF wanted=prior THEN RETURN jsonb_build_object('ok',true,'workDates',prior,'workRevision',old.revision,'replayed',true); END IF;
 -- Schedule frozen once any real arrival evidence exists. Avoid implicit overall status reversal or moving historical arrivals.
 IF e.checked_in_at IS NOT NULL OR EXISTS(SELECT 1 FROM public.coser_native_dated_arrivals WHERE (tenant_id,session_id,registration_id)=(p_t,p_s,p_reg))
 THEN RETURN jsonb_build_object('ok',false,'code','attendance-exists'); END IF;
 rev:=gen_random_uuid();
 INSERT INTO public.coser_native_photo_workdays(tenant_id,session_id,registration_id,work_dates,revision,actor_id)
 VALUES(p_t,p_s,p_reg,wanted,rev,p_actor)
 ON CONFLICT(registration_id) DO UPDATE SET work_dates=excluded.work_dates,revision=excluded.revision,actor_id=excluded.actor_id,updated_at=clock_timestamp();
 INSERT INTO public.coser_native_attendance_audit(tenant_id,session_id,registration_id,actor_id,event_type,before_state,after_state)
 VALUES(p_t,p_s,p_reg,p_actor,'workdays',to_jsonb(prior),to_jsonb(wanted));
 RETURN jsonb_build_object('ok',true,'workDates',wanted,'workRevision',rev);
END $f$;
REVOKE ALL ON FUNCTION public.coser_native_photo_workdays(text,text,text,jsonb,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.coser_native_photo_workdays(text,text,text,jsonb,uuid,text) TO service_role;

CREATE FUNCTION public.coser_native_date_roster(p_t text,p_s text,p_date text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 WITH allowed AS(
   SELECT 1 WHERE p_t='tuibile' AND p_s='SES_46f5567c897d42a181d6' AND p_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
   AND EXISTS(SELECT 1 FROM unnest(ARRAY['solo','duo','talent','debut','photographer']) k WHERE p_date=ANY(public.coser_native_allowed_dates(p_t,p_s,k)))
 ), native AS (
   SELECT r.id registration_id,e.receipt_id,e.kind,e.checked_in_at overall_checked_in_at,
     a.assigned_date,coalesce(w.work_dates,'{}'::text[]) work_dates,
     public.coser_native_attendance_fee_ready(r) fee_ready
   FROM public.coser_entry e JOIN public.registrations r ON (r.tenant_id,r.session_id,r.id,r.coser_native_core_receipt_id,r.coser_native_core_kind)=(e.tenant_id,e.session_id,e.contest_native_reg_id,e.receipt_id,e.kind)
   JOIN public.coser_native_availability a ON (a.tenant_id,a.session_id,a.registration_id)=(r.tenant_id,r.session_id,r.id)
   LEFT JOIN public.coser_native_photo_workdays w ON (w.tenant_id,w.session_id,w.registration_id)=(r.tenant_id,r.session_id,r.id)
   WHERE (r.tenant_id,r.session_id)=(p_t,p_s) AND e.status='accepted' AND r.review_status='已錄取'
 ), expected AS (
   SELECT n.*,p.role FROM native n CROSS JOIN LATERAL unnest(CASE WHEN n.kind='duo' THEN ARRAY['duo-1','duo-2'] ELSE ARRAY[n.kind] END) p(role)
   WHERE ((n.kind='photographer' AND p_date=ANY(n.work_dates)) OR (n.kind<>'photographer' AND n.assigned_date=p_date))
     AND p_date=ANY(public.coser_native_allowed_dates(p_t,p_s,n.kind))
 ), rows AS (
   SELECT x.*,a.checked_in_at,a.revision,a.identity_verified,a.onsite_signature_verified
   FROM expected x LEFT JOIN public.coser_native_dated_arrivals a
   ON (a.tenant_id,a.session_id,a.registration_id,a.activity_date,a.person_role)=(p_t,p_s,x.registration_id,p_date,x.role)
 ), legacy_unknown AS (
   SELECT count(*) registration_count,coalesce(sum(CASE WHEN e.kind='duo' THEN 2 ELSE 1 END),0) person_count
   FROM public.coser_entry e WHERE (e.tenant_id,e.session_id)=(p_t,p_s) AND e.status='accepted'
   AND NOT EXISTS(SELECT 1 FROM native n WHERE n.receipt_id=e.receipt_id AND n.kind=e.kind)
 ), unassigned AS (
   SELECT count(*) registration_count,coalesce(sum(CASE WHEN n.kind='duo' THEN 2 ELSE 1 END),0) person_count FROM native n
   WHERE (n.kind='photographer' AND cardinality(n.work_dates)=0) OR (n.kind<>'photographer' AND n.assigned_date IS NULL)
 )
 SELECT CASE WHEN NOT public.coser_native_attendance_enabled(p_t,p_s) THEN jsonb_build_object('ok',false,'code','attendance-not-ready')
 WHEN NOT EXISTS(SELECT 1 FROM allowed) THEN jsonb_build_object('ok',false,'code','invalid-date')
 ELSE jsonb_build_object('ok',true,
   'rows',coalesce((SELECT jsonb_agg(jsonb_build_object('registrationId',registration_id,'receipt',receipt_id,'kind',kind,'role',role,
   'activityDate',p_date,'checkedIn',checked_in_at IS NOT NULL,'attendanceRevision',revision,'identityVerified',coalesce(identity_verified,false),
   'onsiteSignatureVerified',coalesce(onsite_signature_verified,false),'overallCheckedIn',overall_checked_in_at IS NOT NULL,'feeReady',fee_ready)
   ORDER BY registration_id,role) FROM rows),'[]'::jsonb),
   'registrationCount',(SELECT count(DISTINCT registration_id) FROM rows),
   'personCount',(SELECT count(*) FROM rows),
   'checkedInCount',(SELECT count(*) FROM rows WHERE checked_in_at IS NOT NULL),
   'unassignedRegistrationCount',(SELECT registration_count FROM unassigned)+(SELECT registration_count FROM legacy_unknown),
   'unassignedPersonCount',(SELECT person_count FROM unassigned)+(SELECT person_count FROM legacy_unknown)) END;
$f$;
REVOKE ALL ON FUNCTION public.coser_native_date_roster(text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.coser_native_date_roster(text,text,text) TO service_role;

CREATE FUNCTION public.coser_native_attendance_schedule_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
BEGIN
 IF NEW.assigned_date IS DISTINCT FROM OLD.assigned_date AND EXISTS(SELECT 1 FROM public.coser_native_dated_arrivals a
 WHERE (a.tenant_id,a.session_id,a.registration_id)=(OLD.tenant_id,OLD.session_id,OLD.registration_id))
 THEN RAISE EXCEPTION 'actual attendance evidence exists' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $f$;
CREATE TRIGGER coser_native_attendance_schedule_guard BEFORE UPDATE OF assigned_date ON public.coser_native_availability
 FOR EACH ROW EXECUTE FUNCTION public.coser_native_attendance_schedule_guard();
REVOKE ALL ON FUNCTION public.coser_native_attendance_schedule_guard() FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.coser_native_attendance_rollup_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE mapped boolean; ready boolean;
BEGIN
 SELECT EXISTS(SELECT 1 FROM public.coser_native_availability a WHERE (a.tenant_id,a.session_id,a.registration_id)=(OLD.tenant_id,OLD.session_id,OLD.contest_native_reg_id)) INTO mapped;
 IF NOT mapped THEN RETURN NEW; END IF;
 -- During disabled staging the original protected check-in routes remain unchanged.
 -- Lock readiness only for check-in/door changes, or when an accepted entry is withdrawn.
 IF (NEW.checked_in_at,NEW.solo_door_verified,NEW.door_a_verified,NEW.door_b_verified,NEW.status)
 IS NOT DISTINCT FROM (OLD.checked_in_at,OLD.solo_door_verified,OLD.door_a_verified,OLD.door_b_verified,OLD.status)
 THEN RETURN NEW; END IF;
 -- Read and lock the exact row in one statement; a concurrent activation cannot leave a stale boolean.
 SELECT enabled INTO ready FROM public.coser_native_attendance_readiness
 WHERE (tenant_id,session_id)=(OLD.tenant_id,OLD.session_id) FOR SHARE;
 IF NOT coalesce(ready,false) THEN RETURN NEW; END IF;
 -- Canonical review can clear old door flags when no actual attendance exists; it may not invalidate recorded arrivals.
 IF OLD.status='accepted' AND NEW.status<>'accepted' AND EXISTS(SELECT 1 FROM public.coser_native_dated_arrivals d
 WHERE (d.tenant_id,d.session_id,d.registration_id)=(OLD.tenant_id,OLD.session_id,OLD.contest_native_reg_id) AND d.checked_in_at IS NOT NULL)
 THEN RAISE EXCEPTION 'clear authorized actual attendance before changing review' USING ERRCODE='23514'; END IF;
 IF (NEW.checked_in_at,NEW.solo_door_verified,NEW.door_a_verified,NEW.door_b_verified)
 IS DISTINCT FROM (OLD.checked_in_at,OLD.solo_door_verified,OLD.door_a_verified,OLD.door_b_verified)
 AND NOT(NEW.status<>OLD.status AND current_setting('bl.coser_core_review',true) IS NOT DISTINCT FROM jsonb_build_array(OLD.tenant_id,OLD.session_id,OLD.receipt_id,OLD.kind,OLD.status,NEW.status)::text)
 AND current_setting('bl.coser_date_rollup',true) IS DISTINCT FROM jsonb_build_array(OLD.tenant_id,OLD.session_id,OLD.contest_native_reg_id,OLD.receipt_id,OLD.kind)::text
 THEN RAISE EXCEPTION 'use canonical dated arrival' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $f$;
CREATE TRIGGER coser_native_attendance_rollup_guard BEFORE UPDATE ON public.coser_entry
 FOR EACH ROW EXECUTE FUNCTION public.coser_native_attendance_rollup_guard();
REVOKE ALL ON FUNCTION public.coser_native_attendance_rollup_guard() FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.coser_native_mark_arrival(p_t text,p_s text,p_reg text,p_role text,p_date text,
 p_checked boolean,p_expected uuid,p_actor text,p_identity boolean,p_onsite_signature boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE r public.registrations%rowtype; e public.coser_entry%rowtype; av public.coser_native_availability%rowtype;
 w public.coser_native_photo_workdays%rowtype; old public.coser_native_dated_arrivals%rowtype;
 required_count int; arrived_count int; prior_complete boolean; complete boolean; days text[]; roles text[];
 rev uuid; stamp timestamptz; transition jsonb; prior_stamp timestamptz;
BEGIN
 IF p_t IS DISTINCT FROM 'tuibile' OR p_s IS DISTINCT FROM 'SES_46f5567c897d42a181d6' OR p_reg IS NULL OR p_date IS NULL
 OR p_date !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR p_role NOT IN ('solo','duo-1','duo-2','talent','debut','photographer')
 OR p_checked IS NULL OR p_identity IS NULL OR p_onsite_signature IS NULL OR nullif(trim(p_actor),'') IS NULL OR length(p_actor)>200
 THEN RETURN jsonb_build_object('ok',false,'code','invalid'); END IF;
 PERFORM 1 FROM public.coser_native_attendance_readiness WHERE (tenant_id,session_id)=(p_t,p_s) AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','attendance-not-ready'); END IF;
 PERFORM 1 FROM public.coser_native_settings WHERE (tenant_id,session_id)=(p_t,p_s) FOR SHARE;
 PERFORM 1 FROM public.coser_event_config WHERE (tenant_id,session_id)=(p_t,p_s) FOR UPDATE;
 PERFORM 1 FROM public.sessions WHERE (tenant_id,id)=(p_t,p_s) FOR SHARE;
 SELECT * INTO e FROM public.coser_entry WHERE (tenant_id,session_id,contest_native_reg_id)=(p_t,p_s,p_reg) FOR UPDATE;
 IF NOT FOUND OR e.status<>'accepted' THEN RETURN jsonb_build_object('ok',false,'code','not-accepted'); END IF;
 PERFORM 1 FROM public.coser_event_option WHERE (tenant_id,session_id,kind)=(p_t,p_s,e.kind) FOR SHARE;
 SELECT * INTO r FROM public.registrations WHERE (tenant_id,session_id,id,coser_native_core_receipt_id,coser_native_core_kind)=(p_t,p_s,p_reg,e.receipt_id,e.kind) FOR UPDATE;
 IF NOT FOUND OR r.review_status<>'已錄取' THEN RETURN jsonb_build_object('ok',false,'code','native-mapping-missing'); END IF;
 SELECT * INTO av FROM public.coser_native_availability WHERE (tenant_id,session_id,registration_id)=(p_t,p_s,p_reg) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','availability-missing'); END IF;
 roles:=CASE WHEN e.kind='duo' THEN ARRAY['duo-1','duo-2'] ELSE ARRAY[e.kind] END;
 IF NOT p_role=ANY(roles) THEN RETURN jsonb_build_object('ok',false,'code','role'); END IF;
 IF e.kind='photographer' THEN
   SELECT * INTO w FROM public.coser_native_photo_workdays WHERE (tenant_id,session_id,registration_id)=(p_t,p_s,p_reg) FOR UPDATE;
   days:=coalesce(w.work_dates,'{}'::text[]);
 ELSE days:=CASE WHEN av.assigned_date IS NULL THEN '{}'::text[] ELSE ARRAY[av.assigned_date] END; END IF;
 IF NOT p_date=ANY(days) OR NOT p_date=ANY(public.coser_native_allowed_dates(p_t,p_s,e.kind))
 THEN RETURN jsonb_build_object('ok',false,'code','date-not-assigned'); END IF;
 IF p_checked AND NOT public.coser_native_attendance_fee_ready(r) THEN RETURN jsonb_build_object('ok',false,'code','payment-required'); END IF;
 IF p_checked AND p_role IN ('solo','duo-1','duo-2') AND (NOT p_identity OR NOT p_onsite_signature)
 THEN RETURN jsonb_build_object('ok',false,'code','door-verification-required'); END IF;
 required_count:=cardinality(days)*cardinality(roles);
 SELECT count(*) INTO arrived_count FROM public.coser_native_dated_arrivals a
 WHERE (a.tenant_id,a.session_id,a.registration_id)=(p_t,p_s,p_reg) AND a.activity_date=ANY(days) AND a.person_role=ANY(roles) AND a.checked_in_at IS NOT NULL;
 prior_complete:=required_count>0 AND arrived_count=required_count;
 IF (e.checked_in_at IS NOT NULL) IS DISTINCT FROM prior_complete OR
 (r.checkin_at IS NOT NULL) IS DISTINCT FROM (e.checked_in_at IS NOT NULL)
 THEN RETURN jsonb_build_object('ok',false,'code','overall-history-unverified'); END IF;
 SELECT * INTO old FROM public.coser_native_dated_arrivals WHERE (tenant_id,session_id,registration_id,activity_date,person_role)=(p_t,p_s,p_reg,p_date,p_role) FOR UPDATE;
 IF old.revision IS DISTINCT FROM p_expected THEN RETURN jsonb_build_object('ok',false,'code','stale'); END IF;
 IF (old.checked_in_at IS NOT NULL)=p_checked THEN RETURN jsonb_build_object('ok',true,'checkedIn',p_checked,'attendanceRevision',old.revision,'overallCheckedIn',prior_complete,'replayed',true); END IF;
 rev:=gen_random_uuid();stamp:=CASE WHEN p_checked THEN clock_timestamp() ELSE NULL END;
 INSERT INTO public.coser_native_dated_arrivals(tenant_id,session_id,registration_id,activity_date,person_role,checked_in_at,identity_verified,onsite_signature_verified,revision,actor_id)
 VALUES(p_t,p_s,p_reg,p_date,p_role,stamp,p_checked AND p_identity,p_checked AND p_onsite_signature,rev,p_actor)
 ON CONFLICT(registration_id,activity_date,person_role) DO UPDATE SET checked_in_at=excluded.checked_in_at,identity_verified=excluded.identity_verified,
 onsite_signature_verified=excluded.onsite_signature_verified,revision=excluded.revision,actor_id=excluded.actor_id,updated_at=clock_timestamp();
 SELECT count(*) INTO arrived_count FROM public.coser_native_dated_arrivals a
 WHERE (a.tenant_id,a.session_id,a.registration_id)=(p_t,p_s,p_reg) AND a.activity_date=ANY(days) AND a.person_role=ANY(roles) AND a.checked_in_at IS NOT NULL;
 complete:=required_count>0 AND arrived_count=required_count;
 PERFORM set_config('bl.coser_date_rollup',jsonb_build_array(p_t,p_s,p_reg,e.receipt_id,e.kind)::text,true);
 -- These are the five already-installed AND independently verified protected canonical transitions.
 IF e.kind='duo' THEN
   transition:=public.coser_duo_door_confirm(p_t,p_s,e.receipt_id,CASE WHEN p_role='duo-1' THEN 1 ELSE 2 END,p_checked);
   IF transition->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'protected attendance transition rejected'; END IF;
 END IF;
 IF complete IS DISTINCT FROM prior_complete THEN
   IF e.kind='solo' THEN transition:=public.coser_solo_checkin(p_t,p_s,e.receipt_id,complete,p_identity,p_onsite_signature);
   ELSIF e.kind='photographer' THEN transition:=public.coser_native_photographer_checkin(p_t,p_s,e.receipt_id,complete);
   ELSE transition:=public.coser_update_stage_or_checkin(p_t,p_s,e.receipt_id,e.kind,'checkin',NULL,complete); END IF;
   IF transition->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'protected attendance transition rejected'; END IF;
 END IF;
 SELECT checked_in_at INTO prior_stamp FROM public.coser_entry WHERE (tenant_id,session_id,receipt_id,kind)=(p_t,p_s,e.receipt_id,e.kind);
 IF (prior_stamp IS NOT NULL) IS DISTINCT FROM complete OR NOT EXISTS(SELECT 1 FROM public.registrations nr
 WHERE (nr.tenant_id,nr.session_id,nr.id)=(p_t,p_s,p_reg)
 AND (nr.checkin_at IS NOT NULL)=complete AND nr.checkin_at IS NOT DISTINCT FROM prior_stamp)
 THEN RAISE EXCEPTION 'canonical attendance rollup incomplete'; END IF;
 -- Scope is valid only for the protected transition above; clear the local context after success.
 PERFORM set_config('bl.coser_date_rollup','',true);
 INSERT INTO public.coser_native_attendance_audit(tenant_id,session_id,registration_id,actor_id,event_type,before_state,after_state)
 VALUES(p_t,p_s,p_reg,p_actor,'arrival',jsonb_build_object('date',p_date,'role',p_role,'checkedIn',old.checked_in_at IS NOT NULL,'overallCheckedIn',prior_complete),
 jsonb_build_object('date',p_date,'role',p_role,'checkedIn',p_checked,'overallCheckedIn',complete));
 RETURN jsonb_build_object('ok',true,'checkedIn',p_checked,'attendanceRevision',rev,'overallCheckedIn',complete);
EXCEPTION WHEN raise_exception OR check_violation THEN
 -- Entire block rolls back both evidence and protected transitions on a rejection.
 RETURN jsonb_build_object('ok',false,'code','protected-transition-rejected');
END $f$;
REVOKE ALL ON FUNCTION public.coser_native_mark_arrival(text,text,text,text,text,boolean,uuid,text,boolean,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.coser_native_mark_arrival(text,text,text,text,text,boolean,uuid,text,boolean,boolean) TO service_role;
CREATE OR REPLACE FUNCTION public.coser_native_staff_roster(p_t text,p_s text,p_onsite boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb; item jsonb; mapped text; dates text[]; assigned text; workdays text[]; workrev uuid; output jsonb:='[]'::jsonb;
BEGIN
 IF p_t IS DISTINCT FROM 'tuibile' OR p_s IS DISTINCT FROM 'SES_46f5567c897d42a181d6' THEN RETURN jsonb_build_object('entries','[]'::jsonb); END IF;
 result:=public.coser_wire_staff_roster(p_t,p_s,p_onsite);
 IF jsonb_typeof(result->'entries') IS DISTINCT FROM 'array' THEN RETURN result; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(result->'entries') LOOP
   mapped:=NULL;
   IF item->>'receipt' ~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' AND item->>'kind' IN ('solo','duo','talent','debut','photographer') THEN
    SELECT r.id INTO mapped FROM public.coser_entry e
    JOIN public.coser_native_core_receipts c ON (c.tenant_id,c.session_id,c.receipt_id,c.member_id)=(e.tenant_id,e.session_id,e.receipt_id,e.member_id)
    JOIN public.registrations r ON (r.tenant_id,r.session_id,r.id)=(e.tenant_id,e.session_id,e.contest_native_reg_id)
    WHERE (e.tenant_id,e.session_id,e.receipt_id,e.kind)=(p_t,p_s,(item->>'receipt')::uuid,item->>'kind')
    AND r.id='REG-COSER-'||replace(e.receipt_id::text,'-','')||'-'||e.kind
    AND (r.coser_native_core_receipt_id,r.coser_native_core_kind)=(e.receipt_id,e.kind);
   END IF;
   IF mapped IS NOT NULL THEN
      SELECT a.availability,a.assigned_date INTO dates,assigned FROM public.coser_native_availability a
      WHERE (a.tenant_id,a.session_id,a.registration_id)=(p_t,p_s,mapped);
      item:=item||jsonb_build_object('registrationId',mapped);
      IF FOUND THEN
        item:=item||jsonb_build_object('availability',dates,'assignedDate',assigned);
        IF item->>'kind'='photographer' AND public.coser_native_attendance_enabled(p_t,p_s) THEN
          SELECT w.work_dates,w.revision INTO workdays,workrev FROM public.coser_native_photo_workdays w
          WHERE (w.tenant_id,w.session_id,w.registration_id)=(p_t,p_s,mapped);
          item:=item||jsonb_build_object('workDates',coalesce(workdays,'{}'::text[]),'workRevision',workrev);
        END IF;
      END IF;
   END IF;
   output:=output||jsonb_build_array(item);
 END LOOP;
 RETURN result||jsonb_build_object('entries',output);
END $$;
CREATE OR REPLACE FUNCTION public.coser_native_read_mine(t text,s text,m text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p_t ALIAS FOR $1; p_s ALIAS FOR $2; p_m ALIAS FOR $3; result jsonb; item jsonb; mapped text; dates text[]; assigned text; workdays text[]; workrev uuid; output jsonb:='[]'::jsonb;
BEGIN
 IF p_t IS DISTINCT FROM 'tuibile' OR p_s IS DISTINCT FROM 'SES_46f5567c897d42a181d6' OR nullif(trim(p_m),'') IS NULL THEN
 RETURN jsonb_build_object('entries','[]'::jsonb); END IF;
 result:=public.coser_wire_read_mine(p_t,p_s,p_m);
 IF jsonb_typeof(result->'entries') IS DISTINCT FROM 'array' THEN RETURN result; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(result->'entries') LOOP
   mapped:=NULL;
   IF item->>'receipt' ~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' AND item->>'kind' IN ('solo','duo','talent','debut','photographer') THEN
    SELECT r.id INTO mapped FROM public.coser_entry e
    JOIN public.coser_native_core_receipts c ON (c.tenant_id,c.session_id,c.receipt_id,c.member_id)=(e.tenant_id,e.session_id,e.receipt_id,e.member_id)
    JOIN public.registrations r ON (r.tenant_id,r.session_id,r.id)=(e.tenant_id,e.session_id,e.contest_native_reg_id)
    WHERE (e.tenant_id,e.session_id,e.receipt_id,e.kind,e.member_id)=(p_t,p_s,(item->>'receipt')::uuid,item->>'kind',p_m)
    AND r.id='REG-COSER-'||replace(e.receipt_id::text,'-','')||'-'||e.kind
    AND (r.coser_native_core_receipt_id,r.coser_native_core_kind)=(e.receipt_id,e.kind);
   END IF;
   IF mapped IS NOT NULL THEN
      SELECT a.availability,a.assigned_date INTO dates,assigned FROM public.coser_native_availability a
      WHERE (a.tenant_id,a.session_id,a.registration_id)=(p_t,p_s,mapped);
      item:=item||jsonb_build_object('registrationId',mapped);
      IF FOUND THEN
        item:=item||jsonb_build_object('availability',dates,'assignedDate',assigned);
        IF item->>'kind'='photographer' AND public.coser_native_attendance_enabled(p_t,p_s) THEN
          SELECT w.work_dates,w.revision INTO workdays,workrev FROM public.coser_native_photo_workdays w
          WHERE (w.tenant_id,w.session_id,w.registration_id)=(p_t,p_s,mapped);
          item:=item||jsonb_build_object('workDates',coalesce(workdays,'{}'::text[]),'workRevision',workrev);
        END IF;
      END IF;
   END IF;
   output:=output||jsonb_build_array(item);
 END LOOP;
 RETURN result||jsonb_build_object('entries',output);
END $$;
REVOKE ALL ON FUNCTION public.coser_native_staff_roster(text,text,boolean) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.coser_native_read_mine(text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.coser_native_staff_roster(text,text,boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.coser_native_read_mine(text,text,text) TO service_role;




COMMIT;
