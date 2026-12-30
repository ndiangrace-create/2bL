// Synthetic PGlite exact-installed canonical Coser date receipt functions, no real data/provider.
import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {randomUUID} from 'node:crypto';
import {createNativeCoreDbFixture} from './native-core-db-fixture-v3.mjs';
import {createCanonicalCoserDateSigningReceive,canonicalCoserFormalAgreement} from './coser-native-dates-signing.mjs';
import {wrapAgreementSigning,agreementSignerId} from './worker-adapter.mjs';
import {projectDatedRosterName,makeDatedRosterNameLoader} from './coser-roster-name.mjs';
import {claimPartnerLink} from './invite.mjs';import {makeCoserDateEligibleLoader,makeActiveDateRoster} from './active-roster-compat.mjs';import {deliverNextPartnerInvitation} from './invite-outbox.mjs';
const f=await createNativeCoreDbFixture(),{db,S,V,H,stage,memberOne,memberTwo}=f,T='tuibile',days=['2027-03-13','2027-03-14'],kinds=['solo','duo','talent','debut','photographer'];
const q=async(sql,args=[]) => (await db.query(sql,args)).rows;
const raw=(n,v)=>JSON.stringify(v);
let corruptSource=false;
const dbRpc=async(_env,name,args)=>{const keys=Object.keys(args);let values=keys.map(k=>typeof args[k]==='object'&&args[k]!==null&&!Array.isArray(args[k])?JSON.stringify(args[k]):['p_signing_plans','p_deliveries','p_contract_sources','p_entries','p_availability','p'].includes(k)?JSON.stringify(args[k]):args[k]);
 if(corruptSource&&name==='bl_agreement_candidate_coser_native_dates'){const i=keys.indexOf('p_contract_sources'),j=JSON.parse(values[i]);j.solo.rule='Tampered isolated source';values[i]=JSON.stringify(j);}
 await db.exec('set role service_role');try{return (await q('select public.'+name+'('+keys.map((k,i)=>k+' => $'+(i+1)).join(',')+') result',values))[0].result;}finally{await db.exec('reset role');}};
