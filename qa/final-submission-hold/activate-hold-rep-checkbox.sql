-- Approved text-version candidate. Apply only in coordinated final activation; independent inactive history schema first.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='15s';
-- Atomically activate all prospective hold and representative v3 gates only after the verified enabled Worker is ready.
DO $gates_preflight$
BEGIN
 IF (SELECT count(*) FROM bl_agreement_private.final_submission_readiness WHERE tenant='tuibile' AND NOT enabled AND NOT native_enabled AND NOT bundle_enabled AND NOT duo_rep_enabled AND NOT cancel_enabled)<>1
 OR (SELECT enabled FROM bl_agreement_private.production_readiness WHERE tenant='tuibile' AND revision='2bl-signing-production-v1-20261231') IS DISTINCT FROM true
 OR (SELECT enabled FROM public.coser_native_attendance_readiness WHERE (tenant_id,session_id)=('tuibile','SES_46f5567c897d42a181d6')) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'Existing or prospective readiness changed; stop';END IF;
 PERFORM 1 FROM bl_agreement_private.final_submission_readiness WHERE tenant='tuibile' AND NOT enabled AND NOT native_enabled AND NOT bundle_enabled AND NOT duo_rep_enabled AND NOT cancel_enabled FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Prospective gate CAS preflight failed';END IF;
 IF EXISTS(SELECT 1 FROM bl_agreement_private.submission_groups) OR EXISTS(SELECT 1 FROM bl_agreement_private.deferred_bundle_merges)
 OR EXISTS(SELECT 1 FROM bl_agreement_private.duo_representative_stage) OR EXISTS(SELECT 1 FROM bl_agreement_private.duo_representative_receipt)
 OR EXISTS(SELECT 1 FROM bl_agreement_private.submission_final_notice_outbox) OR EXISTS(SELECT 1 FROM bl_agreement_private.manual_registration_consent)
 OR EXISTS(SELECT 1 FROM bl_agreement_private.bundle_checkbox_receipts) OR EXISTS(SELECT 1 FROM bl_agreement_private.bundle_checkbox_consents)
 OR (public.bl_agreement_candidate_bundle_checkbox_readiness('tuibile')->>'ready') IS DISTINCT FROM 'false'
 OR EXISTS(SELECT 1 FROM public.registrations WHERE final_submission_pending IS NOT NULL)
 THEN RAISE EXCEPTION 'Unexpected prospective evidence; stop';END IF;
END $gates_preflight$;
DO $activate_coser_contract$
DECLARE
 t constant text:='tuibile';s constant text:='SES_46f5567c897d42a181d6';
 old_sha constant text:='90152a63dcbc02c1bc02b79dda122d1a8f9040ed887e4288194c56e155a972a5';new_sha constant text:='5cd6704e9e1b7257c1b1212372a99b145b9eea0fb3f2edaabfeb845b4a6c1372';
 old_marker constant text:='【幻日祭活動規範合約｜261230-2】'||chr(10);new_marker constant text:='【幻日祭活動規範合約｜261231-1】'||chr(10);
 templ public.tenant_agreement_templates%rowtype;ses public.sessions%rowtype;option_row public.coser_event_option%rowtype;
 meta record;old_body text;new_body text;intro text;new_rule text;old_nonterms jsonb;new_nonterms jsonb;
 baseline_cfg jsonb;baseline_settings jsonb;template_result jsonb;intake boolean;new_slot int;updated_count int;
