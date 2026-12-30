// Additional local test-only bridge: actual canonical SQL + signer Worker, but native
// request preparation and UI bootstrap synthetic. Not protected exact Worker.
import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {fileURLToPath} from 'node:url';import path from 'node:path';
import {createNativeCoreDbFixture} from '../coser_records_audit/native-core-db-fixture-v3.mjs';
import {createCanonicalCoserDateSigningReceive} from '../sig_native_dates_resume_qa/coser-native-dates-signing.mjs';
import {wrapAgreementSigning} from '../sig_native_dates_resume_qa/worker-adapter.mjs';
import {claimPartnerLink} from '../sig_native_dates_resume_qa/invite.mjs';
import {runExactBrowserFixture} from './exact-worker-browser.mjs';
const here=fileURLToPath(new URL('.',import.meta.url)),backend=path.resolve(here,'../sig_native_dates_resume_qa');
const f=await createNativeCoreDbFixture(),{db,S,V,H,stage,memberOne,memberTwo}=f,T='tuibile',days=['2027-03-13','2027-03-14'],kinds=['solo','duo','talent','debut','photographer'];
const q=async(sql,args=[]) => (await db.query(sql,args)).rows;
const deliveries=[],codes=[],scopes=new Map(),proofs=new Map(),memberEntries=new Map();let lock=Promise.resolve();
const dbRpc=(_env,name,args)=>{const task=lock.catch(()=>{}).then(async()=>{const keys=Object.keys(args),values=keys.map(k=>typeof args[k]==='object'&&args[k]!==null&&!Array.isArray(args[k])?JSON.stringify(args[k]):['p_signing_plans','p_deliveries','p_contract_sources','p_entries','p_availability','p','ids'].includes(k)&&Array.isArray(args[k])?JSON.stringify(args[k]):args[k]);
 await db.exec('set role service_role');let result;try{result=(await q('select public.'+name+'('+keys.map((k,i)=>k+' => $'+(i+1)).join(',')+') result',values))[0].result;}finally{await db.exec('reset role');}
 if(name==='bl_agreement_candidate_coser_native_dates'&&result?.ok&&!result.replayed){
  for(const d of args.p_deliveries||[])deliveries.push(d);
  for(const plan of args.p_signing_plans||[]){const reg=result.registrations.find(x=>x.kind===plan.kind);if(reg)scopes.set(reg.registrationId+'__'+plan.role,{id:plan.scopeId,registrationId:reg.registrationId,signerId:plan.signerId,role:plan.role});}
 }
 if(name==='bl_agreement_candidate_commit'&&result?.status==='inserted')proofs.set(args.p.scopeId,args.p);
 return result;});lock=task;return task;};
