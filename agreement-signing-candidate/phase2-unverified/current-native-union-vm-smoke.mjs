// Private exact-active composition + synthetic native API smoke. No live writes or external network.
// Runtime mock is intentionally not a PostgreSQL proof; exact SQL has separate PGlite tests.
import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import vm from 'node:vm';import {webcrypto} from 'node:crypto';
import {sha256,patchActiveBundle} from './active-bundle-anchor.mjs';import {parse} from 'acorn';import {nativeRecipe} from './signing-overlay-recipe.mjs';import {fixFoodRegistrationId} from './food-id-compiled-fix.mjs';import {KNOWN_ACTIVE_SHA256,KNOWN_ACTIVE_VERSION} from './active-provenance.mjs';
const moduleFiles=new Set(['coser-native-dates-signing.mjs','active-native-compat.mjs','native-integration.mjs','native-link.mjs','worker-adapter.mjs','service.mjs','privacy-canonical.mjs','reviewed-active-runtime.mjs','strict-active-overlay.mjs','active-provenance.mjs','active-roster-compat.mjs','coser-roster-name.mjs','invite.mjs','invite-outbox.mjs','coser-receive-hook.mjs','coser-link.mjs','roster.mjs','coser-date-ops.mjs']);
const stageEnv={SUPABASE_URL:'https://fixture.invalid',SUPABASE_SERVICE_ROLE_KEY:'fixture-only',AUTH_SECRET:'fixture-auth-secret-only',JWT_SECRET:'fixture-jwt-secret-only',AGREEMENT_SIGNING_MODE:'isolated-staging',AGREEMENT_SIGNING_TEST_ONLY:true,AGREEMENT_SIGNING_STAGING_DB:'https://fixture.invalid',AGREEMENT_SIGNING_IDENTITY_KEY:'a'.repeat(64),AGREEMENT_SIGNING_OTP_KEY:'b'.repeat(64)};
const tenant='tuibile',sid='SES_5c1f464a6844423b9bc3',member={id:'fixture-member',member_id:'fixture-member',tenant_id:tenant,email:'signature-vendor@example.invalid',phone:'0900000000',name:'合成測試',brand_name:'合成測試'};
const session={id:sid,tenant_id:tenant,status:'報名中',type:'市集場次',name:'合成場次',agreement_required:true,agreement_title:'合成合約',agreement_content:'合成測試條款',agreement_version:'fixture-v1',need_review:true,fee:750,deposit:500,current_count:0,limit_count:100,dates_json:[],modules_json:{foodSafetyProof:true,registrationStallCategory:{enabled:true,options:['文創攤','餐車']}}};
const decodeFixture=s=>{let x=String(s??'');for(let i=0;i<2;i++){try{x=decodeURIComponent(x);}catch{break;}}return x;};
const field=(u,k)=>decodeFixture(u.searchParams.get(k)||'').replace(/^(?:eq|ilike)\./,'').replace(/^\"|\"$/g,'');
const syntheticMemberQuery=(u,m)=>field(u,'email')===m.email||field(u,'member_id')===m.member_id||decodeFixture(u.search).includes(m.email);
const clone=x=>JSON.parse(JSON.stringify(x));
const body=(x,status=200)=>Response.json(x,{status});
const stats={blockedExternal:0,unexpected:0,unexpectedLabels:[],commit:0,signingCommit:0,scopeRead:0,storage:0,foodRef:false,truckFields:false,photoRef:false,attachmentRollback:false,sessionReads:0,memberReads:0,memberReadMatch:0,memberReadTenantMatch:0,memberReadEmailMatch:0,registrationReads:0,foodPathProbe:[],planProbe:[],tokenVerified:false,canonicalProbe:false,challengeStart:0,challengeVerify:0,signatureProofs:0};
let stage='source-pin',lastResponse=null;
async function run(source,options,foodNarrow=false){
 assert.equal(sha256(source),KNOWN_ACTIVE_SHA256);assert.equal(options.beforeSha,KNOWN_ACTIVE_SHA256);assert.equal(options.activeVersion,KNOWN_ACTIVE_VERSION);assert.equal(options.reviewState,'read-only-inspect-only');
 stage=foodNarrow?'food-id-exact-narrow':'exact-compose';let built;
 if(foodNarrow){const fixed=fixFoodRegistrationId(source);const again=fixFoodRegistrationId(source);assert.equal(fixed.candidate,again.candidate);built={candidateSource:fixed.candidate,report:{afterSha:fixed.report.afterSha,replacementCount:1,preserved:[],retained:[],foodNarrow:fixed.report}};}
 else{const spec=nativeRecipe(source,options);built=patchActiveBundle(source,spec);const replay=patchActiveBundle(source,{...spec,afterSha:built.report.afterSha,requireReviewedOutput:true});assert.equal(replay.candidateSource,built.candidateSource);if(process.argv[4]==='full-union'){const candidateSource=readFileSync(process.argv[5],'utf8');assert.equal(sha256(candidateSource),process.argv[6]);built={candidateSource,report:{...built.report,afterSha:process.argv[6],replacementCount:30}};}}
 const rows=new Map(),scopes=new Map(),files=new Map(),pendingChallenges=new Map(),verifications=new Map(),proofs=new Map(),deliveredCodes=[];let reject=false;
 const fakeFetch=async(raw,opt={})=>{
  const u=new URL(typeof raw==='string'?raw:raw.url),m=opt.method||'GET';
  if(u.origin!=='https://fixture.invalid'){stats.blockedExternal++;throw Error('fixture network denied');}
  if(u.pathname.startsWith('/storage/v1/object/')){
   const key=u.pathname.slice('/storage/v1/object/'.length);
   if(m==='POST'){if(files.has(key))return body({error:'fixture conflict'},409);files.set(key,new Uint8Array(opt.body));stats.storage++;return body({Key:key});}
   if(m==='DELETE'){for(const x of JSON.parse(opt.body).prefixes)files.delete(key+'/'+x);return body([]);}
  }
  if(u.pathname.startsWith('/rest/v1/rpc/')){
   const fn=u.pathname.split('/').at(-1),p=JSON.parse(opt.body??'{}');
   if(fn==='commit_market_registration'||fn==='bl_agreement_candidate_commit_market'){
    stats.commit++;if(fn.startsWith('bl_agreement_'))stats.signingCommit++;
    const entries=p.p_entries;assert.ok(Array.isArray(entries)&&entries.length===1);const row=entries[0].row;
    assert.equal(row.tenant_id,tenant);assert.equal(row.session_id,sid);assert.equal(row.email,member.email);
    assert.equal(Number(row.total_amount??row.amount),1250);const f=row.custom_fields_json;
    stats.foodRef=Array.isArray(f)&&f.some(x=>x.key==='registrationFoodSafetyProof'&&x.kind==='private_food_safety_proof_v1');
    stats.truckFields=Array.isArray(f)&&f.some(x=>x.key==='fengleTruckLengthCm'&&String(x.value)==='500')&&f.some(x=>x.key==='fengleTruckWidthCm'&&String(x.value)==='200');
    stats.photoRef=Array.isArray(f)&&f.some(x=>x.key==='stallDisplayPhoto'&&x.label==='餐車實際照片');
    if(fn.startsWith('bl_agreement_')){assert.equal(p.p_signing_plans.length,1);const plan=p.p_signing_plans[0];
     assert.equal(plan.registrationId,row.id);assert.equal(plan.expectedEmail,member.email);assert.equal(plan.agreement.content,session.agreement_content);assert.equal(plan.agreement.version,session.agreement_version);assert.ok(plan.agreement.privacyDisclosure?.content);
     if(!reject)scopes.set(row.id,{...plan,role:'registrant',enabled:true,isEligibleNewRegistration:true});
    }
    if(reject)return body({ok:false,error:'synthetic commit reject'});
    rows.set(row.id,row);return body({ok:true,replayed:false});
   }
   if(fn==='bl_agreement_candidate_scope'){stats.scopeRead++;const q=scopes.get(p.r);return body(q&&q.tenant===p.t&&q.signerId===p.a&&q.role===p.k?q:null);}
   if(fn==='bl_agreement_candidate_verification')return body(verifications.get(p.s)??null);
   if(fn==='bl_agreement_candidate_find')return body(proofs.get(p.s)??null);
   if(fn==='bl_agreement_candidate_challenge_start'){stats.challengeStart++;pendingChallenges.set(p.s,clone(p));return body(true);}
   if(fn==='bl_agreement_candidate_challenge_verify'){stats.challengeVerify++;const old=pendingChallenges.get(p.s);if(!old||['a','r','c','h'].some(k=>old[k]!==p[k]))return body(false);
    verifications.set(p.s,{id:p.c,purpose:'agreement-signing',scopeId:p.s,actorId:p.a,revision:p.r,verifiedAt:new Date(Date.now()-1000).toISOString(),expiresAt:new Date(Date.now()+120000).toISOString()});return body(true);}
   if(fn==='bl_agreement_candidate_commit'){const proof=p.p,check=verifications.get(proof.scopeId);assert.ok(check&&check.id===proof.verificationId);if(proofs.has(proof.scopeId))return body({status:'conflict'});proofs.set(proof.scopeId,clone(proof));stats.signatureProofs++;return body({status:'inserted',proof});}
   stats.unexpected++;stats.unexpectedLabels.push('rpc:'+(/^[A-Za-z0-9_]{1,70}$/.test(fn)?fn:'unknown'));throw Error('unknown fixture rpc');
  }
  if(u.pathname.startsWith('/rest/v1/')){
   const t=u.pathname.split('/').at(-1);
   if(t==='sessions'&&m==='GET'){stats.sessionReads++;return body(field(u,'id')===sid&&field(u,'tenant_id')===tenant?[session]:[]);}
   if(t==='members'&&m==='GET'){stats.memberReads++;const tm=field(u,'tenant_id')===tenant,em=syntheticMemberQuery(u,member);stats.memberReadTenantMatch+=Number(tm);stats.memberReadEmailMatch+=Number(em);stats.memberReadMatch+=Number(tm&&em);return body(tm&&em?[member]:[]);}
   if(t==='registrations'&&m==='GET'){stats.registrationReads++;const id=field(u,'id');if(id)return body(rows.has(id)?[rows.get(id)]:[]);return body([...rows.values()].filter(r=>(!field(u,'email')||r.email===field(u,'email'))&&(!field(u,'session_id')||r.session_id===field(u,'session_id'))));}
   if(m==='GET'&&['tenant_settings','tenants','events','tenant_agreement_templates','registration_items','invoices','payment_settings','session_modules','staff','staff_session_permissions','activity_credit_ledger','registration_day_ops','email_templates'].includes(t))return body([]);
   // No hidden writes; finalizer writes are confined to mock only, never sent.
   if(m!=='GET'&&['members','registrations','activity_logs','email_logs','system_error_logs','notifications','audit_logs','error_logs'].includes(t))return body([]);
  }
  stats.unexpected++;const leaf=u.pathname.split('/').at(-1);stats.unexpectedLabels.push('endpoint:'+(/^[A-Za-z0-9_]{1,70}$/.test(leaf)?leaf:'unknown'));throw Error('unknown fixture endpoint');
 };
 const sandbox={__BL_FOOD_PATH_PROBE__:stats.foodPathProbe,__BL_PLAN_PROBE__:stats.planProbe,__BL_FIXTURE_CODES__:deliveredCodes,URL,URLSearchParams,Request,Response,Headers,TextEncoder,TextDecoder,AbortController,AbortSignal,Blob,FormData,crypto:webcrypto,atob,btoa,structuredClone,setTimeout,clearTimeout,console:{log(){},warn(){},error(){},debug(){}},fetch:fakeFetch};
 for(const k of ['Event','EventTarget','DOMException','File','ReadableStream','WritableStream','TransformStream','CompressionStream','DecompressionStream','performance','queueMicrotask','URLPattern'])if(globalThis[k]!==undefined)sandbox[k]=globalThis[k];
 const context=vm.createContext(sandbox,{codeGeneration:{strings:false,wasm:false}});vm.runInContext('globalThis.self=globalThis',context);
 const modules=new Map();
 // Fingerprint is verified by deterministic exact composition above. Policy is synthetic only.
 const buildSource='export const BL_REVIEWED_BUILD={beforeSha:'+JSON.stringify(KNOWN_ACTIVE_SHA256)+',activeVersion:'+JSON.stringify(KNOWN_ACTIVE_VERSION)+',candidateSha:'+JSON.stringify(built.report.afterSha)+',reviewedCandidateSha:'+JSON.stringify(built.report.afterSha)+',reviewedNativeOnly:true,policy:{allowedOrigin:o=>o==="https://fixture.invalid",assertStagingDatabase:async e=>e.SUPABASE_URL==="https://fixture.invalid",syntheticDelivery:true,deliverCode:async(_e,_address,code)=>{globalThis.__BL_FIXTURE_CODES__.push(code);return true;}}};';
 const getModule=(name,content)=>{if(modules.has(name))return modules.get(name);let m=new vm.SourceTextModule(content,{context,identifier:name,importModuleDynamically:()=>{throw Error('fixture imports denied')}});modules.set(name,m);return m;};
 const linker=async(specifier)=>{if(specifier==='./reviewed-build.mjs')return getModule('reviewed-build.mjs',buildSource);
  if(!specifier.startsWith('./')||!moduleFiles.has(specifier.slice(2)))throw Error('fixture module denied');
  const n=specifier.slice(2);let code=readFileSync(new URL('./'+n,import.meta.url),'utf8');
  // Private instrumentation records safe plan reason only (no row, account, agreement or signature data).
  if(n==='active-native-compat.mjs'){const anchor='export async function planAtomicNativeSigning(';assert.equal(code.split(anchor).length,2);code=code.replace(anchor,'async function __blPlanInternal(')+ '\nexport async function planAtomicNativeSigning(...args){const r=await __blPlanInternal(...args);globalThis.__BL_PLAN_PROBE__.push({enabled:r?.enabled===true,reason:typeof r?.error==="string"&&/^signing-[a-z-]+$/.test(r.error)?r.error:null});return r;}';}
  return getModule(n,code);
 };
 stage='candidate-vm-link';
 // The exact composition SHA is computed before fixture-only observation. No actual output file.
 const ast=parse(built.candidateSource,{ecmaVersion:'latest',sourceType:'module'});
 const probes=ast.body.filter(n=>n.type==='FunctionDeclaration'&&n.id?.name==='foodSafetyFilePath');
 assert.equal(probes.length,1);const p=probes[0];assert.equal(p.params.length,4);assert.ok(p.params.every(x=>x.type==='Identifier'));const [t,sidArg,idArg,ext]=p.params.map(x=>x.name);
 const probeText=`globalThis.__BL_FOOD_PATH_PROBE__.push({tenantMatch:${t}==='tuibile',sessionMatch:${sidArg}==='SES_5c1f464a6844423b9bc3',idType:typeof ${idArg},idValid:typeof ${idArg}==='string'&&/^[A-Za-z0-9_-]{1,120}$/.test(${idArg}),extValid:['jpg','png','pdf'].includes(${ext})});`;
 const offset=p.body.start+1,observed=built.candidateSource.slice(0,offset)+probeText+built.candidateSource.slice(offset);
 const m=getModule('exact-private-candidate',observed+'\nexport {issueMemberToken,verifyMemberSessionToken,hGetSessionAgreement,verifyAdminJwt,verifyMemberIdentitySignature,memberIdentitySignature};');
 await m.link(linker);stage='candidate-vm-evaluate';await m.evaluate({timeout:2500});
 const {default:worker,issueMemberToken,verifyMemberSessionToken,hGetSessionAgreement,verifyAdminJwt,verifyMemberIdentitySignature,memberIdentitySignature}=m.namespace;assert.equal(typeof worker.fetch,'function');assert.equal(typeof issueMemberToken,'function');
 stage='native-token';const activeEnv=foodNarrow?{...stageEnv,AGREEMENT_SIGNING_MODE:'off'}:stageEnv;const token=await issueMemberToken(member,tenant,activeEnv);assert.ok(token);const verifiedToken=await verifyMemberSessionToken(activeEnv,tenant,token);stats.tokenVerified=verifiedToken?.email===member.email;const payload=await verifyAdminJwt(token,activeEnv);stats.authProbe={jwt:!!payload,tenant:payload?.tenant_id===tenant,memberType:payload?.type==='member',issuer:payload?.iss==='2BL-V8',identitySigMatch:payload?.identity_sig===await memberIdentitySignature(member,tenant,activeEnv),sigVerify:await verifyMemberIdentitySignature(payload?.identity_sig,member,tenant,activeEnv)};const directCanonical=(await (await hGetSessionAgreement(activeEnv,{_tenantId:tenant,id:sid})).json());const dc=directCanonical?.data??directCanonical;stats.canonicalProbe=dc?.version===session.agreement_version&&dc?.content===session.agreement_content;
 const pdf=Buffer.from('%PDF-1.7\nsynthetic certificate\n%%EOF'),jpeg=Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAIAAwDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDxyiiiv3E8w//Z','base64');
 const input={sessionId:sid,tenant,email:member.email,phone:member.phone,name:member.name,brand:member.brand_name,sellCat:'餐車',sellItem:'合成餐車食品',sellItems:'合成餐車食品',products:'合成餐車食品',productText:'合成餐車食品',stallCount:1,selectedDates:[],invoiceType:'不需要',needInvoice:false,customFields:[],equip:{},addonQty:{},participantsJson:{adultCount:1,childCount:0,childAges:[]},memberToken:token,agreementViewed:true,agreementAccepted:true,agreementVersion:session.agreement_version,registrationStallCategories:{[sid]:'餐車'},registrationStallDetails:{[sid]:{fengleTruckLengthCm:'500',fengleTruckWidthCm:'200',fengleTruckOpenSpace:'600 × 300'}},stallDisplayPhoto:{category:'cart',image:'data:image/jpeg;base64,'+jpeg.toString('base64')},foodSafetyProof:{declared:'yes',data:'data:application/pdf;base64,'+pdf.toString('base64')}};
 const pending=[];const ctx={waitUntil:p=>pending.push(p),passThroughOnException(){}};
 const call=async(action,p,env=activeEnv,newRoute=false)=>{const req=new Request(newRoute?'https://fixture.invalid/?action='+action:'https://fixture.invalid/?_t=1',{method:'POST',headers:{origin:newRoute?'https://fixture.invalid':'https://2b-love.com','content-type':'application/json'},body:JSON.stringify({action,...p})});const r=await worker.fetch(req,env,ctx);let j=await r.json();const v=j?.data??j;const e=typeof v?.error==='string'?v.error:'';const labels=[[/食品安全證明/,'food-proof'],[/車體長度/,'truck-dimensions'],[/餐車實際完整照片/,'truck-photo'],[/合約已更新|身分無法確認/,'signing-preparation'],[/報名合約|同意報名/,'agreement'],[/找不到場次|活動/,'session'],[/手機/,'phone'],[/Email/,'email'],[/名額/,'capacity'],[/權限|登入/,'auth'],[/已報名/,'duplicate'],[/商品|產品|販售|販賣|品項/,'products'],[/攤位|類別|類型/,'stall-category'],[/照片|圖片|圖檔|陳列/,'photo'],[/品牌|名稱|姓名/,'identity-fields'],[/驗證|登入|會員/,'member-verification'],[/資料|欄位|必填/,'required-data'],[/報名/,'registration'],[/付款|繳費/,'payment']];lastResponse={action,status:r.status,ok:v?.ok===true,errorCategory:labels.find(([p])=>p.test(e))?.[1]??(e?'other':null),errorHash:e?sha256(e):null,code:['unavailable','invalid-request','not-authorized','forbidden','not-found'].includes(v?.code)?v.code:null};return {status:r.status,body:v};};
 stage='native-invalid-food';let invalid=await call('register',{...input,foodSafetyProof:undefined});assert.equal(stats.commit,0);assert.equal(stats.storage,0);assert.ok(invalid.body?.error||invalid.body?.ok===false);
 if(!foodNarrow){stage='native-stale-version';let stale=await call('register',{...input,agreementVersion:'stale'});assert.equal(stats.commit,0);assert.equal(stats.storage,0);assert.ok(stale.body?.error||stale.body?.ok===false);}
 stage='native-actual-register';const accepted=await call('register',input);assert.equal(accepted.body.ok,true);assert.equal(stats.signingCommit,foodNarrow?0:1);assert.ok(stats.foodRef&&stats.truckFields&&stats.photoRef);assert.equal(files.size,2);if(!foodNarrow)assert.ok(accepted.body.agreementSigning?.agreementSigningAvailable===true||accepted.body.agreementSigningAvailable===true);
 const registrationId=accepted.body.id;assert.ok(rows.has(registrationId));if(foodNarrow){assert.equal(scopes.size,0);assert.ok(stats.foodPathProbe.every(p=>p.idType==='string'&&p.idValid===true));await Promise.allSettled(pending);return {candidateSha:built.report.afterSha,replacementCount:1,foodNarrow:built.report.foodNarrow,stats,passed:true,coverage:'actual-default-native-food-attachment-with-synthetic-rpc-storage-mock'};}assert.ok(scopes.has(registrationId));
 stage='native-actual-signing-read';const read=await call('agreementSigningRead',{tenant,registrationId,role:'registrant',memberToken:token},stageEnv,true);assert.equal(read.body.ok,true);assert.equal(read.body.agreement.content,session.agreement_content);assert.equal(read.body.agreement.version,session.agreement_version);
 stage='native-wrong-actor';const denied=await call('agreementSigningRead',{tenant,registrationId,role:'duo-2',memberToken:token},stageEnv,true);assert.equal(denied.body.ok,false);
 stage='native-actual-otp';const q={tenant,registrationId,role:'registrant',memberToken:token,revision:read.body.agreement.revision};const start=await call('agreementSigningChallengeStart',q,stageEnv,true);assert.equal(start.body.ok,true);assert.equal(deliveredCodes.length,1);const verify=await call('agreementSigningChallengeVerify',{...q,challengeId:start.body.challengeId,code:deliveredCodes[0]},stageEnv,true);assert.equal(verify.body.ok,true);
 stage='native-actual-signature';const signing={...q,requestId:webcrypto.randomUUID(),mode:'electronic',consentElectronic:true,signature:{width:600,height:200,strokes:[[[20,90],[40,42],[70,70],[84,33],[101,60]]]}};const signed=await call('agreementSigningSubmit',signing,stageEnv,true);assert.equal(signed.body.state,'signed');assert.equal((await call('agreementSigningSubmit',signing,stageEnv,true)).body.state,'signed');assert.equal(stats.signatureProofs,1);assert.equal((await call('agreementSigningRead',q,stageEnv,true)).body.state,'signed');
 await Promise.allSettled(pending);
 return {candidateSha:built.report.afterSha,replacementCount:built.report.replacementCount,protectedOwners:built.report.preserved.length,retainedAnchors:built.report.retained.length,stats,passed:true,coverage:'actual-default-native-registration-OTP-sign-read-mock'};
}
try{
 const source=readFileSync(process.argv[2],'utf8'),options=JSON.parse(readFileSync(process.argv[3],'utf8'));
 const result=await run(source,options,process.argv[4]==='food-narrow');console.log(JSON.stringify(result));
}catch(e){console.log(JSON.stringify({passed:false,stage,stats,lastResponse,errorType:['Error','AssertionError','ReferenceError','TypeError','SyntaxError'].includes(e?.name)?e.name:'Other'}));process.exitCode=2;}