BEGIN
 -- Same lock ordering as the actual canonical/date intake to avoid partially visible rule updates.
 SELECT to_jsonb(x) INTO baseline_settings FROM public.coser_native_settings x WHERE (x.tenant_id,x.session_id)=(t,s) FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Coser settings absent';END IF;
 SELECT to_jsonb(x),x.accepting INTO baseline_cfg,intake FROM public.coser_event_config x WHERE (x.tenant_id,x.session_id)=(t,s) FOR UPDATE;
 IF NOT FOUND OR intake IS DISTINCT FROM true THEN RAISE EXCEPTION 'Coser intake changed; stop';END IF;
 SELECT * INTO ses FROM public.sessions x WHERE (x.tenant_id,x.id)=(t,s) FOR UPDATE;
 IF NOT FOUND OR ses.agreement_required IS DISTINCT FROM true OR ses.agreement_title IS DISTINCT FROM '幻日祭活動規範合約' OR ses.agreement_version IS DISTINCT FROM '261230-2' OR coalesce(ses.agreement_content,'')<>'' OR ses.agreement_updated_at IS DISTINCT FROM '2026-12-30T16:16:40.335+00:00'::timestamptz THEN RAISE EXCEPTION 'Session agreement changed; stop';END IF;
 PERFORM 1 FROM public.coser_event_option x WHERE (x.tenant_id,x.session_id)=(t,s) ORDER BY kind FOR UPDATE;
 IF (SELECT count(*) FROM public.coser_event_option WHERE (tenant_id,session_id)=(t,s))<>5 THEN RAISE EXCEPTION 'Coser rule set changed';END IF;
 IF EXISTS(SELECT 1 FROM public.coser_entry e WHERE (e.tenant_id,e.session_id)=(t,s) AND e.status IN ('pending','supplement','accepted')) THEN RAISE EXCEPTION 'Active Coser applications appeared; review before policy migration';END IF;
 -- Serialize tenant template allocation and preserve all original slots exactly.
 PERFORM pg_advisory_xact_lock(hashtextextended('agreement-template-v2:'||t,0));
 LOCK TABLE public.tenant_agreement_templates IN SHARE ROW EXCLUSIVE MODE;
 SELECT * INTO templ FROM public.tenant_agreement_templates x WHERE x.tenant_id=t AND x.slot_no=2;
 IF NOT FOUND OR templ.title IS DISTINCT FROM '幻日祭活動規範合約' OR templ.version IS DISTINCT FROM '261230-2' OR encode(sha256(convert_to(templ.content,'UTF8')),'hex') IS DISTINCT FROM old_sha THEN RAISE EXCEPTION 'Slot 2 prior body changed';END IF;
 IF EXISTS(SELECT 1 FROM public.tenant_agreement_templates x WHERE x.tenant_id=t AND btrim(x.version)='261231-1') THEN RAISE EXCEPTION 'New version already exists; verify state before retrying';END IF;
 IF EXISTS(SELECT 1 FROM bl_agreement_private.coser_rule_revision_history WHERE tenant=t AND session_id=s) THEN RAISE EXCEPTION 'Unexpected prior history; verify state before retrying';END IF;
 old_body:=templ.content;new_body:=old_body;
 IF (length(new_body)-length(replace(new_body,'全國賽單人組由本人報名，雙人組由一位代表填寫兩位選手資料；兩位選手均須知悉及各自確認合約。','')))<>length('全國賽單人組由本人報名，雙人組由一位代表填寫兩位選手資料；兩位選手均須知悉及各自確認合約。') THEN RAISE EXCEPTION 'Unexpected contract phrase source';END IF;
 new_body:=replace(new_body,'全國賽單人組由本人報名，雙人組由一位代表填寫兩位選手資料；兩位選手均須知悉及各自確認合約。','全國賽單人組由本人報名；雙人組由一位代表填寫本人、隊友姓名、角色、年齡、電話、電子郵件及共同演出資料；代表須先向隊友說明活動規範與個資告知，取得其同意提供上述資料及代表本組報名。隊友無須另行網路報名。');
 IF (length(new_body)-length(replace(new_body,'全國大賽選手須本人攜帶證件供核對，雙人組各自確認；不收證件字號或影本。','')))<>length('全國大賽選手須本人攜帶證件供核對，雙人組各自確認；不收證件字號或影本。') THEN RAISE EXCEPTION 'Unexpected contract phrase source';END IF;
 new_body:=replace(new_body,'全國大賽選手須本人攜帶證件供核對，雙人組各自確認；不收證件字號或影本。','全國大賽選手須本人攜帶證件供現場核對；雙人組兩位選手均須到場，本人確認規範及親簽簽到，不收證件字號或影本。');
 IF (length(new_body)-length(replace(new_body,'雙人組每位選手各自確認；現場報到由本人依主辦流程核對及親簽簽到。','')))<>length('雙人組每位選手各自確認；現場報到由本人依主辦流程核對及親簽簽到。') THEN RAISE EXCEPTION 'Unexpected contract phrase source';END IF;
 new_body:=replace(new_body,'雙人組每位選手各自確認；現場報到由本人依主辦流程核對及親簽簽到。','雙人組由代表勾選確認已向隊友說明並取得同意提供上述五項資料及代表本組報名，不代替隊友本人簽名。現場報到時，兩位選手各自依主辦流程核對、確認規範及親簽簽到。');
 IF encode(sha256(convert_to(new_body,'UTF8')),'hex') IS DISTINCT FROM new_sha OR length(new_body)<>2288 THEN RAISE EXCEPTION 'New contract digest mismatch';END IF;
 FOR meta IN SELECT * FROM (VALUES
 ('solo','c7981997-70b1-47eb-b482-8fe6a0a3b865','d39c5a7336a8ad2e636d57eb1b3e8dbdc25dc65a83b4b179d19af3be578cfd85','25f64572-e4e9-4375-8003-b822302afea2','c3637ccac4c30042450540e4709bcfed26d88e55a3279b71e96acf5d40909bf6'),
('duo','ca46815c-f419-4e60-98dd-05906bc34f01','bb3fb35d5a5e1b92490108dd30204b280ffa94d6bd3bdd5bb272812ef6bcf601','af99ede0-1a42-429a-a70e-9ce0fa49a58d','609dc569775b0fc568b251fda9b31eb451d7105b8a05b57814e3288f5342ee94'),
('talent','aaf13b51-783b-4d0f-ae37-35d9ac90d5d5','297305568c361d19a192e7e98b3c7a6772c411130c9d51b6f36f7b2caf925e32','66b40cd1-adc5-4374-a995-015faa1b07fd','cfd0d9e6d29848db95b5469be007aec0530c32d98366bd807eb1c3cc7d90234c'),
('debut','eb276490-3c0b-4200-970c-c30d9f91cf8b','a238d4fe52fe66f0502eeae79869c9dbe3a9c0bc5dcacaf488d116b8851e8e77','ac2ecd2b-efcf-472f-8b28-c2a424b3e512','61cc159f29a03862d632b5672aa6e8da6d4b3e0bf5ab816a433354af41d5642b'),
('photographer','75a2031b-bff5-4709-a992-abf819270387','c2d78d2863800a80bd8a67724d20c70b2d2eb0c94a6335fe8afbf0d94730677a','8d11861c-57db-48ce-be98-f22977ed89f0','425cac47200f4c7ca1ea5753d472d3a3347ab64795af3bc644c361b04aaba6c6')
 ) AS p(kind,old_revision,old_rule_sha,new_revision,new_rule_sha) ORDER BY kind LOOP
  SELECT * INTO option_row FROM public.coser_event_option x WHERE (x.tenant_id,x.session_id,x.kind)=(t,s,meta.kind);
  IF NOT FOUND OR option_row.rule_version IS DISTINCT FROM meta.old_revision OR encode(sha256(convert_to(option_row.rule_text,'UTF8')),'hex') IS DISTINCT FROM meta.old_rule_sha OR (length(option_row.rule_text)-length(replace(option_row.rule_text,old_marker,'')))<>length(old_marker) OR split_part(option_row.rule_text,old_marker,2) IS DISTINCT FROM old_body THEN RAISE EXCEPTION 'Coser old rule changed: %',meta.kind;END IF;
  intro:=split_part(option_row.rule_text,old_marker,1);
  IF meta.kind='duo' THEN
 IF (length(intro)-length(replace(intro,'先組隊，由一位代表一次填寫兩位選手資料、作品／角色、演出名稱及內容，附可檢視的出角照片連結。','')))<>length('先組隊，由一位代表一次填寫兩位選手資料、作品／角色、演出名稱及內容，附可檢視的出角照片連結。') THEN RAISE EXCEPTION 'Unexpected contract phrase source';END IF;
 intro:=replace(intro,'先組隊，由一位代表一次填寫兩位選手資料、作品／角色、演出名稱及內容，附可檢視的出角照片連結。','先組隊，由一位代表填寫本人資料、隊友姓名、角色、年齡、電話、電子郵件及共同演出作品／角色、演出名稱與內容，附可檢視的出角照片連結；隊友不需提供完整生日或另行登入。');
 IF (length(intro)-length(replace(intro,'送出後待審核；兩位選手皆須參加報到及各自確認合約。','')))<>length('送出後待審核；兩位選手皆須參加報到及各自確認合約。') THEN RAISE EXCEPTION 'Unexpected contract phrase source';END IF;
 intro:=replace(intro,'送出後待審核；兩位選手皆須參加報到及各自確認合約。','代表於送出前勾選同意活動規範及個資告知，確認已向隊友說明並取得同意提供五項資料及代表本組報名，送出後待審核。兩位選手均須參加現場報到、本人核對及親簽；未滿18歲須取得家長或法定代理人同意。');
  END IF;
  new_rule:=intro||new_marker||new_body;
  IF encode(sha256(convert_to(new_rule,'UTF8')),'hex') IS DISTINCT FROM meta.new_rule_sha THEN RAISE EXCEPTION 'Coser new rule digest mismatch: %',meta.kind;END IF;
  INSERT INTO bl_agreement_private.coser_rule_revision_history(tenant,session_id,kind,rule_version,rule_text,rule_sha256,contract_version,contract_sha256)
   VALUES(t,s,meta.kind,meta.old_revision,option_row.rule_text,meta.old_rule_sha,'261230-2',old_sha),
         (t,s,meta.kind,meta.new_revision,new_rule,meta.new_rule_sha,'261231-1',new_sha);
  old_nonterms:=to_jsonb(option_row)-'rule_text'-'rule_version';
  UPDATE public.coser_event_option x SET rule_text=new_rule,rule_version=meta.new_revision WHERE (x.tenant_id,x.session_id,x.kind)=(t,s,meta.kind) AND x.rule_version=meta.old_revision;
  GET DIAGNOSTICS updated_count=ROW_COUNT;IF updated_count<>1 THEN RAISE EXCEPTION 'Coser rule CAS failed';END IF;
  SELECT to_jsonb(x)-'rule_text'-'rule_version' INTO new_nonterms FROM public.coser_event_option x WHERE (x.tenant_id,x.session_id,x.kind)=(t,s,meta.kind);
  IF new_nonterms IS DISTINCT FROM old_nonterms THEN RAISE EXCEPTION 'Unexpected availability/name/capacity change';END IF;
 END LOOP;
 template_result:=public.create_agreement_template_v2(t,'AGR-261231-1-COSER','幻日祭活動規範合約','幻日祭活動規範合約','261231-1',new_body);
 new_slot:=(template_result->>'slot_no')::int;
 IF template_result->>'ok' IS DISTINCT FROM 'true' OR new_slot<4 OR NOT EXISTS(SELECT 1 FROM public.tenant_agreement_templates x WHERE x.tenant_id=t AND x.slot_no=new_slot AND x.version='261231-1' AND x.content=new_body AND x.title='幻日祭活動規範合約') THEN RAISE EXCEPTION 'Immutable new template allocation failed'; END IF;
 -- Explicit inline content avoids any dependency on supplementary slot fallback.
 UPDATE public.sessions x SET agreement_version='261231-1',agreement_content=new_body,agreement_updated_at=clock_timestamp()
 WHERE (x.tenant_id,x.id)=(t,s) AND x.agreement_version='261230-2' AND x.agreement_updated_at=ses.agreement_updated_at;
 GET DIAGNOSTICS updated_count=ROW_COUNT;IF updated_count<>1 THEN RAISE EXCEPTION 'Session agreement CAS failed';END IF;
 IF NOT EXISTS(SELECT 1 FROM public.sessions x WHERE (x.tenant_id,x.id)=(t,s) AND x.agreement_version='261231-1' AND x.agreement_content=new_body AND (to_jsonb(x)-'agreement_version'-'agreement_content'-'agreement_updated_at')=(to_jsonb(ses)-'agreement_version'-'agreement_content'-'agreement_updated_at'))
 OR NOT EXISTS(SELECT 1 FROM public.tenant_agreement_templates x WHERE x.tenant_id=t AND x.slot_no=2 AND to_jsonb(x)=to_jsonb(templ))
 OR (SELECT count(*) FROM bl_agreement_private.coser_rule_revision_history WHERE tenant=t AND session_id=s)<>10
 OR (SELECT to_jsonb(x) FROM public.coser_event_config x WHERE (x.tenant_id,x.session_id)=(t,s)) IS DISTINCT FROM baseline_cfg
 OR (SELECT to_jsonb(x) FROM public.coser_native_settings x WHERE (x.tenant_id,x.session_id)=(t,s)) IS DISTINCT FROM baseline_settings
 THEN RAISE EXCEPTION 'Contract activation postflight failed';END IF;
