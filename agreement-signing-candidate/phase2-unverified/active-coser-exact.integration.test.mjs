import assert from 'node:assert/strict';import {PGlite} from '@electric-sql/pglite';import {readFileSync} from 'node:fs';import {createHash} from 'node:crypto';
import {receiveCoserSigningHook} from './coser-receive-hook.mjs';
import {wrapAgreementSigning} from './worker-adapter.mjs';
import {claimPartnerLink} from './invite.mjs';
import {deliverNextPartnerInvitation} from './invite-outbox.mjs';
import {signingDisclosure} from './privacy-canonical.mjs';
const db=new PGlite(),q=(sql,args=[])=>db.query(sql,args);
await db.exec('create role anon;create role authenticated;create role service_role;');
for(const f of ['private-proof.sql','adapter.sql','five-kind-fixture.sql','active-coser-shape.sql'])await db.exec(readFileSync(f,'utf8'));
const sourceDir=process.env.ACTUAL_STRUCTURE_DIR||'/workspace/shared/2bl-live-structure-20261230';
for(const [file,md5] of [['coser_receive.sql','e16c46bef3fc71fac1aa324edd8bd599'],['coser_team_once_submit_core.sql','61499536201d235b49ca57ff21f81ecd'],['coser_wire_team_once_submit.sql','e98045617acae06c30f1a2f2ac8781fa'],['coser_priced_receive.sql','41031ddcc50a94a6d619590fedd5ba6a'],['coser_wire_staff_roster.sql','59e03456f18aaa77c330d614deeef5a7'],['coser_wire_read_mine.sql','782e41ef72f5dced2a384e402bdc921e']]){
 const ddl=readFileSync(sourceDir+'/'+file,'utf8');assert.equal(createHash('md5').update(ddl).digest('hex'),md5);await db.exec(ddl);
}
for(const f of ['coser-receive.sql','invite.sql','invite-outbox.sql','mine.sql','active-coser-compat.sql','active-coser-mail.sql'])await db.exec(readFileSync(f,'utf8'));
if(process.env.ACTIVE_ONLY_GRANTS_TEST==='1')await db.exec(`revoke execute on function public.bl_agreement_candidate_issue_invite(uuid,uuid,uuid,text),public.bl_agreement_candidate_coser_receive(text,text,text,uuid,text,jsonb,jsonb),public.bl_agreement_candidate_coser_receive_with_mail(text,text,text,uuid,text,jsonb,jsonb,jsonb),public.bl_agreement_candidate_coser_receive_active(text,text,text,uuid,text,jsonb,jsonb),public.bl_agreement_candidate_coser_priced_receive_active(text,text,text,uuid,text,jsonb,uuid,jsonb) from service_role;`);
const t='tuibile',s='SES_46f5567c897d42a181d6',v='261230-2',a='player1@example.invalid',b='player2@example.invalid';
const env={AGREEMENT_SIGNING_IDENTITY_KEY:'a'.repeat(64),AGREEMENT_SIGNING_OTP_KEY:'b'.repeat(64),AGREEMENT_SIGNING_MODE:'isolated-staging',AGREEMENT_SIGNING_TEST_ONLY:true,SUPABASE_URL:'https://fixture.invalid',AGREEMENT_SIGNING_STAGING_DB:'https://fixture.invalid',AGREEMENT_SIGNING_MAIL_MODE:'synthetic-idempotent',AGREEMENT_SIGNING_MAIL_KEY_ID:'fixture-key',AGREEMENT_SIGNING_MAIL_KEY:'c'.repeat(64),AGREEMENT_SIGNING_INVITE_KEY:'d'.repeat(64),AGREEMENT_SIGNING_FRONTEND_URL:'https://fixture.invalid/'};
const dbRpc=async(_env,fn,args)=>{const keys=Object.keys(args);await db.exec('set role service_role');try{return (await q('select public.'+fn+'('+keys.map((k,i)=>k+' => $'+(i+1)).join(',')+') as result',keys.map(k=>typeof args[k]==='object'&&args[k]!==null&&!Array.isArray(args[k])?JSON.stringify(args[k]):['plans','deliveries','p_signing_plans','p_deliveries'].includes(k)?JSON.stringify(args[k]):args[k]))).rows[0].result;}finally{await db.exec('reset role');}};
const verifyMemberSessionToken=async(e,tenant,token)=>{const email=token==='p1'?a:token==='p2'?b:null;return tenant===t&&email?{email,payload:{member_id:email},member:{email,name:token==='p1'?'會員一':'會員二'}}:null;};
const priceRevision=crypto.randomUUID();
await q("insert into public.coser_event_config(tenant_id,session_id,accepting,start_at,end_at,contest_pricing_live,contest_solo_fee,contest_duo_fee,settings_revision) values($1,$2,true,now()-interval '1 day',now()+interval '1 day',true,150,300,$3)",[t,s,priceRevision]);
await q("insert into public.coser_native_settings values($1,$2,true,true,now()+interval '1 day')",[t,s]);
const kinds=['solo','duo','talent','debut','photographer'],cfg={},entries={},req=crypto.randomUUID(),h='e'.repeat(64);
for(const k of kinds){
 cfg[k]={displayName:k+'組',rule:'合成 '+k+' 的獨立條文',version:v};
 await q('insert into public.coser_event_option(tenant_id,session_id,kind,accepting,capacity,rule_version,rule_text,available_dates) values($1,$2,$3,true,10,$4,$5,$6)',[t,s,k,v,cfg[k].rule,JSON.stringify(['2027-03-13','2027-03-14'])]);
 entries[k]={rule_version:v,summary:'測試 '+k,protected_ref:crypto.randomUUID()};
 if(k==='duo'){entries[k].duo_pair_hmac=h;await q("insert into public.coser_wire_team_once(ref,tenant_id,session_id,member_id,request_id,hash,rule_version,performance,private_profile,discard_at) values($1,$2,$3,$4,$5,$6,$7,'{\"photoMode\":\"later\"}','{}',now()+interval '1 day')",[entries[k].protected_ref,t,s,a,req,h,v]);}
 if(k!=='duo'){
  const payload={externalPhotoUrl:'https://fixture.invalid/photo',...(k==='photographer'?{availability:['2027-03-13']}: {})};
  await q('insert into public.coser_wire_staged_show(t,s,m,request_id,kind,hash,ref,photo_ref,solo_private_profile,payload) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[t,s,a,req,k,h,entries[k].protected_ref,null,k==='solo'?JSON.stringify({synthetic:true}):null,JSON.stringify(payload)]);
 }
}
entries.talent.performer_member_id=b;
const reviewed={duo:{players:[{name:'選手一',email:a,birth:'1999-01-01'},{name:'選手二',email:b,birth:'1998-01-01'}]},solo:{privatePlayer:{name:'單人正式姓名',email:a,birth:'1999-01-01'}},talent:{performer:'partner'},debut:{performer:'applicant'},photographer:{}};
const input={binding:{tenant:t,sessionId:s,memberId:a,requestId:req,hmac:h,entries,priceRevision},reviewed,memberToken:'p1',
 readPublicSettings:async()=>cfg,verifyMemberSessionToken,dbRpc,disclosure:signingDisclosure,sourceReceiptVerified:async()=>true,activeRpc:'coser_priced_receive'};
const counts=async()=>({receipt:(await q('select count(*)::int n from public.coser_receipt')).rows[0].n,entry:(await q('select count(*)::int n from public.coser_entry')).rows[0].n,scope:(await q('select count(*)::int n from bl_agreement_private.signing_scopes')).rows[0].n,marker:(await q('select count(*)::int n from bl_agreement_private.coser_intake_marker')).rows[0].n,mail:(await q('select count(*)::int n from bl_agreement_private.signing_invite_outbox')).rows[0].n});
const none=await counts();
const wire=await receiveCoserSigningHook(env,{...input,activeRpc:'coser_wire_team_once_submit'});assert.equal(wire.code,'price-changed');assert.deepEqual(await counts(),none);
const stale=await receiveCoserSigningHook(env,{...input,binding:{...input.binding,priceRevision:crypto.randomUUID()}});assert.equal(stale.code,'price-changed');assert.deepEqual(await counts(),none);
const badDelivery=async(e,name,args)=>name==='bl_agreement_candidate_coser_priced_receive_active_with_mail'?dbRpc(e,name,{...args,p_deliveries:args.p_deliveries.map(d=>({...d,signerId:crypto.randomUUID()}))}):dbRpc(e,name,args);
await assert.rejects(receiveCoserSigningHook(env,{...input,dbRpc:badDelivery}));assert.deepEqual(await counts(),none);
const out=await receiveCoserSigningHook(env,input);assert.equal(out.ok,true);assert.equal(Number(out.contestTotal),450);assert.equal((await counts()).marker,0);
assert.deepEqual((await q("select kind,contest_fee_twd from coser_entry where kind in ('duo','solo') order by kind")).rows,[{kind:'duo',contest_fee_twd:300},{kind:'solo',contest_fee_twd:150}]);
assert.deepEqual(out.agreementSigning.map(x=>x.agreementSigningRole).sort(),['debut','duo-1','photographer','solo']);
await q('update coser_event_config set settings_revision=$1,contest_solo_fee=999,contest_duo_fee=999',[crypto.randomUUID()]);
const again=await receiveCoserSigningHook(env,input);assert.ok(again.replayed);assert.equal(Number(again.contestTotal),450);assert.equal((await counts()).marker,0);assert.deepEqual(again.agreementSigning.map(x=>x.agreementSigningRole).sort(),['debut','duo-1','photographer','solo']);
assert.equal((await q('select count(*)::int n from public.coser_receipt')).rows[0].n,1);
assert.equal((await q('select count(*)::int n from public.coser_entry')).rows[0].n,5);
assert.equal((await q('select count(*)::int n from bl_agreement_private.signing_scopes')).rows[0].n,6);
let delivered;
const mail=await deliverNextPartnerInvitation(env,{tenant:t,sessionId:s,dbRpc,provider:{synthetic:true,idempotent:true,send:async m=>{delivered=m;return {accepted:true}}}});assert.equal(mail.state,'sent');assert.equal(delivered.recipient,b);
const token=new URL(delivered.url).hash.split('=')[1],codes={};
const worker=wrapAgreementSigning({fetch:async()=>new Response('native')},{dbRpc,verifyMemberSessionToken,claimPartnerInvite:claimPartnerLink,assertStagingDatabase:async()=>true,allowedOrigin:o=>o==='https://fixture.invalid',assertSession:async(e,tenant,sid)=>tenant===t&&sid===s,loadFreshAdminAuthorization:async()=>null,_authAllowsSession:()=>false,deliverCode:async(e,addr,code)=>{codes[addr]=code;return true;}});
async function call(action,p){const res=await worker.fetch(new Request('https://fixture.invalid/?action='+action,{method:'POST',headers:{origin:'https://fixture.invalid','content-type':'application/json'},body:JSON.stringify({action,...p})}),env);return res.json();}
assert.equal((await call('agreementSigningInviteClaim',{tenant:t,memberToken:'p2',inviteToken:token})).agreementSigningRole,'duo-2');
for(const [memberToken,expected] of [['p1',['debut','duo-1','photographer','solo']],['p2',['duo-2','talent']]]){
 const mine=await call('agreementSigningMine',{tenant:t,sessionId:s,memberToken});
 assert.ok(mine.ok&&mine.complete);assert.deepEqual(mine.records.map(x=>x.agreementSigningRole).sort(),expected);
 for(const item of mine.records){
  assert.equal(item.registrationId,out.receipt);assert.equal(item.agreementSigningState,'unsigned');
  const p={tenant:t,registrationId:item.registrationId,role:item.agreementSigningRole,memberToken};
  const canonical=await call('agreementSigningRead',p);if(p.role==='solo')assert.equal(canonical.signer.label,'單人正式姓名');assert.equal(canonical.agreement.version,v);assert.equal(canonical.agreement.content,cfg[p.role.startsWith('duo-')?'duo':p.role].rule);
  const wrong=await call('agreementSigningRead',{...p,memberToken:memberToken==='p1'?'p2':'p1'});assert.equal(wrong.ok,false);
 }
}
assert.equal((await call('agreementSigningMine',{tenant:'other',sessionId:s,memberToken:'p2'})).ok,false);
assert.equal((await call('agreementSigningMine',{tenant:t,sessionId:s,memberToken:'bad'})).ok,false);
// All six roles independently verify and sign; no shared version hash across different kinds.
const revisions=new Map();
for(const [memberToken,roles,addr] of [['p1',['debut','duo-1','photographer','solo'],a],['p2',['duo-2','talent'],b]]){
 for(const role of roles){
  const p={tenant:t,registrationId:out.receipt,role,memberToken};
  const r=await call('agreementSigningRead',p);revisions.set(role,r.agreement.revision);p.revision=r.agreement.revision;
  const challenge=await call('agreementSigningChallengeStart',p);assert.ok(challenge.challengeId);
  assert.ok((await call('agreementSigningChallengeVerify',{...p,challengeId:challenge.challengeId,code:codes[addr]})).ok);
  const signed=await call('agreementSigningSubmit',{...p,requestId:crypto.randomUUID(),mode:'electronic',consentElectronic:true,signature:{width:600,height:200,strokes:[[[20,90],[40,42],[70,70],[84,33],[101,60]]]}});
  assert.equal(signed.state,'signed');
 }
}
assert.equal(revisions.get('duo-1'),revisions.get('duo-2'));assert.equal(new Set(revisions.values()).size,5);
assert.equal((await q('select count(*)::int n from bl_agreement_private.signed_proofs')).rows[0].n,6);
// Historical native priced receipt made without signing; new wrapper replay must not seed it.
const legacyA='legacy@example.invalid',legacyB='legacy2@example.invalid',legacyReq=crypto.randomUUID(),legacyRef=crypto.randomUUID(),legacyHash='f'.repeat(64);
const currentPrice=(await q('select settings_revision from coser_event_config where tenant_id=$1 and session_id=$2',[t,s])).rows[0].settings_revision;
await q("insert into public.coser_wire_team_once(ref,tenant_id,session_id,member_id,request_id,hash,rule_version,performance,private_profile,discard_at) values($1,$2,$3,$4,$5,$6,$7,'{\"photoMode\":\"later\"}','{}',now()+interval '1 day')",[legacyRef,t,s,legacyA,legacyReq,legacyHash,v]);
const legacyEntries={duo:{rule_version:v,summary:'舊隊伍',protected_ref:legacyRef,duo_pair_hmac:legacyHash}};
const legacy=await dbRpc(env,'coser_priced_receive',{p_t:t,p_s:s,p_m:legacyA,p_req:legacyReq,p_h:legacyHash,p_entries:legacyEntries,p_price_revision:currentPrice});assert.ok(legacy.ok);
const legacyBinding={tenant:t,sessionId:s,memberId:legacyA,requestId:legacyReq,hmac:legacyHash,entries:legacyEntries,priceRevision:currentPrice};
const legacyAuth=async(_e,x,token)=>x===t&&token==='legacy'?{email:legacyA,payload:{member_id:legacyA},member:{email:legacyA,name:'舊申請者',birth:'1999-01-01'}}:null;
const legacyRepeat=await receiveCoserSigningHook(env,{...input,binding:legacyBinding,memberToken:'legacy',verifyMemberSessionToken:legacyAuth,
 reviewed:{duo:{players:[{name:'舊一',email:legacyA,birth:'1999-01-01'},{name:'舊二',email:legacyB,birth:'1999-01-01'}]}}});
assert.ok(legacyRepeat.replayed);assert.deepEqual(legacyRepeat.agreementSigning,[]);assert.equal((await counts()).scope,6);assert.equal((await counts()).mail,1);assert.equal((await counts()).marker,0);
assert.equal((await call('agreementSigningMine',{tenant:t,sessionId:s,memberToken:'p2'})).records.every(x=>x.agreementSigningState==='signed'),true);
// Check actual roster projection: accepted non-photographer only, no per-day or per-player checkin field.
await q("update coser_entry set status='accepted' where receipt_id=$1",[out.receipt]);
const roster=(await q('select public.coser_wire_staff_roster($1,$2,true) v',[t,s])).rows[0].v.entries;
assert.equal(roster.length,4);assert.ok(roster.every(x=>!('activityDate' in x)&&!('availability' in x)&&!('contestFeeTwd' in x)));
const existingMine=(await q('select public.coser_wire_read_mine($1,$2,$3) v',[t,s,a])).rows[0].v.entries;
assert.equal(existingMine.length,5);
await db.close();console.log('PASS exact active Coser DDL with synthetic schema: wire price protection, stale revision rollback, atomic priced 150/300 fees, correct 450 total and immutable replay, marker/outbox rollback, six independent signatures and scoped mine; actual roster has no date/per-player fields (gate)');
