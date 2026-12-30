// Actual DDL source read from authorized local metadata files. Do not copy raw production definitions to repository.
import assert from 'node:assert/strict';import {PGlite} from '@electric-sql/pglite';import {readFileSync} from 'node:fs';import {createHash} from 'node:crypto';
import {planAtomicNativeSigning,commitAtomicNativeSigning,atomicSigningDescriptors} from './active-native-compat.mjs';
import {prepareProductionSigningEnv,productionAttested,PRODUCTION_SIGNING_REVISION} from './production-signing-policy.mjs';
import {signingDisclosure} from './privacy-canonical.mjs';
const db=new PGlite(),q=(sql,args=[])=>db.query(sql,args);
await db.exec('create role anon;create role authenticated;create role service_role bypassrls;');
await db.exec(readFileSync('market-fixture-shape.sql','utf8'));await db.exec('alter table public.sessions add column if not exists agreement_required boolean,add column if not exists agreement_title text,add column if not exists agreement_content text,add column if not exists agreement_version text; create table if not exists public.tenant_agreement_templates(tenant_id text,slot_no int,title text,content text,version text,created_at timestamptz default now())');
const sourceDir=process.env.ACTUAL_STRUCTURE_DIR||'/workspace/shared/2bl-live-structure-20261230';
for(const [file,md5] of [['commit_market_registration.sql','bf356854e82b8c7b194febbb6febb191'],['create_bundle_registrations_atomic.sql','b7c817d05797b8b20c9dff8735fe634b']]){
 const ddl=readFileSync(sourceDir+'/'+file,'utf8');assert.equal(createHash('md5').update(ddl).digest('hex'),md5);await db.exec(ddl);
}
await db.exec('grant select,insert,update,delete on all tables in schema public to service_role; grant execute on function public.commit_market_registration(text,jsonb,jsonb,text,text),public.create_bundle_registrations_atomic(text,text,jsonb,jsonb) to service_role');
for(const f of ['private-proof.sql','adapter.sql','native-link.sql','active-native-compat.sql','mine.sql','production-otp-outbox.sql','production-native-agreement-gate.sql','production-final-gate.sql'])await db.exec(readFileSync(f,'utf8'));
if(process.env.ACTIVE_ONLY_GRANTS_TEST==='1')await db.exec('revoke execute on function public.bl_agreement_candidate_stage_native(jsonb) from service_role');
const t='tuibile',a='candidate@example.test',from='Fixture <sender@example.test>',replyTo='reply@example.test',baseEnv={AGREEMENT_SIGNING_PRODUCTION_READY:'true',AGREEMENT_TEMPLATE_V2_ENABLED:'true',AGREEMENT_SIGNING_MODE:'production-reviewed-v1',AGREEMENT_SIGNING_SCHEMA_REVISION:PRODUCTION_SIGNING_REVISION,AGREEMENT_SIGNING_OUTBOX_SCHEDULER_READY:'true',AGREEMENT_SIGNING_OUTBOX_CRON:'* * * * *',AGREEMENT_SIGNING_MAIL_MODE:'provider-idempotent',AGREEMENT_SIGNING_FRONTEND_URL:'https://2b-love.com/',AGREEMENT_SIGNING_MAIL_FROM:from,AGREEMENT_SIGNING_MAIL_REPLY_TO:replyTo,AGREEMENT_SIGNING_MAIL_KEY_ID:'fixture-mail-key',AGREEMENT_SIGNING_OTP_OUTBOX_KEY_ID:'fixture-otp-key',SUPABASE_URL:'https://douhmxipedgpfbvfynbq.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'never-used-fixture',RESEND_KEY:'never-used-fixture'};for(const k of ['IDENTITY_KEY','OTP_KEY','INVITE_KEY','MAIL_KEY','OTP_OUTBOX_KEY'])baseEnv['AGREEMENT_SIGNING_'+k]=createHash('sha256').update('public-synthetic-fixture-only/'+k).digest('hex');
const verifyMemberSessionToken=async(_e,t2,token)=>t2===t&&token==='p1'?{email:a,member:{email:a}}:null;
const calls=[];
const dbRpc=async(_env,fn,args)=>{calls.push(fn);const keys=Object.keys(args);await db.exec('set role service_role');try{return (await q('select public.'+fn+'('+keys.map((k,i)=>k+' => $'+(i+1)).join(',')+') as result',keys.map(k=>typeof args[k]==='object'&&args[k]!==null?JSON.stringify(args[k]):args[k]))).rows[0].result;}finally{await db.exec('reset role');}};
await q("update bl_agreement_private.production_readiness set enabled=true where tenant=$1",[t]);
const env=await prepareProductionSigningEnv(baseEnv,{build:{reviewedProduction:true,retainedCronPatterns:['* * * * *','0 1 * * *','0 2 * * *'],productionSchemaRevision:PRODUCTION_SIGNING_REVISION},dbRpc,getTenantCtx:async()=>({emailFrom:from,emailReplyTo:replyTo})});assert(productionAttested(env));
for(const sid of ['SES_A','SES_B','SES_C','SES_D','SES_E','SES_F','SES_G','SES_H','SES_I'])await q("insert into sessions(id,tenant_id,status,type,current_count,limit_count,updated_at,agreement_required,agreement_title,agreement_content,agreement_version) values($1,$2,'報名中','市集場次',0,100,now(),true,$3,$4,$5)",[sid,t,'合約 '+sid,sid==='SES_F'?'':'條款 '+sid,'v-'+sid]);
await q("insert into tenant_agreement_templates(tenant_id,slot_no,title,content,version) values($1,1,'合約 SES_F','條款 SES_F','v-SES_F'),($1,4,'補充錯誤','不可當預設','supplement')",[t]);
const canonical=id=>({agreementRequired:true,title:'合約 '+id,content:'條款 '+id,version:'v-'+id});
const deps={verifyMemberSessionToken,hGetSessionAgreement:async(_e,p)=>Response.json(canonical(p.id)),disclosure:signingDisclosure};
const row=(id,sid)=>({id,tenant_id:t,session_id:sid,email:a,name:'合成申請人',amount:150,total_amount:650,deposit:500,paid_amount:0,stall_count:1,review_status:'待審核',payment_status:'未繳費',created_at:new Date().toISOString(),custom_fields_json:[{key:'registrationFoodSafetyProof',kind:'private_food_safety_proof_v1',label:'食品安全證明',value:'已上傳',ext:'pdf'},{key:'fengleTruckLengthCm',kind:'fengle_truck_dimensions_v1',label:'餐車車體長度（公分）',value:'500'},{key:'fengleTruckWidthCm',kind:'fengle_truck_dimensions_v1',label:'餐車車體寬度（公分）',value:'200'},{key:'fengleTruckOpenSpace',kind:'fengle_truck_dimensions_v1',label:'餐車展開後所需空間',value:'600 × 300'},{key:'registrationFoodDeclaration',kind:'little_boss_food_declaration_v1',label:'是否販售或提供食品、飲料',value:'有'},{key:'registrationStallDisplayPhoto',kind:'stall_display_photo_v1',label:'餐車實際照片',value:'已上傳',ext:'jpg'}]});
const plan=(r,over={})=>planAtomicNativeSigning(env,{_tenantId:t,sessionId:r.session_id,memberToken:'p1',agreementVersion:'v-'+r.session_id,...over},{row:r},deps);
const marketEntry=async r=>({row:r,sessionExpected:(await q('select to_jsonb(x) v from sessions x where id=$1',[r.session_id])).rows[0].v,member:{data:{tenant_id:t,email:a,member_id:'MB_FIXTURE',name:'合成申請人',phone:'0900000000'},expected:(await q('select to_jsonb(x) v from members x where tenant_id=$1 and email=$2',[t,a])).rows[0]?.v??null},
 finance:{items:[{id:crypto.randomUUID(),registration_id:r.id,item_type:'stall_fee',item_name:'合成費用',quantity:1,unit_price:150,amount:150,note:'synthetic'}],invoice:null}});
const market=(entries,merges,pending,e=env)=>commitAtomicNativeSigning(e,{originalRpc:'commit_market_registration',args:{p_tenant_id:t,p_entries:entries,p_merges:merges,p_group_id:'G',p_email:a},pending,dbRpc});
const bundle=(rows,merges,pending)=>commitAtomicNativeSigning(env,{originalRpc:'create_bundle_registrations_atomic',args:{p_tenant_id:t,p_bundle_group_id:'B',p_rows:rows,p_merges:merges},pending,dbRpc});
const count=async table=>(await q('select count(*)::int n from '+table)).rows[0].n;
const state=async()=>({r:await count('public.registrations'),members:await count('public.members'),finance:await count('public.registration_items'),scope:await count('bl_agreement_private.signing_scopes'),queue:await count('bl_agreement_private.native_scope_queue'),capacity:(await q('select sum(current_count)::int n from sessions')).rows[0].n});
const r1=row('REG_A','SES_A'),p1=await plan(r1),e1=await marketEntry(r1);
assert.ok(p1.enabled);const first=await market([e1],[],[p1]);assert.deepEqual(first,{ok:true,replayed:false});
assert.equal((await state()).scope,1);assert.equal((await state()).queue,0);assert.equal((await state()).finance,1);
assert.equal((await atomicSigningDescriptors(env,[p1],dbRpc,first))[0].registrationId,r1.id);
const preserved=(await q('select custom_fields_json from registrations where id=$1',[r1.id])).rows[0].custom_fields_json;assert.deepEqual(preserved,r1.custom_fields_json);
const afterFirst=await state();assert.deepEqual(await atomicSigningDescriptors(env,[p1],async()=>{throw Error('synthetic read failure')},{replayed:true}),[]);
// Actual idempotent replay with same plan and newly rebuilt plan both preserve the first proof scope.
for(const p of [p1,await plan(r1)]){
 const replay=await market([e1],[],[p]);assert.deepEqual(replay,{ok:true,replayed:true});assert.deepEqual(await state(),afterFirst);
 assert.equal((await atomicSigningDescriptors(env,[p],dbRpc,replay))[0].registrationId,r1.id);
}
const r2=row('REG_B','SES_B'),r3=row('REG_C','SES_C'),p2=await plan(r2),p3=await plan(r3),e2=await marketEntry(r2),e3=await marketEntry(r3);
const broken={...e3,finance:{...e3.finance,items:e3.finance.items.map(it=>({...it,registration_id:'BAD'}))}};
const failed=await market([e2,broken],[],[p2,p3]);assert.equal(failed.ok,false);assert.deepEqual(await state(),afterFirst);
const success=await market([e2,e3],[],[p2,p3]);assert.ok(success.ok);assert.equal((await state()).scope,3);assert.equal((await state()).finance,3);assert.equal((await state()).queue,0);
for(const r of [r2,r3])assert.deepEqual((await q('select custom_fields_json from registrations where id=$1',[r.id])).rows[0].custom_fields_json,r.custom_fields_json);
const r4=row('REG_LEGACY','SES_D');const old=await market([await marketEntry(r4)],[],[],{...env,AGREEMENT_SIGNING_MODE:'off'});assert.ok(old.ok);assert.equal(calls.at(-1),'commit_market_registration');
const oldPlan=await plan(r4),oldReplay=await market([await marketEntry(r4)],[],[oldPlan]);assert.ok(oldReplay.replayed);assert.deepEqual(await atomicSigningDescriptors(env,[oldPlan],dbRpc,oldReplay),[]);assert.equal((await state()).scope,3);
const r5=row('REG_E','SES_E'),r6=row('REG_F','SES_F'),p5=await plan(r5),p6=await plan(r6),snapshot=await state();
const merge=[{id:r4.id,bundle_id:'Bundle',bundle_group_id:'B',amount:200,total_amount:700,payment_status:'未繳費'}];
await assert.rejects(bundle([r5,{...r6,email:'wrong@example.invalid'}],merge,[p5,p6]));assert.deepEqual(await state(),snapshot);
const bs=await bundle([r5,r6],merge,[p5,p6]);assert.ok(bs.ok);assert.equal((await state()).scope,5);assert.equal((await state()).queue,0);
assert.deepEqual((await q('select bundle_group_id,total_amount,paid_amount from registrations where id=$1',[r4.id])).rows[0],{bundle_group_id:'B',total_amount:'700',paid_amount:'0'});
assert.equal((await atomicSigningDescriptors(env,[p5,p6],dbRpc,bs)).length,2);
for(const r of [r1,r2,r3,r4,r5,r6])assert.deepEqual((await q('select custom_fields_json from registrations where id=$1',[r.id])).rows[0].custom_fields_json,r.custom_fields_json);
// Explicitly preserve manual capability path with no new plans.
const capability=await market([{manualCapability:true}],[],[]);assert.deepEqual(capability,{ok:true,manualRegistrationVersion:1});
// Exact current agreement guard prevents a stale plan from committing after session terms change.
const r7=row('REG_STALE','SES_H'),p7=await plan(r7),beforeStale=await state();await q("update sessions set agreement_content='合成版本在送出後變更' where id='SES_H'");
let reject=false;try{const x=await market([await marketEntry(r7)],[],[p7]);reject=x?.ok===false;}catch{reject=true;}assert(reject);assert.deepEqual(await state(),beforeStale);
await q("update sessions set agreement_content='條款 SES_H' where id='SES_H'");
const rm=row('REG_NATIVE_MINOR','SES_G'),pm=await planAtomicNativeSigning(env,{_tenantId:t,sessionId:rm.session_id,memberToken:'p1',agreementVersion:'v-'+rm.session_id},{row:rm},{...deps,verifyMemberSessionToken:async()=>({email:a,member:{email:a,birth:'2011-01-01'}})});assert.equal(pm.plan.paperRequiredReason,'guardian');assert.equal(pm.plan.adultEligibleOn,'2029-01-01');assert((await market([await marketEntry(rm)],[],[pm])).ok);assert.equal((await q("select paper_required_reason from bl_agreement_private.signing_scopes where registration_id=$1",[rm.id])).rows[0].paper_required_reason,'guardian');const afterMinor=await state();
const r8=row('REG_DISABLED','SES_I'),p8=await plan(r8);await q("update bl_agreement_private.production_readiness set enabled=false where tenant=$1",[t]);let denied=false;try{const x=await market([await marketEntry(r8)],[],[p8]);denied=x?.ok===false;}catch{denied=true;}assert(denied);assert.deepEqual(await state(),afterMinor);await db.close();console.log('PASS actual exact native market and bundle through attested production plan, final no-direct-stage gate, stored terms and default fallback, stale terms/disabled readiness atomic rollback, food/truck retained; zero production access');
