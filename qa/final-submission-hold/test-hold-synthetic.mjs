import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
const db=new PGlite(),q=(sql,args=[])=>db.query(sql,args),one=async(sql,args=[]) => (await q(sql,args)).rows[0];
await db.exec(`
create role anon;create role authenticated;create role service_role;create schema bl_agreement_private;
create table public.registrations(id text primary key,tenant_id text,session_id text,coser_native_core_receipt_id uuid,coser_native_core_kind text,review_status text,payment_status text,paid_amount int,amount int,total_amount int,updated_at timestamptz default now());
create table public.coser_entry(tenant_id text,session_id text,receipt_id uuid,kind text,status text,contest_native_reg_id text,updated_at timestamptz default now());
create table bl_agreement_private.signing_scopes(id uuid primary key,tenant text,session_id text,registration_id text,role text,signer_id uuid,document jsonb,enabled boolean,paper_required_reason text);
create table bl_agreement_private.signed_proofs(scope_id uuid primary key references bl_agreement_private.signing_scopes(id),mode text);
create table test_receipts(request_id uuid primary key,receipt_id uuid,mapping jsonb);
create table test_notice(id text);create table public.payments(tenant_id text,registration_id text,reg_id text);create table public.coser_native_review_outbox(tenant_id text,registration_id text);
-- Synthetic fixture only. This stub models real canonical atomic creation, not actual money or production source.
create function public.bl_agreement_candidate_coser_native_dates(p_t text,p_s text,p_m text,p_req uuid,p_h text,p_entries jsonb,p_price_revision uuid,p_availability jsonb,p_contract_sources jsonb,p_signing_plans jsonb,p_deliveries jsonb) returns jsonb language plpgsql as $f$
declare rid uuid;ids jsonb:='[]';k text;j jsonb;regid text;price int;
begin
 select receipt_id,mapping into rid,ids from public.test_receipts where request_id=p_req;
 if found then return jsonb_build_object('ok',true,'receipt',rid,'registrations',ids,'replayed',true);end if;
 rid:=gen_random_uuid();ids:='[]';
 for k in select jsonb_object_keys(p_entries) loop
 regid:='REG-COSER-'||replace(rid::text,'-','')||'-'||k;price:=case k when 'solo' then 200 when 'duo' then 400 else 0 end;
 insert into public.registrations values(regid,p_t,p_s,rid,k,'待審核',case when price>0 then '未繳費' else '免費' end,0,price,price,now());
 insert into public.coser_entry values(p_t,p_s,rid,k,'pending',regid,now());
 ids:=ids||jsonb_build_array(jsonb_build_object('kind',k,'registrationId',regid));
 end loop;
 for j in select value from jsonb_array_elements(p_signing_plans) loop
 regid:='REG-COSER-'||replace(rid::text,'-','')||'-'||(j->>'kind');
 insert into bl_agreement_private.signing_scopes values((j->>'scopeId')::uuid,p_t,p_s,regid,j->>'role',(j->>'signerId')::uuid,j->'agreement',true,j->>'paperRequiredReason');
 end loop;
 insert into public.test_receipts values(p_req,rid,ids);
 return jsonb_build_object('ok',true,'receipt',rid,'registrations',ids,'replayed',false);
end $f$;
create function review_fixture(r text) returns void language plpgsql as $f$ begin insert into test_notice values(r);update registrations set review_status='已錄取' where id=r;end $f$;
`);
await db.exec(readFileSync(new URL('./coser-final-submission-hold.sql',import.meta.url),'utf8'));
const T='tuibile',S='SES_46f5567c897d42a181d6',A=randomUUID(),B=randomUUID(),C=randomUUID(),ADMIN=randomUUID(),REV='fixture-v3';
const plan=(kind,role,actor)=>({kind,role,signerId:actor,scopeId:randomUUID(),agreement:{revision:REV,title:'合成',content:'合成',version:'fixture'}});
const invoke=(request,plans,old=false)=>one('select public.bl_agreement_candidate_coser_native_dates'+(old?'':'_hold')+'($1,$2,$3,$4,$5,$6::jsonb,$7,$8::jsonb,$9::jsonb,$10::jsonb,$11::jsonb) v',[T,S,'fixture',request,'a'.repeat(64),JSON.stringify(Object.fromEntries(plans.map(x=>[x.kind,{}]))),randomUUID(),'{}','{}',JSON.stringify(plans),'[]']).then(x=>x.v);
const status=(r,k,a,t=T)=>one('select public.bl_agreement_candidate_submission_status($1,$2,$3,$4,$5) v',[t,S,r,k,a]).then(x=>x.v);
const finalize=(r,k,a,rev=REV)=>one('select public.bl_agreement_candidate_finalize_submission($1,$2,$3,$4,$5,$6) v',[T,S,r,k,a,rev]).then(x=>x.v);
const review=(r,k)=>one('select public.bl_agreement_candidate_verify_submission_paper($1,$2,$3,$4,$5,true) v',[T,S,r,k,ADMIN]).then(x=>x.v);
const proof=(p,mode)=>q('insert into bl_agreement_private.signed_proofs values($1,$2)',[p.scopeId,mode]);
const count=async(table)=>(await one('select count(*)::int n from '+table)).n;
const blocked=async(fn,code='55000')=>assert.rejects(fn,e=>e.code===code);
const solo=plan('solo','solo',A);await blocked(()=>invoke(randomUUID(),[solo]),'42501');assert.equal(await count('registrations'),0);
const legacy=plan('solo','solo',A),legacyReq=randomUUID(),old=await invoke(legacyReq,[legacy],true),oldReg=old.registrations[0].registrationId;
await q('update bl_agreement_private.final_submission_readiness set enabled=true where tenant=$1',[T]);
assert.equal((await invoke(legacyReq,[legacy])).submissionState,'legacy');assert.equal((await status(oldReg,'solo',A)).submissionState,'legacy');
await q("update registrations set review_status='已錄取',payment_status='已繳費',paid_amount=200 where id=$1",[oldReg]);assert.equal((await one('select paid_amount from registrations where id=$1',[oldReg])).paid_amount,200);
const duo=[plan('duo','duo-1',A),plan('duo','duo-2',B)],req=randomUUID(),x=await invoke(req,duo),reg=x.registrations[0].registrationId;
assert.equal(x.submissionState,'awaiting-signatures');assert.equal(x.requiredCount,2);assert.equal(x.agreementSigningComplete,false);assert.equal(await count('registrations'),2);
assert.equal((await invoke(req,duo)).submissionGroupId,x.submissionGroupId);assert.equal(await count('registrations'),2);
assert.equal((await status(reg,'duo-2',A)).ok,false);assert.equal((await status(reg,'duo-1',A,'foreign')).ok,false);
assert.equal((await finalize(reg,'duo-1',A)).code,'signature-required');
await blocked(()=>q("update registrations set payment_status='已繳費',paid_amount=400 where id=$1",[reg]));
await blocked(()=>q("update coser_entry set status='accepted' where contest_native_reg_id=$1",[reg]));
await blocked(()=>q('select review_fixture($1)',[reg]));assert.equal(await count('test_notice'),0);
await blocked(()=>q('delete from registrations where id=$1',[reg]));await blocked(()=>q('insert into public.payments values($1,$2,$2)',[T,reg]));await blocked(()=>q('insert into public.coser_native_review_outbox values($1,$2)',[T,reg]));
await proof(duo[0],'electronic');assert.equal((await status(reg,'duo-1',A)).ownState,'ready-to-finalize');
assert.equal((await finalize(reg,'duo-1',A,'stale')).ok,false);let r=await finalize(reg,'duo-1',A);assert.equal(r.submissionState,'awaiting-signatures');assert.equal(r.confirmedCount,1);assert.equal(r.remainingCount,1);
assert.equal((await finalize(reg,'duo-1',A)).confirmedCount,1);await blocked(()=>q("update coser_entry set status='accepted' where contest_native_reg_id=$1",[reg]));
await proof(duo[1],'electronic');r=await finalize(reg,'duo-2',B);assert.equal(r.submissionState,'finalized');assert.equal(r.agreementSigningComplete,true);assert.equal(r.confirmedCount,2);
await q('select review_fixture($1)',[reg]);await q("update coser_entry set status='accepted' where contest_native_reg_id=$1",[reg]);await q("update registrations set payment_status='已繳費',paid_amount=400 where id=$1",[reg]);assert.equal(await count('test_notice'),1);
const paper=plan('solo','solo',C),y=await invoke(randomUUID(),[paper]),pr=y.registrations[0].registrationId;
await proof(paper,'paper');r=await finalize(pr,'solo',C);assert.equal(r.submissionState,'awaiting-paper-review');assert.equal(r.paperPendingCount,1);await blocked(()=>q("update registrations set review_status='已錄取' where id=$1",[pr]));
r=await review(pr,'solo');assert.equal(r.submissionState,'finalized');assert.equal((await one('select mode from bl_agreement_private.signed_proofs where scope_id=$1',[paper.scopeId])).mode,'paper');
await q("update registrations set review_status='已錄取' where id=$1",[pr]);
assert.equal((await review(reg,'duo-1')).code,'paper-proof-required');const guardian={...plan('debut','debut',randomUUID()),paperRequiredReason:'guardian'},g=await invoke(randomUUID(),[guardian]),gr=g.registrations[0].registrationId;assert.equal((await finalize(gr,'debut',guardian.signerId)).code,'signature-required');r=await review(gr,'debut');assert.equal(r.submissionState,'finalized');assert.equal((await status(gr,'debut',guardian.signerId)).ownCompletionBasis,'organizer-physical-paper');assert.equal((await one('select count(*)::int n from bl_agreement_private.signed_proofs where scope_id=$1',[guardian.scopeId])).n,0);assert.equal(await count('bl_agreement_private.submission_groups'),3);
assert.equal((await one("select has_table_privilege('service_role','bl_agreement_private.submission_groups','select') x")).x,false);
await db.close();console.log('PASS synthetic hold transaction, old receipt replay, independent duo, exact roles, retry, blocked review/payment/delete, rollback notice, paper review, no direct grants');
