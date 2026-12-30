import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stageNativeHook,afterNativeHook,nativeMineHook} from './native-integration.mjs';
import {receiveCoserSigningHook} from './coser-receive-hook.mjs';
import {wrapAgreementSigning} from './worker-adapter.mjs';
import {makeDateRoster} from './roster.mjs';
import {signingDisclosure} from './privacy-canonical.mjs';
const db=new PGlite();
const q=(sql,args=[])=>db.query(sql,args), count=async table=>(await q('select count(*)::int n from '+table)).rows[0].n;
await db.exec('create role anon;create role authenticated;create role service_role;create table public.registrations(id text primary key,tenant_id text not null,session_id text not null,email text not null,created_at timestamptz not null default now());');
for(const f of ['private-proof.sql','adapter.sql','native-link.sql','tracked-coser-fixture.sql','coser-receive.sql','roster.sql','invite.sql'])await db.exec(readFileSync(f,'utf8'));
const env={AGREEMENT_SIGNING_IDENTITY_KEY:'a'.repeat(64),AGREEMENT_SIGNING_OTP_KEY:'b'.repeat(64),AGREEMENT_SIGNING_MODE:'isolated-staging',AGREEMENT_SIGNING_TEST_ONLY:true,SUPABASE_URL:'https://fixture.invalid',AGREEMENT_SIGNING_STAGING_DB:'https://fixture.invalid'};
const dbRpc=async(_env,fn,args)=>{const keys=Object.keys(args);await db.exec('set role service_role');try{return (await q('select public.'+fn+'('+keys.map((k,i)=>k+' => $'+(i+1)).join(',')+') as result',keys.map(k=>typeof args[k]==='object'&&args[k]!==null&&!Array.isArray(args[k])?JSON.stringify(args[k]):k==='plans'?JSON.stringify(args[k]):args[k]))).rows[0].result;}finally{await db.exec('reset role');}};
const a='person1@example.invalid',b='person2@example.invalid';
const verifyMemberSessionToken=async(e,t,token)=>{const email=token==='p1'?a:token==='p2'?b:null;return email?{email,payload:{member_id:email},member:{email,name:token==='p1'?'選手一':'選手二',birth:'1999-01-01'}}:null;};
const canonical={title:'原生合約',content:'原始版本條款',version:'261230-2'};
const hGetSessionAgreement=async()=>new Response(JSON.stringify(canonical));
const nativeArgs={dbRpc,verifyMemberSessionToken,hGetSessionAgreement,disclosure:signingDisclosure};
const stageNative=(id,session,ver=canonical.version)=>stageNativeHook(env,{_tenantId:'fixture',sessionId:session,memberToken:'p1',agreementVersion:ver},{row:{id,tenant_id:'fixture',session_id:session,email:a,name:'測試者'}},nativeArgs);
const insertNative=(id,session,email=a)=>q('insert into public.registrations(id,tenant_id,session_id,email) values($1,$2,$3,$4)',[id,'fixture',session,email]);
assert.equal((await stageNative('REG_STALE','SES_A','old')).error,'signing-agreement-changed');
const native=await stageNative('REG_OK','SES_A');assert.equal(native.enabled,true);
canonical.content='後續更新條款';await insertNative('REG_OK','SES_A');
assert.equal((await afterNativeHook(env,native,dbRpc)).agreementSigningAvailable,true);
const snap=await dbRpc(env,'bl_agreement_candidate_scope',{t:'fixture',r:'REG_OK',k:'registrant',a:native.signerId});assert.equal(snap.agreement.content,'原始版本條款');assert.equal(snap.agreement.privacyDisclosure.version,signingDisclosure.version);
assert.equal((await nativeMineHook(env,'fixture',{email:a},{id:'REG_OK',tenant_id:'fixture',session_id:'SES_A',email:a},dbRpc)).agreementSigningAvailable,true);
assert.deepEqual(await nativeMineHook(env,'fixture',null,{id:'REG_OK',tenant_id:'fixture',session_id:'SES_A',email:a},dbRpc),{});
await insertNative('REG_LEGACY','SES_A');assert.equal((await stageNative('REG_LEGACY','SES_A')).error,'signing-preparation-failed');
const leg1=await stageNative('REG_L1','SES_A'),leg2=await stageNative('REG_L2','SES_B');
assert.ok(leg1.enabled&&leg2.enabled);
await db.exec('begin');
try{await insertNative('REG_L1','SES_A');await insertNative('REG_L2','SES_B',b);assert.fail('wrong email accepted');}
catch(e){await db.exec('rollback');assert.match(String(e),/Signing snapshot not valid/);}
assert.equal(await count('public.registrations'),2);assert.equal(await count('bl_agreement_private.signing_scopes'),1);
await db.exec('begin');await insertNative('REG_L1','SES_A');await insertNative('REG_L2','SES_B');await db.exec('commit');
assert.equal((await afterNativeHook(env,leg1,dbRpc)).agreementSigningAvailable,true);assert.equal((await afterNativeHook(env,leg2,dbRpc)).agreementSigningAvailable,true);
assert.equal(await count('bl_agreement_private.signing_scopes'),3);
console.log('PASS native scope, exact snapshot, version change, authenticated mine, legacy denied, two-leg rollback and retry');
const t='tuibile',s='SES_46f5567c897d42a181d6',v='261230-2'; 
await q('insert into public.coser_event_config values($1,$2,true,now()-interval \'1 day\',now()+interval \'1 day\')',[t,s]);
await q('insert into public.coser_event_option values($1,$2,\'duo\',true,10,$3,\'合成正規條款\')',[t,s,v]);
await q('insert into public.coser_native_settings values($1,$2,true,true,now()+interval \'5 days\')',[t,s]);
const cfg={duo:{displayName:'雙人組',rule:'合成正規條款',version:v}};
const makeBinding=async(member=a,hash='c'.repeat(64))=>{const req=crypto.randomUUID(),ref=crypto.randomUUID();
 await q('insert into public.coser_wire_team_once(ref,tenant_id,session_id,member_id,request_id,hash,rule_version,performance,private_profile,discard_at) values($1,$2,$3,$4,$5,$6,$7,\'{"photoMode":"later"}\',\'{}\',now()+interval \'1 day\')',[ref,t,s,member,req,hash,v]);
 return {tenant:t,sessionId:s,memberId:member,requestId:req,hmac:hash,entries:{duo:{rule_version:v,summary:'測試隊伍',protected_ref:ref,duo_pair_hmac:hash}}};
};
const binding=await makeBinding();
const reviewed={duo:{players:[{name:'選手一',email:a,birth:'1999-01-01'},{name:'選手二',email:b,birth:'1998-01-01'}]}};
const coserArgs={binding,reviewed,memberToken:'p1',readPublicSettings:async()=>cfg,verifyMemberSessionToken,dbRpc,disclosure:signingDisclosure,sourceReceiptVerified:async()=>true};
let forged;
const badRpc=async(e,name,args)=>{if(name==='bl_agreement_candidate_coser_receive'){forged=args;args={...args,plans:args.plans.map((p,i)=>i===1?{...p,role:'solo'}:p)}}return dbRpc(e,name,args)};
await assert.rejects(receiveCoserSigningHook(env,{...coserArgs,dbRpc:badRpc}));
assert.equal(await count('public.coser_receipt'),0);assert.equal(await count('public.coser_entry'),0);assert.equal(await count('bl_agreement_private.signing_scopes'),3);
const wrongContentRpc=async(e,name,args)=>name==='bl_agreement_candidate_coser_receive'?dbRpc(e,name,{...args,plans:args.plans.map(p=>({...p,agreement:{...p.agreement,content:'不同內容相同版本'}}))}):dbRpc(e,name,args);
await assert.rejects(receiveCoserSigningHook(env,{...coserArgs,dbRpc:wrongContentRpc}));assert.equal(await count('public.coser_receipt'),0);
const saved=await receiveCoserSigningHook(env,coserArgs);assert.equal(saved.ok,true);
assert.equal(saved.agreementSigning.length,1);assert.equal(saved.agreementSigning[0].agreementSigningRole,'duo-1');
assert.equal(await count('public.coser_receipt'),1);assert.equal(await count('public.coser_entry'),1);assert.equal(await count('bl_agreement_private.signing_scopes'),5);
const again=await receiveCoserSigningHook(env,coserArgs);assert.ok(again.replayed);assert.equal(await count('bl_agreement_private.signing_scopes'),5);
const legacy=await makeBinding('legacy@example.invalid','d'.repeat(64));
const legSaved=(await q('select public.coser_wire_team_once_submit($1,$2,$3,$4,$5,$6) result',[t,s,legacy.memberId,legacy.requestId,legacy.hmac,JSON.stringify(legacy.entries)])).rows[0].result;
assert.equal(legSaved.ok,true);
const legacyRepeat=await dbRpc(env,'bl_agreement_candidate_coser_receive',{t,s,m:legacy.memberId,req:legacy.requestId,h:legacy.hmac,entries:legacy.entries,plans:forged.plans});
assert.ok(legacyRepeat.replayed);assert.equal(await count('bl_agreement_private.signing_scopes'),5);
console.log('PASS exact tracked Coser receive: invalid role rollback, one team receipt/entry, two scopes, own descriptor only, idempotent receipt retry');