END $activate_coser_contract$;
DO $gates_activate$
DECLARE changed integer;
BEGIN
 UPDATE bl_agreement_private.final_submission_readiness SET enabled=true,native_enabled=true,bundle_enabled=true,duo_rep_enabled=true,cancel_enabled=true
 WHERE tenant='tuibile' AND NOT enabled AND NOT native_enabled AND NOT bundle_enabled AND NOT duo_rep_enabled AND NOT cancel_enabled;
 GET DIAGNOSTICS changed=ROW_COUNT;
 IF changed<>1 THEN RAISE EXCEPTION 'Prospective gate CAS failed';END IF;
 IF (public.bl_agreement_candidate_bundle_checkbox_readiness('tuibile')->>'ready') IS DISTINCT FROM 'true' OR (public.bl_agreement_candidate_native_hold_readiness('tuibile','bundle')->>'ready') IS DISTINCT FROM 'false'
 OR NOT bl_agreement_private.duo_rep_ready('tuibile','SES_46f5567c897d42a181d6')
 OR (SELECT count(*) FROM bl_agreement_private.final_submission_readiness WHERE tenant='tuibile' AND enabled AND native_enabled AND bundle_enabled AND duo_rep_enabled AND cancel_enabled)<>1
 OR (SELECT enabled FROM bl_agreement_private.production_readiness WHERE tenant='tuibile' AND revision='2bl-signing-production-v1-20261231') IS DISTINCT FROM true
 OR (SELECT enabled FROM public.coser_native_attendance_readiness WHERE (tenant_id,session_id)=('tuibile','SES_46f5567c897d42a181d6')) IS DISTINCT FROM true
 OR (SELECT accepting FROM public.coser_event_config WHERE (tenant_id,session_id)=('tuibile','SES_46f5567c897d42a181d6')) IS DISTINCT FROM true THEN RAISE EXCEPTION 'Prospective gate postflight failed';END IF;
END $gates_activate$;
COMMIT;
