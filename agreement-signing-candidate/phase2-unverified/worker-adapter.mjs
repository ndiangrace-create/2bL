import {createAgreementSigningService} from './service.mjs';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ID=/^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/;
const ROLE=new Set(['registrant','solo','duo-1','duo-2','guardian','talent','debut','photographer']);
const A=new Set(['agreementSigningRead','agreementSigningSubmit','agreementSigningChallengeStart','agreementSigningChallengeVerify','agreementSigningAdminAvailability','agreementSigningAdminExport','agreementSigningOnsiteRoster','agreementSigningInviteClaim','agreementSigningMine','agreementSigningCoserDateList','agreementSigningCoserDateAssign','agreementSigningCoserDateArrival']);
const fail=code=>({ok:false,code});
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
async function hmac(raw, parts){
 if(typeof raw!=='string'||!(/^[0-9a-f]{64}$/i.test(raw)))throw Error('signing key not configured');
 const key=await crypto.subtle.importKey('raw',Uint8Array.from(raw.match(/../g),x=>parseInt(x,16)),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(JSON.stringify(parts))));
}
export async function agreementSignerId(key,tenant,account,kind='member'){
 const bytes=(await hmac(key,['2BL-signing-signer/v1',tenant,kind,account.trim().normalize('NFKC').toLowerCase()])).slice(0,16);
 bytes[6]=(bytes[6]&15)|128;bytes[8]=(bytes[8]&63)|128;
 const s=hex(bytes);return s.slice(0,8)+'-'+s.slice(8,12)+'-'+s.slice(12,16)+'-'+s.slice(16,20)+'-'+s.slice(20);
}
const otp=()=>{let u;do{u=crypto.getRandomValues(new Uint32Array(1))[0];}while(u>=4294000000);return String(u%1000000).padStart(6,'0');};
async function boundedJson(req){
 if(!req.body)return null;const reader=req.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let size=0,s='';
 try{for(;;){const x=await reader.read();if(x.done)break;size+=x.value.length;if(size>130000){await reader.cancel();return null;}s+=decoder.decode(x.value,{stream:true});}s+=decoder.decode();const p=JSON.parse(s);return p&&typeof p==='object'&&!Array.isArray(p)?p:null;}catch{return null;}
}
/*
 * Explicit candidate staged wrapper: NEVER enable against production URL. All access
 * policy adapters are injected and separately tested for actual deployed native /
 * Coser sources. Missing scope seeding and roster adapters leave those paths closed.
 * The production allowlist is deliberately absent; removal of staging guard needs review.
 */