// Use actual proof persistence and exact date synthetic eligibility (the existing hOnsiteRegs source is not replaced).
const paperRow={id:'REG_PAPER',tenant_id:t,session_id:s,email:a,name:'紙本報名'};
const paperPending=await stageNativeHook(env,{_tenantId:t,sessionId:s,memberToken:'p1',agreementVersion:canonical.version},{row:paperRow},nativeArgs);
assert.ok(paperPending.enabled);
await q('insert into public.registrations(id,tenant_id,session_id,email) values($1,$2,$3,$4)',[paperRow.id,t,s,a]);
const dates=['2027-03-13','2027-03-14'];
const LONG='y'.repeat(160), prefixId=saved.receipt+'__duo-1_extra';
const dayRows=date=>{
 const row=(registrationId,role,registrationNumber,label,checkedIn)=>({tenant:t,sessionId:s,activityDate:date,registrationId,role,registrationNumber,signer:{label},checkedIn,phone:'DO-NOT-EXPORT',signature:'DO-NOT-EXPORT'});
 return [
 row(saved.receipt,'duo-2','D-001','選手二',date===dates[0]),
 row(saved.receipt,'duo-1','D-001','選手一',date===dates[1]),
 row(legSaved.receipt,'duo-1','D-002','舊選手一',false),
 row(legSaved.receipt,'duo-2','D-002','舊選手二',true),
 row(paperRow.id,'registrant','A-001','紙本報名',false),
 row(prefixId,'registrant','A-002','同前綴報名',true),
 row(LONG,'registrant','L-001','長編號',false),
 row('z_LAST','registrant',null,'未編號',false)
 ];
};
let wrongProjection=false;
const loadDateRoster=makeDateRoster({
 readEligibleDay:async(_env,o)=>{const rows=dayRows(o.activityDate);if(wrongProjection)return [{...rows[0],activityDate:'2027-03-99'}];return rows;},
 readState:async(e,o)=>dbRpc(e,'bl_agreement_candidate_roster_states',{t:o.tenant,s:o.sessionId,ids:o.ids})
});
const codes={};
const worker=wrapAgreementSigning({fetch:async()=>new Response('native')},{
 dbRpc,verifyMemberSessionToken,assertStagingDatabase:async()=>true,allowedOrigin:o=>o==='https://fixture.invalid',
 assertSession:async(e,tenant,sid)=>tenant===t&&sid===s,
 loadFreshAdminAuthorization:async(_env,email,token,tenant)=>['onsite','onsite2','owner','reviewer'].includes(token)?{email,tenantId:tenant,role:token}:null,
 _authAllowsSession:()=>true,
 allowDocumentExport:async(_env,auth)=>auth.role==='owner',
 allowOnsiteRoster:async(_env,auth,_sid,date)=>['onsite','onsite2','owner'].includes(auth.role)&&dates.includes(date),
 loadDateRoster,deliverCode:async(_env,addr,code)=>{codes[addr]=code;return true;}
});
async function call(action,p){const res=await worker.fetch(new Request('https://fixture.invalid/?action='+action,{method:'POST',headers:{origin:'https://fixture.invalid','content-type':'application/json'},body:JSON.stringify({action,...p})}),env);return res.json();}
const p1={tenant:t,registrationId:saved.receipt,role:'duo-1',memberToken:'p1'};
const p2={...p1,role:'duo-2',memberToken:'p2'};
const r1=await call('agreementSigningRead',p1);assert.equal(r1.state,'unsigned');
p1.revision=r1.agreement.revision;
const challenge=await call('agreementSigningChallengeStart',p1);assert.ok(challenge.challengeId);
assert.equal((await call('agreementSigningChallengeVerify',{...p1,challengeId:challenge.challengeId,code:codes[a]})).ok,true);
const proof=await call('agreementSigningSubmit',{...p1,requestId:crypto.randomUUID(),mode:'electronic',consentElectronic:true,signature:{width:600,height:200,strokes:[[[20,90],[40,42],[70,70],[84,33],[101,60]]]}});
assert.equal(proof.state,'signed');
assert.equal((await call('agreementSigningRead',p2)).state,'unsigned');
const paper={tenant:t,registrationId:paperRow.id,role:'registrant',memberToken:'p1',revision:paperPending.revision};
assert.equal((await call('agreementSigningSubmit',{...paper,requestId:crypto.randomUUID(),mode:'paper',consentElectronic:false})).state,'paper');
const admin={tenant:t,sessionId:s,activityDate:dates[0],email:'staff@example.invalid',token:'onsite'};
const avail=await call('agreementSigningAdminAvailability',admin);assert.equal(avail.agreementSigningRosterAvailable,true);assert.equal(avail.agreementSigningAdminExportAvailable,false);
assert.equal((await call('agreementSigningAdminExport',admin)).ok,false);
assert.equal((await call('agreementSigningOnsiteRoster',{...admin,token:'reviewer'})).ok,false);
assert.equal((await call('agreementSigningOnsiteRoster',{...admin,tenant:'other'})).ok,false);
assert.equal((await call('agreementSigningOnsiteRoster',{...admin,sessionId:'SES_other'})).ok,false);
assert.equal((await call('agreementSigningOnsiteRoster',{...admin,activityDate:'2027-03-15'})).ok,false);
assert.equal((await call('agreementSigningOnsiteRoster',{...admin,role:'duo-1'})).ok,false);
for(const cursor of ['x','a'.repeat(65),'A'.repeat(64),'..','a'.repeat(63),['a'.repeat(64)],'d'.repeat(64)])assert.equal((await call('agreementSigningOnsiteRoster',{...admin,cursor})).ok,false);
const pages=[];let cursor=null;const seen=new Set();let sawLongCursor=false;
do{
 const page=await call('agreementSigningOnsiteRoster',{...admin,cursor,limit:2});assert.equal(page.ok,true);
 const raw=JSON.stringify(page);assert.ok(!raw.includes('DO-NOT-EXPORT')&&!raw.includes('signature')&&!raw.includes('phone')&&!raw.includes('proofDigest')&&!raw.includes('privacyDisclosure'));
 assert.ok(page.records.length<=2);
 for(const x of page.records){const tuple=x.registrationId+'|'+x.role;assert.ok(!seen.has(tuple));seen.add(tuple);}
 for(const id of [saved.receipt,legSaved.receipt]){const pair=page.records.filter(x=>x.registrationId===id);if(pair.length){assert.equal(pair.length,2);assert.deepEqual(pair.map(x=>x.role),['duo-1','duo-2']);assert.equal(pair[0].registrationNumber,pair[1].registrationNumber);}}
 pages.push(page.records);
 cursor=page.nextCursor;
 if(cursor){assert.match(cursor,/^[a-f0-9]{64}$/);if(page.records.at(-1)?.registrationId===LONG)sawLongCursor=true;
   assert.equal((await call('agreementSigningOnsiteRoster',{...admin,cursor,limit:2,activityDate:dates[1]})).ok,false);
   assert.equal((await call('agreementSigningOnsiteRoster',{...admin,cursor,limit:2,email:'second-staff@example.invalid',token:'onsite2'})).ok,false);
 }
 assert.ok(pages.length<10);
}while(cursor);
const all=pages.flat(), duo=all.filter(x=>x.registrationId===saved.receipt), legacyRows=all.filter(x=>x.registrationId===legSaved.receipt);
assert.equal(all.length,8); assert.deepEqual(duo.map(x=>[x.checkedIn,x.agreementState]),[[false,'signed'],[true,'unsigned']]);
assert.deepEqual(legacyRows.map(x=>x.agreementState),['unsigned','unsigned']);
assert.equal(all.find(x=>x.registrationId===paperRow.id).agreementState,'paper');
assert.ok(all.some(x=>x.registrationId===LONG));
assert.equal(all.find(x=>x.registrationId==='z_LAST').registrationNumber,null);
const d2=await call('agreementSigningOnsiteRoster',{...admin,activityDate:dates[1],limit:100});assert.equal(d2.ok,true);
assert.deepEqual(d2.records.filter(x=>x.registrationId===saved.receipt).map(x=>[x.checkedIn,x.agreementState]),[[true,'signed'],[false,'unsigned']]);
// The adapter must not invent or split a team if upstream supplies only one member,
 // repeated roles, conflicting human-readable number, or a page too small for a team.
 const duoOnly=dayRows(dates[0]).filter(x=>x.registrationId===saved.receipt);
 const scoped={tenant:t,sessionId:s,activityDate:dates[0],actorId:'onsite-fixture',limit:1};
 const direct=(rows,o=scoped)=>makeDateRoster({readEligibleDay:async()=>rows,readState:async()=>[]})(env,o);
 assert.equal(await direct(duoOnly),null);
 assert.equal(await direct(duoOnly.slice(0,1),{...scoped,limit:2}),null);
 assert.equal(await direct([duoOnly[0],duoOnly[0]],{...scoped,limit:2}),null);
 assert.equal(await direct([duoOnly[0],{...duoOnly[1],registrationNumber:'DIFFERENT'}],{...scoped,limit:2}),null);
 // Deliberately get a cursor on long ID (next row z_LAST). Ensure it round-trips.
const beforeLast=await call('agreementSigningOnsiteRoster',{...admin,limit:7});assert.equal(beforeLast.records.at(-1).registrationId,LONG);
assert.match(beforeLast.nextCursor,/^[a-f0-9]{64}$/);assert.equal((await call('agreementSigningOnsiteRoster',{...admin,cursor:beforeLast.nextCursor,limit:2})).records[0].registrationId,'z_LAST');
// Malformed projection cannot be accepted, and service-only SQL is not directly exposed to anon/authenticated.
wrongProjection=true;assert.equal((await call('agreementSigningOnsiteRoster',admin)).ok,false);wrongProjection=false;
for(const role of ['anon','authenticated']){
 await db.exec('set role '+role);
 try{await assert.rejects(q('select public.bl_agreement_candidate_roster_states($1,$2,$3)',[t,s,[saved.receipt]]));}
 finally{await db.exec('reset role');}
}
console.log('PASS actual Worker HTTP and Postgres roster: exact date eligibility, shared team pages, independent checkin/signed, paper/legacy unsigned, private staff, cursor max-length/scope/role, no signature leakage');
await db.close();
