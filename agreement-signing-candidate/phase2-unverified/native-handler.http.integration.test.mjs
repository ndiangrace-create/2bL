import assert from 'node:assert/strict';import {PGlite} from '@electric-sql/pglite';import {readFileSync} from 'node:fs';
import {makeTrackedNativeRegistrationHandlers} from './tracked-native-registration-fixture.mjs';
import {nativeMineHook} from './native-integration.mjs';
import {wrapAgreementSigning} from './worker-adapter.mjs';
const db=new PGlite(),q=(sql,args=[])=>db.query(sql,args);
await db.exec(`create role anon;create role authenticated;create role service_role;
create table public.registrations(id text primary key,tenant_id text not null,session_id text not null,email text not null,name text,created_at timestamptz not null default now(),bundle_id text,bundle_group_id text,amount int default 0,total_amount int default 0,paid_amount int default 0,payment_status text default '未繳費',deposit int default 0,addon_amount int default 0,stall_count int default 1,equipment_json jsonb);
create table fixture_slots(id text primary key,n int not null check(n>=0));
insert into fixture_slots values('SES_A',0),('SES_B1',1),('SES_B2',0),('SES_B3',0);`);
for(const f of ['private-proof.sql','adapter.sql','native-link.sql','mine.sql'])await db.exec(readFileSync(f,'utf8'));
const t='fixture',a='native@example.invalid',e={AGREEMENT_SIGNING_IDENTITY_KEY:'a'.repeat(64),AGREEMENT_SIGNING_OTP_KEY:'b'.repeat(64),AGREEMENT_SIGNING_MODE:'isolated-staging',AGREEMENT_SIGNING_TEST_ONLY:true,SUPABASE_URL:'https://fixture.invalid',AGREEMENT_SIGNING_STAGING_DB:'https://fixture.invalid'};
const verifyMemberSessionToken=async(_env,tenant,token)=>tenant===t&&token==='member'?{email:a,phone:'0900000000',member:{email:a}}:null;
let seq=0,failSingle=false,failBundle=false,finalized=0;
const genId=p=>p+'_'+String(++seq).padStart(4,'0'),normEmail=x=>String(x??'').trim().toLowerCase(),normPhone=x=>String(x??'').trim();
const session=id=>({id,name:id,dates_json:JSON.stringify([{date:'2027-01-16'}]),equip_json:'{}',basic_equip:''});
const contract=id=>({title:'合約 '+id,content:'條款 '+id,version:'v-'+id});
const insert=async row=>q('insert into public.registrations(id,tenant_id,session_id,email,name,bundle_id,bundle_group_id,amount,total_amount) values($1,$2,$3,$4,$5,$6,$7,$8,$9)',[row.id,row.tenant_id,row.session_id,row.email,row.name,row.bundle_id??null,row.bundle_group_id??null,row.amount??0,row.total_amount??0]);
const dbRpc=async(_env,fn,args)=>{
 if(fn==='claim_session_slot'){await q('update fixture_slots set n=n+$2 where id=$1',[args.p_session_id,args.p_stall_count]);return {ok:true};}
 if(fn==='release_session_slot'){await q('update fixture_slots set n=n-$2 where id=$1',[args.p_session_id,args.p_stall_count]);return {ok:true};}
 if(fn==='create_bundle_registrations_atomic'){
  await db.exec('begin');
  try{
   for(const m of args.p_merges)await q('update public.registrations set bundle_id=$2,bundle_group_id=$3,amount=$4,total_amount=$5,payment_status=$6 where id=$1',[m.id,m.bundle_id,m.bundle_group_id,m.amount,m.total_amount,m.payment_status]);
   for(const [i,r] of args.p_rows.entries()){await q('update fixture_slots set n=n+1 where id=$1',[r.session_id]);await insert(failBundle&&i===1?{...r,email:'wrong@example.invalid'}:r);}
   await db.exec('commit');return {ok:true};
  }catch(err){await db.exec('rollback');throw err;}
 }
 const keys=Object.keys(args);await db.exec('set role service_role');try{return (await q('select public.'+fn+'('+keys.map((k,i)=>k+' => $'+(i+1)).join(',')+') as result',keys.map(k=>typeof args[k]==='object'&&args[k]!==null&&!Array.isArray(args[k])?JSON.stringify(args[k]):args[k]))).rows[0].result;}finally{await db.exec('reset role');}
};
const jsonOk=x=>Response.json(x),jsonErr=error=>Response.json({ok:false,error});
const native=makeTrackedNativeRegistrationHandlers({normEmail,normPhone,
 dbGet:async(_env,table)=>table==='session_bundles'?[{session_ids:'SES_B1,SES_B2,SES_B3',bundle_price:900}]:[],
 findActiveRegForSession:async(_env,tenant,sid,email)=>(await q('select * from public.registrations where tenant_id=$1 and session_id=$2 and email=$3',[tenant,sid,email])).rows[0]??null,
 getSessionRow:async(_env,sid)=>session(sid),calcEquipTotal:()=>0,safeJson:(x,f)=>typeof x==='string'?JSON.parse(x):x??f,safeNum:x=>Number(x)||0,genId,
 prepareRegistration:async(_env,b)=>{const id=genId('REG'),amount=b.bundleFee??150;return {id,ses:session(b.sessionId),row:{id,tenant_id:b._tenantId,session_id:b.sessionId,email:b.email,name:'合成申請人',bundle_id:b.bundleId,bundle_group_id:b.bundleGroupId,amount,total_amount:amount},meta:{stallCount:1,status:'pending',total:amount}};},
 dbRpc,verifyMemberSessionToken,hGetSessionAgreement:async(_env,p)=>Response.json(contract(p.id)),
 finalizeRegistrationSafely:async()=>{finalized++;},jsonOk,jsonErr,logError:()=>{},
 dbInsert:async(_env,table,row)=>{assert.equal(table,'registrations');await insert(failSingle?{...row,email:'wrong@example.invalid'}:row);}
});
const base={fetch:async(req,env,ctx)=>{const action=new URL(req.url).searchParams.get('action'),p=await req.json();p._tenantId=t;
 if(action==='register')return native.hRegister(env,p,ctx);
 if(action==='registerBundle')return native.hRegisterBundle(env,p,ctx);
 if(action==='getMyRegs'){const member=await verifyMemberSessionToken(env,t,p.memberToken);const rows=(await q('select * from public.registrations where tenant_id=$1 and email=$2 order by id',[t,a])).rows;
 return Response.json(await Promise.all(rows.map(async row=>({id:row.id,sessionId:row.session_id,...await nativeMineHook(env,t,member,row,dbRpc)}))));}
 return Response.json({ok:false});
}};
let code;
const worker=wrapAgreementSigning(base,{dbRpc,verifyMemberSessionToken,assertStagingDatabase:async()=>true,allowedOrigin:o=>o==='https://fixture.invalid',assertSession:async(_e,tenant,sid)=>tenant===t&&['SES_A','SES_B1','SES_B2','SES_B3'].includes(sid),loadFreshAdminAuthorization:async()=>null,_authAllowsSession:()=>false,deliverCode:async(_e,address,c)=>{assert.equal(address,a);code=c;return true;}});
async function call(action,p,env=e){const r=await worker.fetch(new Request('https://fixture.invalid/?action='+action,{method:'POST',headers:{origin:'https://fixture.invalid','content-type':'application/json'},body:JSON.stringify({action,...p})}),env,{});return r.json();}
const req={tenant:t,sessionId:'SES_A',email:a,phone:'0900000000',memberToken:'member',agreementVersion:'v-SES_A'};
const count=async table=>(await q('select count(*)::int n from '+table)).rows[0].n,slots=async sid=>(await q('select n from fixture_slots where id=$1',[sid])).rows[0].n;
const off=await call('register',req,{...e,AGREEMENT_SIGNING_MODE:'off'});assert.equal(off.ok,true);assert.equal(off.agreementSigningAvailable,undefined);assert.equal(await count('bl_agreement_private.signing_scopes'),0);
assert.equal((await call('register',{...req,agreementVersion:'stale'})).ok,false);
assert.equal((await call('register',{...req,memberToken:'bad'})).ok,false);
assert.equal(await slots('SES_A'),1);
failSingle=true;assert.equal((await call('register',req)).ok,false);failSingle=false;assert.equal(await slots('SES_A'),1);assert.equal(await count('bl_agreement_private.signing_scopes'),0);
const fresh=await call('register',req);assert.equal(fresh.agreementSigningAvailable,true);assert.equal(await slots('SES_A'),2);
const mine=await call('getMyRegs',{memberToken:'member'});assert.ok(mine.find(x=>x.id===fresh.id).agreementSigningAvailable);assert.equal(mine.find(x=>x.id===off.id).agreementSigningAvailable,undefined);
assert.ok((await call('getMyRegs',{memberToken:''})).every(x=>!x.agreementSigningAvailable));
await insert({id:'REG_EXISTING',tenant_id:t,session_id:'SES_B1',email:a,name:'既有',amount:150,total_amount:150});
const bundle={...req,sessionId:'SES_B1',bundleId:'BUNDLE_fixture',agreementVersion:'v-SES_B1',agreementVersions:{SES_B2:'v-SES_B2',SES_B3:'v-SES_B3'}};
failBundle=true;assert.equal((await call('registerBundle',bundle)).ok,false);failBundle=false;
assert.equal(await count('public.registrations'),3);assert.equal(await count('bl_agreement_private.signing_scopes'),1);assert.equal(await slots('SES_B2'),0);assert.equal((await q("select bundle_id,total_amount from public.registrations where id='REG_EXISTING'")).rows[0].bundle_id,null);
const result=await call('registerBundle',bundle);assert.equal(result.success,true);assert.equal(result.mergedCount,1);assert.equal(result.registrations.length,2);assert.ok(result.registrations.every(x=>x.agreementSigningAvailable===true));
assert.equal(await count('public.registrations'),5);assert.equal(await count('bl_agreement_private.signing_scopes'),3);assert.equal(await slots('SES_B2'),1);assert.equal(await slots('SES_B3'),1);
assert.equal((await call('agreementSigningRead',{tenant:t,registrationId:'REG_EXISTING',memberToken:'member'})).ok,false);
for(const item of result.registrations){const read=await call('agreementSigningRead',{tenant:t,registrationId:item.id,memberToken:'member'});assert.equal(read.agreement.version,'v-'+item.sessionId);}
const p={tenant:t,registrationId:fresh.id,memberToken:'member',role:'registrant'},read=await call('agreementSigningRead',p);p.revision=read.agreement.revision;
const challenge=await call('agreementSigningChallengeStart',p);assert.ok(challenge.challengeId);assert.ok((await call('agreementSigningChallengeVerify',{...p,challengeId:challenge.challengeId,code})).ok);
assert.equal((await call('agreementSigningSubmit',{...p,requestId:crypto.randomUUID(),mode:'electronic',consentElectronic:true,signature:{width:600,height:200,strokes:[[[20,90],[40,42],[70,70],[84,33],[101,60]]]}})).state,'signed');
assert.equal(finalized,4);await db.close();console.log('PASS tracked native register/bundle handler HTTP excerpt, flag off baseline, capacity compensation, stale version and identity denied, atomic bundle rollback, legacy merge unchanged, owner readback and OTP proof');