const env={AGREEMENT_SIGNING_MODE:'isolated-staging',AGREEMENT_SIGNING_TEST_ONLY:true,AGREEMENT_SIGNING_STAGING_DB:'https://fixture.invalid',SUPABASE_URL:'https://fixture.invalid',AGREEMENT_SIGNING_COSER_READY:'true',AGREEMENT_SIGNING_MAIL_MODE:'synthetic-idempotent',AGREEMENT_SIGNING_IDENTITY_KEY:'a'.repeat(64),AGREEMENT_SIGNING_OTP_KEY:'b'.repeat(64),AGREEMENT_SIGNING_MAIL_KEY:'c'.repeat(64),AGREEMENT_SIGNING_MAIL_KEY_ID:'fixture-key',AGREEMENT_SIGNING_INVITE_KEY:'d'.repeat(64),AGREEMENT_SIGNING_FRONTEND_URL:'https://fixture.invalid/'};
const persons={one:{id:memberOne,email:'one@example.invalid',name:'合成甲',birth:'2000-01-01'},two:{id:memberTwo,email:'two@example.invalid',name:'合成乙',birth:'2001-02-02'},partner:{id:'MEM_partner',email:'partner@example.invalid',name:'合成丙',birth:'2002-03-03'},minor:{id:'MEM_minor',email:'minor@example.invalid',name:'合成未成年',birth:'2011-01-01'},bad:{id:'MEM_bad',email:'bad@example.invalid',name:'合成異常',birth:'1999-01-01'},legacy:{id:'MEM_legacy_new',email:'legacy@example.invalid',name:'合成舊件',birth:'1998-01-01'}};
const verifyMemberSessionToken=async(_env,t,token)=>{const x=persons[token];return t===T&&x?{email:x.email,payload:{member_id:x.id},member:{name:x.name,email:x.email,birth:x.birth}}:null;};
const shared='正式共同合約合成條文\n不應混入活動說明。',photoAdd='活動攝影與影像使用規範\n合成攝影規定。';
const cfg=Object.fromEntries(kinds.map(k=>[k,{version:'rule-v1',displayName:k,rule:'合成活動說明 '+k+(k==='photographer'?'\n\n'+photoAdd:'')+'\n\n【幻日祭活動規範合約｜261230】\n'+shared}]));
const readPublicSettings=async()=>cfg;
const read=async(action,p)=>worker.fetch(new Request('https://fixture.invalid/?action='+action,{method:'POST',headers:{Origin:'https://fixture.invalid','Content-Type':'application/json'},body:JSON.stringify({tenant:T,...p})}),env,{}).then(r=>r.json());
let worker,codes=[],sent=[];
try{
 await db.exec('alter table public.sessions add column dates_json jsonb');
 await q("update public.sessions set dates_json=$1 where id=$2",[days.map(date=>({date})),S]);
 await q('update public.coser_event_config set accepting=false where session_id=$1',[S]);
 await db.exec(readFileSync('../coser_date_qa/migration.sql','utf8'));
 for(const x of Object.values(persons)){
  if([memberOne,memberTwo].includes(x.id))await q("update public.members set email=$1,name=$2 where tenant_id=$3 and member_id=$4",[x.email,x.name,T,x.id]);
  else await q('insert into public.members values($1,$2,$3,$4,$5)',[T,x.id,x.email,'0900000000',x.name]);
 }
 for(const k of kinds)await q('update public.coser_event_option set rule_text=$1 where tenant_id=$2 and session_id=$3 and kind=$4',[cfg[k].rule,T,S,k]);
 const actual='/workspace/shared/2bl-live-structure-20261231-checkin/';
 for(const name of ['coser_solo_checkin','coser_duo_door_confirm','coser_update_stage_or_checkin_baseline','coser_update_stage_or_checkin','coser_native_mirror_checkin','coser_native_photographer_checkin','coser_clear_duo_door_when_not_accepted','coser_clear_solo_door_when_not_accepted'])await db.exec(readFileSync(actual+name+'.sql','utf8'));
 await db.exec('ALTER TABLE public.coser_entry ADD CONSTRAINT coser_duo_door_gate '+readFileSync(actual+'coser_duo_door_gate.sql','utf8'));
 await db.exec('CREATE TRIGGER clear_duo_door BEFORE UPDATE ON public.coser_entry FOR EACH ROW EXECUTE FUNCTION public.coser_clear_duo_door_when_not_accepted(); CREATE TRIGGER clear_solo_door BEFORE UPDATE ON public.coser_entry FOR EACH ROW EXECUTE FUNCTION public.coser_clear_solo_door_when_not_accepted();');
 await db.exec(readFileSync('../coser_attendance_qa/migration.sql','utf8'));
 await db.exec(readFileSync('coser-roster-name.sql','utf8'));
 await q('update public.coser_native_attendance_readiness set enabled=true where session_id=$1',[S]);
 env.COSER_NATIVE_ATTENDANCE_READY='true';
 for(const n of ['private-proof.sql','adapter.sql','coser-receive.sql','invite.sql','invite-outbox.sql','mine.sql','roster.sql','coser-native-dates-signing.sql'])await db.exec(readFileSync(n,'utf8'));
 assert.equal((await q("select has_function_privilege('anon','public.bl_agreement_candidate_coser_native_dates(text,text,text,uuid,text,jsonb,uuid,jsonb,jsonb,jsonb,jsonb)','EXECUTE') p"))[0].p,false);
 await q('update public.coser_event_config set accepting=true where session_id=$1',[S]);
 const receive=createCanonicalCoserDateSigningReceive(env,{dbRpc,verifyMemberSessionToken,readPublicSettings});
 assert.ok(receive);
 assert.equal(canonicalCoserFormalAgreement(cfg).content,shared+'\n\n'+photoAdd);
 const mk=async(token,ks,rs,dates=null)=>{
  const p=persons[token],requestId=randomUUID(),entries=await stage(p.id,requestId,ks),availability=dates??Object.fromEntries(ks.map(k=>[k,k==='photographer'?[days[0]]:days]));
  if(ks.includes('photographer'))await q("update public.coser_wire_staged_show set payload=jsonb_set(payload,'{availability}',$1) where request_id=$2 and kind='photographer'",[availability.photographer,requestId]);
  return {binding:{tenant:T,sessionId:S,memberId:p.id,requestId,hmac:H,entries,priceRevision:ks.includes('solo')||ks.includes('duo')?V:null,nativeRegistration:true,nativeDateAvailability:availability},reviewed:rs,memberToken:token};
 };
 const a=await mk('one',['solo','talent','debut','photographer'],{solo:{privatePlayer:persons.one},talent:{performer:'applicant'},debut:{performer:'applicant'},photographer:{}});
 const one=await receive(a);assert.equal(one.ok,true);assert.equal(one.contestTotal,200);assert.equal(one.agreementSigning.length,4);
 assert.equal((await receive(a)).replayed,true);
 const b=await mk('two',['duo','talent'],{duo:{players:[persons.two,persons.partner]},talent:{performer:'partner'}});
 const two=await receive(b);assert.equal(two.ok,true);assert.equal(two.contestTotal,400);assert.equal(two.agreementSigning.length,1);assert.equal(two.agreementSigning[0].agreementSigningRole,'duo-1');
 const team=two.registrations.find(r=>r.kind==='duo').registrationId;
 const scopeRows=await q("select registration_id,role,signer_id,document,paper_required_reason,source_rule_version from bl_agreement_private.signing_scopes where registration_id=$1 order by role",[team]);assert.equal(scopeRows.length,2);assert.notEqual(scopeRows[0].signer_id,scopeRows[1].signer_id);assert(scopeRows.every(x=>x.document.content===shared+'\n\n'+photoAdd&&x.document.version==='261230'&&x.source_rule_version==='rule-v1'));
 const provider={synthetic:true,idempotent:true,send:async m=>{sent.push(m);return {accepted:true};}};
 assert.equal((await deliverNextPartnerInvitation(env,{tenant:T,sessionId:S,dbRpc,provider})).state,'sent');
 assert.equal((await deliverNextPartnerInvitation(env,{tenant:T,sessionId:S,dbRpc,provider})).state,'sent');
 assert.equal((await deliverNextPartnerInvitation(env,{tenant:T,sessionId:S,dbRpc,provider})).state,'empty');
 assert(sent.every(m=>m.recipient===persons.partner.email&&m.url.startsWith('https://fixture.invalid/#agreementSigningInvite=')));
 const loadDateRoster=makeActiveDateRoster({readNativeEligibleDay:async()=>[],isCoserSession:()=>true,readCoserEligibleDay:makeCoserDateEligibleLoader({dbRpc}),readState:(env,o)=>dbRpc(env,'bl_agreement_candidate_roster_states',{t:o.tenant,s:o.sessionId,ids:o.ids})});
 worker=wrapAgreementSigning({fetch:async()=>Response.json({base:true})},{dbRpc,loadDateRoster,loadActivityDates:async()=>days,verifyMemberSessionToken,loadFreshAdminAuthorization:async()=>({tenantId:T,email:'staff@example.invalid'}),_authAllowsSession:()=>true,assertStagingDatabase:async()=>true,assertSession:async(_e,t,s)=>t===T&&s===S,allowedOrigin:x=>x==='https://fixture.invalid',allowDocumentExport:()=>true,allowOnsiteRoster:()=>true,claimPartnerInvite:claimPartnerLink,deliverCode:async(_e,addr,code)=>{codes.push({addr,code});return true;}});
 const tokens=sent.map(x=>new URL(x.url).hash.split('=')[1]);
 let ownClaims=[];for(const tok of tokens){assert.equal((await read('agreementSigningInviteClaim',{memberToken:'two',inviteToken:tok})).ok,false);ownClaims.push(await read('agreementSigningInviteClaim',{memberToken:'partner',inviteToken:tok}));}
 const partner=ownClaims.find(x=>x.agreementSigningRole==='duo-2');assert.equal(partner.registrationId,team);
 const read1=await read('agreementSigningRead',{memberToken:'two',registrationId:team,role:'duo-1'}),read2=await read('agreementSigningRead',{memberToken:'partner',registrationId:team,role:'duo-2'});
 assert(read1.ok&&read2.ok);assert.equal(read1.agreement.content,read2.agreement.content);
 assert.equal((await read('agreementSigningRead',{memberToken:'two',registrationId:team,role:'duo-2'})).ok,false);
 async function sign(token,id,role,doc){const p={memberToken:token,registrationId:id,role,revision:doc.agreement.revision};const start=await read('agreementSigningChallengeStart',p);assert(start.ok);const code=codes.at(-1).code;assert.equal((await read('agreementSigningChallengeVerify',{...p,challengeId:start.challengeId,code})).ok,true);
  const req={...p,requestId:randomUUID(),mode:'electronic',consentElectronic:true,signature:{width:600,height:200,strokes:[[[20,30],[80,90],[100,20]]]}};const r=await read('agreementSigningSubmit',req);assert.equal(r.state,'signed');assert.equal((await read('agreementSigningSubmit',req)).state,'signed');}
 await sign('two',team,'duo-1',read1);await sign('partner',team,'duo-2',read2);
 assert.equal((await q("select count(*)::int n from bl_agreement_private.signed_proofs p join bl_agreement_private.signing_scopes s on s.id=p.scope_id where s.registration_id=$1 and p.mode='electronic'",[team]))[0].n,2);
 const m=await mk('minor',['solo'],{solo:{privatePlayer:persons.minor}}),minor=await receive(m);assert.equal(minor.ok,true);const mi=minor.registrations[0].registrationId;const mr=await read('agreementSigningRead',{memberToken:'minor',registrationId:mi,role:'solo'});assert.equal(mr.electronicAllowed,false);assert.equal(mr.requiresGuardian,true);assert.equal(mr.verificationAvailable,false);assert.equal((await read('agreementSigningChallengeStart',{memberToken:'minor',registrationId:mi,role:'solo',revision:mr.agreement.revision})).code,'paper-required');
 assert.equal((await read('agreementSigningSubmit',{memberToken:'minor',registrationId:mi,role:'solo',revision:mr.agreement.revision,requestId:randomUUID(),mode:'paper',consentElectronic:false,signature:null})).state,'paper');
 const rr=await dbRpc(env,'bl_agreement_candidate_roster_states',{t:T,s:S,ids:[team,mi]});assert(rr.filter(x=>x.registrationId===team).every(x=>x.agreementState==='signed'));assert.equal(rr.find(x=>x.registrationId===mi).agreementState,'paper');assert.equal(rr.find(x=>x.registrationId===mi).requiresGuardian,true);
 const before=(await q('select count(*)::int n from public.coser_native_core_receipts'))[0].n;
 const bad=await mk('bad',['solo'],{solo:{privatePlayer:persons.bad}});corruptSource=true;assert.equal((await receive(bad)).ok,false);corruptSource=false;assert.equal((await q('select count(*)::int n from public.coser_native_core_receipts'))[0].n,before);
 const old=await mk('legacy',['solo'],{solo:{privatePlayer:persons.legacy}});const oldArgs={p_t:T,p_s:S,p_m:old.binding.memberId,p_req:old.binding.requestId,p_h:H,p_entries:old.binding.entries,p_price_revision:V,p_availability:old.binding.nativeDateAvailability};
 const kbyte=Uint8Array.from({length:32},()=>17),k=await crypto.subtle.importKey('raw',kbyte,'AES-GCM',false,['encrypt']),iv=Uint8Array.from({length:12},()=>11),expiry=Date.now()+86400000,keyId='fixture-key',aad=new TextEncoder().encode(JSON.stringify(['2BL-solo-profile-v1',T,S,old.binding.memberId,old.binding.requestId,'rule-v1',keyId,expiry])),cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad},k,new TextEncoder().encode(JSON.stringify({name:'合成舊件親名',email:'never-projected@example.invalid'})));
 await q('update public.coser_wire_staged_show set solo_private_profile=$1 where request_id=$2 and kind=$3',[{keyId,expiry,iv:Buffer.from(iv).toString('hex'),cipher:Buffer.from(cipher).toString('base64')},old.binding.requestId,'solo']);
 const oldReceipt=await dbRpc(env,'coser_register_native_event_dates',oldArgs);assert(oldReceipt.ok);const replay=await receive(old);assert.equal(replay.replayed,true);assert.equal(replay.agreementSigning.length,0);assert.equal((await q('select count(*)::int n from bl_agreement_private.signing_scopes where registration_id=$1',[oldReceipt.registrations[0].registrationId]))[0].n,0);
 const fees=await q("select sum(total_amount)::int total,count(*)::int n from public.registrations where coser_native_core_kind is not null");assert.equal(fees[0].total,1000);
 const dateRows=await q("select count(*)::int n from public.coser_native_availability");assert.equal(dateRows[0].n,fees[0].n);

 // Actual dated attendance canonical rollup remains independent of electronic proof.
 const actor='fixture-actor',by=(receipt,kind)=>({p_t:T,p_s:S,p_r:receipt,p_k:kind,p_expected:'pending',p_next:'accepted',p_actor:actor,p_note:'',p_profile_id:['solo','duo'].includes(kind)?'P1':null,p_snapshot:['solo','duo'].includes(kind)?f.bankSnapshot:null});
 for(const [receipt,kind] of [[two.receipt,'duo'],[minor.receipt,'solo'],[oldReceipt.receipt,'solo']]){
 const rr=await dbRpc(env,'coser_native_review',by(receipt,kind));assert.equal(rr.ok,true);
 const ad=await dbRpc(env,'coser_native_assign_date',{p_t:T,p_s:S,p_r:receipt,p_k:kind,p_expected:null,p_date:days[0],p_actor:actor});assert.equal(ad.ok,true);
 }
 assert.equal((await dbRpc(env,'coser_native_report_transfer',{p_t:T,p_s:S,p_r:two.receipt,p_k:'duo',p_m:memberTwo,p_req:randomUUID(),p_last5:'12345'})).ok,true);
 assert.equal((await dbRpc(env,'coser_native_confirm_transfer',{p_t:T,p_s:S,p_reg:team,p_actor:actor})).ok,true);
 const arrived=await dbRpc(env,'coser_native_mark_arrival',{p_t:T,p_s:S,p_reg:team,p_role:'duo-1',p_date:days[0],p_checked:true,p_expected:null,p_actor:actor,p_identity:true,p_onsite_signature:true});
 assert.equal(arrived.ok,true);assert.equal(arrived.overallCheckedIn,false);
 const auth={sessionId:S,email:'staff@example.invalid',token:'fixture-staff'};
 const av=await read('agreementSigningAdminAvailability',auth);assert(av.agreementSigningRosterAvailable);assert.deepEqual(av.activityDates,days);
 const roster=await read('agreementSigningOnsiteRoster',{...auth,activityDate:days[0]});
 assert(roster.ok);const pair=roster.rows.filter(x=>x.registrationId===team);assert.equal(pair.length,2);
 assert(pair.every(x=>x.agreementState==='signed'));assert.equal(pair.find(x=>x.role==='duo-1').checkedIn,true);assert.equal(pair.find(x=>x.role==='duo-2').checkedIn,false);
 const mr2=roster.rows.find(x=>x.registrationId===mi);assert.equal(mr2.agreementState,'paper');assert.equal(mr2.requiresGuardian,true);assert.equal(mr2.checkedIn,false);
 const historic=roster.rows.find(x=>x.registrationId===oldReceipt.registrations[0].registrationId);assert.equal(historic.agreementState,'unsigned');assert.equal(historic.signer.label,'（姓名待核）');assert.equal(roster.complete,false);assert.equal(roster.nameUnconfirmedPersonCount,1);
 const rid=oldReceipt.registrations[0].registrationId,req={tenant:T,sessionId:S,activityDate:days[0],registrationId:rid,role:'solo'};
 const snap=await dbRpc(env,'bl_agreement_candidate_coser_roster_name',{p_t:T,p_s:S,p_date:days[0],p_reg:rid,p_role:'solo'});
 assert(snap);assert.equal(await projectDatedRosterName(snap,req,{readKey:async id=>id===keyId?kbyte:null}),'合成舊件親名');
 assert.equal(await projectDatedRosterName(snap,{...req,role:'duo-1'},{readKey:async()=>kbyte}),null);
 assert.equal(await dbRpc(env,'bl_agreement_candidate_coser_roster_name',{p_t:T,p_s:S,p_date:days[1],p_reg:rid,p_role:'solo'}),null);
 assert.equal(await dbRpc(env,'bl_agreement_candidate_coser_roster_name',{p_t:'wrong',p_s:S,p_date:days[0],p_reg:rid,p_role:'solo'}),null);
 assert.equal(await dbRpc(env,'bl_agreement_candidate_coser_roster_name',{p_t:T,p_s:S,p_date:days[0],p_reg:rid,p_role:'duo-2'}),null);
 assert.equal(await projectDatedRosterName(snap,req,{readKey:async()=>new Uint8Array(32)}),null);
 assert.equal((await q("select has_function_privilege('anon','public.bl_agreement_candidate_coser_roster_name(text,text,text,text,text)','EXECUTE') p"))[0].p,false);
 assert.equal(await projectDatedRosterName({...snap,source:{...snap.source,envelope:{...snap.source.envelope,expiry:Date.now()-1}}},req,{readKey:async()=>kbyte}),null);
 env.AGREEMENT_SIGNING_ROSTER_LABELS_READY='true';env.COSER_PROFILE_KEY_ID=keyId;env.COSER_PROFILE_KEY_HEX=Buffer.from(kbyte).toString('hex');
 const resolve=makeDatedRosterNameLoader({dbRpc});
 const loaded=await makeCoserDateEligibleLoader({dbRpc,readApprovedLabels:resolve})(env,{tenant:T,sessionId:S,activityDate:days[0]});assert(loaded);assert.equal(loaded.records.find(x=>x.registrationId===rid).signer.label,'合成舊件親名');assert.equal(loaded.nameUnconfirmedPersonCount,0);
 assert.equal(await resolve({...env,AGREEMENT_SIGNING_ROSTER_LABELS_READY:'false'},req),null);
 // Direct exact day/role narrow resolver also verifies independently encrypted team profiles.
 const ref=(await q('select protected_ref from public.coser_entry where receipt_id=$1 and kind=$2',[two.receipt,'duo']))[0].protected_ref;
 const duoAAD=new TextEncoder().encode(JSON.stringify(['coser-team-once-1',T,S,b.binding.memberId,b.binding.requestId,'rule-v1',ref,expiry,keyId]));
 const duoCipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:duoAAD},k,new TextEncoder().encode(JSON.stringify([{name:'合成雙人甲',phone:'not-exported'},{name:'合成雙人乙',email:'not-exported'}])));
 await q('update public.coser_wire_team_once set private_profile=$1 where receipt_id=$2',[{keyId,expiry,iv:Buffer.from(iv).toString('hex'),cipher:Buffer.from(duoCipher).toString('base64')},two.receipt]);
 for(const [role,expected] of [['duo-1','合成雙人甲'],['duo-2','合成雙人乙']]){const snap=await dbRpc(env,'bl_agreement_candidate_coser_roster_name',{p_t:T,p_s:S,p_date:days[0],p_reg:team,p_role:role});assert(snap);assert.equal(await projectDatedRosterName(snap,{...req,registrationId:team,role},{readKey:async()=>kbyte}),expected);}
 console.log('PASS private historical name-only exact date/role/tenant, wrong key, expiry, deny anon; zero signature backfill');
 console.log('PASS actual dated attendance roster + private proof join, adult duo two roles one booking independently arrived and signed, guardian paper remains unsigned, historical names incomplete');
 console.log('PASS current exact native date wrapper + immutable formal agreement, dual independent signed/OTP/invites, minor paper only, historical replay no scope, source mismatch atomic rollback, unchanged dates/fees');
}finally{await db.close();}