const env={AGREEMENT_SIGNING_MODE:'isolated-staging',AGREEMENT_SIGNING_TEST_ONLY:true,AGREEMENT_SIGNING_STAGING_DB:'https://fixture.invalid',SUPABASE_URL:'https://fixture.invalid',AGREEMENT_SIGNING_COSER_READY:'true',AGREEMENT_SIGNING_MAIL_MODE:'synthetic-idempotent',AGREEMENT_SIGNING_IDENTITY_KEY:'a'.repeat(64),AGREEMENT_SIGNING_OTP_KEY:'b'.repeat(64),AGREEMENT_SIGNING_MAIL_KEY:'c'.repeat(64),AGREEMENT_SIGNING_MAIL_KEY_ID:'fixture-key',AGREEMENT_SIGNING_INVITE_KEY:'d'.repeat(64),AGREEMENT_SIGNING_FRONTEND_URL:'https://fixture.invalid/'};
const make=(id,email,name,phone,birth)=>({id,member_id:id,email,name,phone,birth,brand_name:'合成品牌'});
const persons={one:make(memberOne,'one@example.invalid','合成甲','0900000000','2000-01-01'),two:make(memberTwo,'two@example.invalid','合成乙','0900000010','2001-02-02'),partner:make('MEM_partner','partner@example.invalid','合成丙','0900000001','2002-03-03'),minor:make('MEM_minor','minor@example.invalid','合成未成年','0900000011','2011-01-01')};
const verifyMemberSessionToken=async(_env,t,token)=>{const x=persons[token];return t===T&&x?{email:x.email,payload:{member_id:x.id},member:x}:null;};
const issueMemberToken=async person=>Object.keys(persons).find(k=>persons[k].email===person.email);
const cfg=Object.fromEntries(kinds.map(k=>[k,{version:'rule-v1',displayName:k,rule:'合成說明\n\n【幻日祭活動規範合約｜261230】\n共同合成正式合約。',open:true,availableDates:days}]));
const settings={...cfg,readiness:{enabled:true,teamOnce:true,identity:true,receive:true,photoLinks:true,protectedProofs:true,nativeRegistration:true,dateAvailability:true},competitionPricing:{active:true,revision:V,solo:200,duo:400}};
try{
 await db.exec('alter table public.sessions add column dates_json jsonb');await q("update public.sessions set dates_json=$1 where id=$2",[days.map(date=>({date})),S]);await q('update public.coser_event_config set accepting=false where session_id=$1',[S]);await db.exec(readFileSync(path.resolve(here,'../coser_date_qa/migration.sql'),'utf8'));
 for(const x of Object.values(persons)){if([memberOne,memberTwo].includes(x.id))await q("update public.members set email=$1,name=$2,phone=$5 where tenant_id=$3 and member_id=$4",[x.email,x.name,T,x.id,x.phone]);else await q('insert into public.members values($1,$2,$3,$4,$5)',[T,x.id,x.email,x.phone,x.name]);}
 for(const k of kinds)await q('update public.coser_event_option set rule_text=$1 where tenant_id=$2 and session_id=$3 and kind=$4',[cfg[k].rule,T,S,k]);
 for(const n of ['private-proof.sql','adapter.sql','coser-receive.sql','invite.sql','invite-outbox.sql','mine.sql','roster.sql','coser-native-dates-signing.sql'])await db.exec(readFileSync(path.join(backend,n),'utf8'));
 await q('update public.coser_event_config set accepting=true where session_id=$1',[S]);
 const receive=createCanonicalCoserDateSigningReceive(env,{dbRpc,verifyMemberSessionToken,readPublicSettings:async()=>cfg});
 const base={fetch:async req=>{try{const u=new URL(req.url),action=u.searchParams.get('action'),p=req.method==='POST'?await req.json():Object.fromEntries(u.searchParams);
  if(action==='coserSettings')return Response.json(settings);
  if(action==='registerCoserEvent'){
   const owner=persons[p.memberToken];assert(owner);const ks=Object.keys(p.entries),entries=await stage(owner.id,p.requestId,ks),availability=Object.fromEntries(ks.map(k=>[k,p.entries[k].availability]));
   if(ks.includes('photographer'))await q("update public.coser_wire_staged_show set payload=jsonb_set(payload,'{availability}', $1) where request_id=$2 and kind='photographer'",[availability.photographer,p.requestId]);
   const reviewed={};for(const k of ks){if(k==='duo')reviewed[k]={players:p.entries[k].players};else if(k==='solo')reviewed[k]={privatePlayer:p.entries[k].players[0]};else reviewed[k]=p.entries[k];}
   const result=await receive({binding:{tenant:T,sessionId:S,memberId:owner.id,requestId:p.requestId,hmac:H,entries,priceRevision:p.priceRevision??null,nativeRegistration:true,nativeDateAvailability:availability},reviewed,memberToken:p.memberToken});
   if(result.ok)memberEntries.set(p.memberToken,result.registrations.map(r=>({receipt:result.receipt,kind:r.kind,status:'pending',registrationId:r.registrationId,availability:p.entries[r.kind].availability,agreementSigning:result.agreementSigning.filter(x=>x.registrationId===r.registrationId)})));
   return Response.json(result);
  }
  if(action==='coserMine')return Response.json({entries:memberEntries.get(p.memberToken)||[]});
  throw Error('unsupported local bridge');
 }catch(e){console.log('LOCAL_BRIDGE_FAILURE',e?.name);return Response.json({ok:false,code:'fixture'},{status:500});}}};
 const worker=wrapAgreementSigning(base,{dbRpc,verifyMemberSessionToken,loadFreshAdminAuthorization:async()=>({tenantId:T,email:'staff@example.invalid'}),_authAllowsSession:()=>true,assertStagingDatabase:async()=>true,assertSession:async(_e,t,s)=>t===T&&s===S,allowedOrigin:x=>x==='https://fixture.invalid',allowDocumentExport:()=>true,allowOnsiteRoster:()=>true,claimPartnerInvite:claimPartnerLink,deliverCode:async(_e,addr,code)=>{codes.push(code);return true;}});
 const call=async(action,p)=>{const res=await worker.fetch(new Request('https://fixture.invalid/?action='+action,{method:'POST',headers:{Origin:'https://fixture.invalid','Content-Type':'application/json'},body:JSON.stringify({action,tenant:T,sessionId:S,...p})}),env,{});return {status:res.status,raw:await res.json()};};
 const out=await runExactBrowserFixture({worker,env,token:'one',token2:'two',member:persons.one,member2:persons.two,member3:persons.partner,minor:persons.minor,minorToken:'minor',issueMemberToken,verifyMemberSessionToken,settings,deliveries,codes,call,scopes,proofs,indexPath:path.resolve(here,'../sig_rebase_canonical_qa/index.candidate.html')});console.log(JSON.stringify({...out,coverage:'actual-browser-to-candidate-canonical-SQL-and-signing-adapter; native preparation synthetic; not protected exact Worker'}));
}catch(e){console.log(JSON.stringify({passed:false,code:e.message,safe:e.safeBrowserDiagnostics}));process.exitCode=2;}finally{await db.close();}