export function wrapAgreementSigning(base,{dbRpc,verifyMemberSessionToken,loadFreshAdminAuthorization,_authAllowsSession,
  assertStagingDatabase,assertSession,allowDocumentExport,allowOnsiteRoster,loadDateRoster,deliverCode,allowedOrigin,claimPartnerInvite,allowCoserDateManage,allowCoserDateArrival}){
 return {...base,async fetch(req,env,ctx){
  const action=new URL(req.url).searchParams.get('action');
  if(!A.has(action))return base.fetch(req,env,ctx);
  const origin=req.headers.get('origin');
  if(typeof allowedOrigin!=='function'||!origin||!allowedOrigin(origin,env))return json(fail('unavailable'),403);
  const cors=(data,status=200)=>{const response=json(data,status);response.headers.set('Access-Control-Allow-Origin',origin);response.headers.set('Vary','Origin');return response;};
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type','Cache-Control':'no-store','Vary':'Origin'}});
  if(req.method!=='POST'||!req.headers.get('content-type')?.startsWith('application/json'))return cors(fail('method-not-allowed'),405);
  if(env.AGREEMENT_SIGNING_MODE!=='isolated-staging'||typeof assertStagingDatabase!=='function'||
    !await assertStagingDatabase(env)||!env.AGREEMENT_SIGNING_IDENTITY_KEY||!env.AGREEMENT_SIGNING_OTP_KEY)
    return cors(fail('unavailable'),503);
  const p=await boundedJson(req);
  if(!p||(p.action!==undefined&&p.action!==action)||typeof p.tenant!=='string'||!ID.test(p.tenant))return cors(fail('invalid-request'),400);
  const rpc=(name,args)=>dbRpc(env,'bl_agreement_candidate_'+name,args);
  const canVerify=typeof deliverCode==='function';
  async function member(q){
    if(typeof q.memberToken!=='string'||!q.memberToken||!ID.test(q.registrationId??''))return null;
    const role=q.role??'registrant';if(!ROLE.has(role))return null;
    const auth=await verifyMemberSessionToken(env,q.tenant,q.memberToken);
    if(!auth?.email||!auth.member||typeof auth.email!=='string')return null;
    const actor={id:await agreementSignerId(env.AGREEMENT_SIGNING_IDENTITY_KEY,q.tenant,auth.email)};
    const scope=await rpc('scope',{t:q.tenant,r:q.registrationId,k:role,a:actor.id});
    if(!scope?.enabled||scope.signerId!==actor.id||scope.tenant!==q.tenant||scope.registrationId!==q.registrationId||scope.role!==role||
      typeof assertSession!=='function'||!await assertSession(env,q.tenant,scope.sessionId))return null;
    const verification=await rpc('verification',{s:scope.id,a:actor.id,r:scope.agreement.revision});
    return {scope,actor,verification,verifiedDeliveryAddress:auth.email};
  }
  async function staff(q,kind){
    if(!ID.test(q.sessionId??'')||typeof q.email!=='string'||typeof q.token!=='string'||
      typeof assertSession!=='function')return null;
    const auth=await loadFreshAdminAuthorization(env,q.email,q.token,q.tenant);
    if(!auth||auth.tenantId!==q.tenant||!_authAllowsSession(auth,q.sessionId)||!await assertSession(env,q.tenant,q.sessionId))return null;
    const gate=kind==='document'?allowDocumentExport:kind==='roster'?allowOnsiteRoster:kind==='date-manage'?allowCoserDateManage:allowCoserDateArrival;
    if(typeof gate!=='function'||!await gate(env,auth,q.sessionId,q.activityDate))return null;
    const actorId=await agreementSignerId(env.AGREEMENT_SIGNING_IDENTITY_KEY,q.tenant,auth.email,'staff');
    return {actorId,tenant:q.tenant,sessionId:q.sessionId,activityDate:q.activityDate,
      canExportSignedAgreements:kind==='document',canPrintOnsiteRoster:kind==='roster'};
  }
  const store={find:s=>rpc('find',{s}),commit:p=>rpc('commit',{p}),
    pageExport:o=>rpc('export',{p_tenant:o.tenant,p_session_id:o.sessionId,p_actor:o.actorId,p_limit:o.limit,p_cursor:o.cursor,p_proof_ids:o.proofIds}),
    ...(typeof loadDateRoster==='function'?{pageRoster:o=>loadDateRoster(env,{...o,staffRequest:{email:p.email,token:p.token}})}:{})};
  const service=createAgreementSigningService({resolveMemberScope:member,resolveAdminScope:q=>staff(q,'document'),resolveRosterScope:q=>staff(q,'roster'),store});
  try{
   let out;
   if(action==='agreementSigningRead'){
    out=await service.read(p);
    if(out.ok)out.verificationAvailable=canVerify&&out.electronicAllowed!==false;
   }else if(action==='agreementSigningSubmit')out=await service.submit(p);
   else if(action==='agreementSigningAdminAvailability'){
    const [doc,roster,dateManage,dateArrival]=await Promise.all([staff(p,'document'),staff(p,'roster'),staff(p,'date-manage'),staff(p,'date-arrival')]);
    out={ok:true,agreementSigningAdminExportAvailable:!!doc,agreementSigningRosterAvailable:!!roster&&typeof loadDateRoster==='function',
     ...(typeof allowCoserDateManage==='function'?{agreementSigningCoserDateManageAvailable:!!dateManage}:{}),
     ...(typeof allowCoserDateArrival==='function'?{agreementSigningCoserDateArrivalAvailable:!!dateArrival}:{})};
   }else if(action==='agreementSigningAdminExport')out=await service.adminExport(p);
   else if(action==='agreementSigningOnsiteRoster')out=await service.onsiteRoster(p);
   else if(['agreementSigningCoserDateList','agreementSigningCoserDateAssign','agreementSigningCoserDateArrival'].includes(action)){
    const arrival=action==='agreementSigningCoserDateArrival';
    const auth=await staff(p,arrival?'date-arrival':'date-manage');if(!auth)return cors(fail('unavailable'),403);
    const kinds=['solo','duo','talent','debut','photographer'];
    const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&!Number.isNaN(Date.parse(x))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
    const dateList=x=>Array.isArray(x)&&x.length<=31&&x.every(date)&&new Set(x).size===x.length;
    const t=p.tenant,s=p.sessionId,a=auth.actorId;
    if(action==='agreementSigningCoserDateList'){
      const cursor=p.cursor??0,limit=p.limit??100;if(!Number.isInteger(cursor)||cursor<0||!Number.isInteger(limit)||limit<1||limit>100)return cors(fail('invalid-request'),400);
      const result=await rpc('coser_date_list',{t,s,p_after:cursor,p_limit:limit});
      if(!result?.ok||!Array.isArray(result.records)||result.records.length>limit||!Number.isInteger(result.dateUnconfirmedCount)||result.dateUnconfirmedCount<0||
       (result.nextCursor!=null&&(!Number.isInteger(result.nextCursor)||result.nextCursor<=cursor))||
       result.records.some(x=>!UUID.test(x.receipt??'')||!kinds.includes(x.kind)||typeof x.registrationNumber!=='string'||!/^\d{1,10}$/.test(x.registrationNumber)||(x.revision!=null&&!UUID.test(x.revision))||
        !dateList(x.allowedDates)||!dateList(x.declaredDates)||!dateList(x.assignedDates)||!['日期未確認','日期需重新確認','已確認'].includes(x.dateState)))return cors(fail('temporarily-unavailable'),503);
      out={ok:true,dateUnconfirmedCount:result.dateUnconfirmedCount,nextCursor:result.nextCursor??null,records:result.records.map(x=>({receipt:x.receipt,kind:x.kind,registrationNumber:x.registrationNumber,revision:x.revision??null,allowedDates:x.allowedDates,declaredDates:x.declaredDates,assignedDates:x.assignedDates,dateState:x.dateState}))};
    }else{
     if(!UUID.test(p.receipt??'')||!kinds.includes(p.kind))return cors(fail('invalid-request'),400);
     if(arrival){
      if(!date(p.activityDate)||typeof p.checked!=='boolean'||(p.kind==='duo'?!['duo-1','duo-2'].includes(p.role):p.role!==p.kind))return cors(fail('invalid-request'),400);
      const r=await rpc('coser_day_arrival',{t,s,r:p.receipt,k:p.kind,d:p.activityDate,person_role:p.role,checked:p.checked,a});
      out=r?.ok===true&&typeof r.checkedIn==='boolean'?{ok:true,checkedIn:r.checkedIn,...(r.replayed===true?{replayed:true}:{})}:fail(typeof r?.code==='string'?r.code:'temporarily-unavailable');
     }else{
      if(!dateList(p.dates)||(p.expectedRevision!=null&&!UUID.test(p.expectedRevision)))return cors(fail('invalid-request'),400);
      const r=await rpc('coser_date_assign',{t,s,r:p.receipt,k:p.kind,dates:p.dates,expected:p.expectedRevision??null,a});
      out=r?.ok===true&&UUID.test(r.revision??'')&&dateList(r.dates)?{ok:true,revision:r.revision,dates:r.dates,...(r.replayed===true?{replayed:true}:{})}:fail(typeof r?.code==='string'?r.code:'temporarily-unavailable');
     }
    }
   }
   else if(action==='agreementSigningMine'){
    if(typeof p.memberToken!=='string'||!p.memberToken||!ID.test(p.sessionId??'')||typeof assertSession!=='function'||!await assertSession(env,p.tenant,p.sessionId))return cors(fail('unavailable'),403);
    const auth=await verifyMemberSessionToken(env,p.tenant,p.memberToken);
    if(!auth?.member||typeof auth.email!=='string'||!auth.email)return cors(fail('unavailable'),403);
    const actor=await agreementSignerId(env.AGREEMENT_SIGNING_IDENTITY_KEY,p.tenant,auth.email);
    const mine=await rpc('mine',{t:p.tenant,s:p.sessionId,a:actor});
    if(!mine||typeof mine.complete!=='boolean'||!Array.isArray(mine.records)||mine.records.length>100||
      mine.records.some(r=>!ID.test(r.registrationId??'')||r.agreementSigningAvailable!==true||!ROLE.has(r.agreementSigningRole)||!['signed','paper','unsigned'].includes(r.agreementSigningState)))return cors(fail('temporarily-unavailable'),503);
    out={ok:true,complete:mine.complete,records:mine.records.map(r=>({registrationId:r.registrationId,agreementSigningAvailable:true,agreementSigningRole:r.agreementSigningRole,agreementSigningState:r.agreementSigningState,electronicAllowed:r.electronicAllowed!==false,requiresGuardian:r.requiresGuardian===true,paperRequiredReason:['guardian','identity-unverified','shared-contact'].includes(r.paperRequiredReason)?r.paperRequiredReason:null}))};
   }else if(action==='agreementSigningInviteClaim'){
    if(typeof claimPartnerInvite!=='function')return cors(fail('unavailable'),503);
    const d=await claimPartnerInvite(env,p,{verifyMemberSessionToken,dbRpc});
    if(!d||d.agreementSigningAvailable!==true||!ID.test(d.registrationId??'')||!['duo-1','duo-2','talent','debut','photographer'].includes(d.agreementSigningRole))return cors(fail('unavailable'),403);
    out={ok:true,registrationId:d.registrationId,agreementSigningAvailable:true,agreementSigningRole:d.agreementSigningRole,electronicAllowed:d.electronicAllowed!==false,requiresGuardian:d.requiresGuardian===true,paperRequiredReason:d.paperRequiredReason??null};
   }
   else {
    if(!canVerify)return cors(fail('unavailable'),503);
    const auth=await member(p);if(!auth||p.revision!==auth.scope.agreement.revision)return cors(fail('unavailable'),403);
    const {scope,actor}=auth;
    if(scope.electronicAllowed===false||scope.paperRequiredReason)return cors(fail('paper-required'),403);
    const c=action==='agreementSigningChallengeStart'?crypto.randomUUID():p.challengeId;
    const code=action==='agreementSigningChallengeStart'?otp():p.code;
    if(!UUID.test(c??'')||typeof code!=='string'||!/^\d{6}$/.test(code))return cors(fail('invalid-request'),400);
    const h=hex(await hmac(env.AGREEMENT_SIGNING_OTP_KEY,['2BL-signing-otp/v1',scope.id,actor.id,p.revision,c,code]));
    const args={s:scope.id,a:actor.id,r:p.revision,c,h};
    if(action==='agreementSigningChallengeStart'){
      if(await rpc('challenge_start',args)!==true)return cors(fail('temporarily-unavailable'),429);
      // Scope binding and opaque challenge ID; do not return contact address, OTP or provider payload.
      if(await deliverCode(env,auth.verifiedDeliveryAddress,code,{expiresMinutes:5})!==true)return cors(fail('temporarily-unavailable'),503);
      out={ok:true,challengeId:c};
    }else {
      if(await rpc('challenge_verify',args)!==true)return cors(fail('verification-required'),403);
      out={ok:true,verificationId:c};
    }
   }
   return cors(out);
  }catch{return cors(fail('temporarily-unavailable'),503);}
 }};
}
