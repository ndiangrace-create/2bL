// 2BL agreement-signing domain, candidate only. This module has no production routes.
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ID=/^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/;
const HEX=/^[a-f0-9]{64}$/;
const DIGEST_VERSION='2bl-agreement-proof/v1',CAPACITY_DIGEST_VERSION='2bl-agreement-proof/v2';
export const CAPACITY_DECLARATION=Object.freeze({version:'capacity-v1-20261231',text:'本人已滿18歲，或具有合法代表／簽署權限，並由本人完成本次簽署。'});
export const capacityConfirmed=p=>p?.capacityDeclaration===true&&p.capacityDeclarationVersion===CAPACITY_DECLARATION.version;
const PURPOSE='agreement-signing';
const ROLES=new Set(['registrant','solo','duo-1','duo-2','guardian','talent','debut','photographer']);
export const CONSENT_TEXT='我已閱讀本版本合約並同意以電子方式簽署。我的手寫簽名將與本次合約版本、簽署時間及身分核對紀錄一併保存。';
const err=(code)=>({ok:false,code});
const text=(str,max)=>typeof str==='string' && str.trim().length>0 && str.length<=max;
const isId=s=>typeof s==='string'&&ID.test(s);
const isUuid=s=>typeof s==='string'&&UUID.test(s);
const safeRole=s=>typeof s==='string'&&ROLES.has(s);
const hex=s=>typeof s==='string'&&HEX.test(s);
const iso=(s)=>typeof s==='string'&&s.length<=30&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s;
const digest=async (data)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(data))))).map(x=>x.toString(16).padStart(2,'0')).join('');
export async function agreementRevision({title,content,version,privacyDisclosure}) {
  if(!text(title,300)||!text(content,30000)||!text(version,180)||!privacyDisclosure||
     !text(privacyDisclosure.title,300)||!text(privacyDisclosure.content,20000)||!text(privacyDisclosure.version,180))return null;
  return digest(['2bl-agreement-document/v1',title,content,version,
    privacyDisclosure.title,privacyDisclosure.content,privacyDisclosure.version]);
}
const publicAgreement=({title,content,version,revision,privacyDisclosure})=>({title,content,version,revision,
  privacyDisclosure:{title:privacyDisclosure.title,content:privacyDisclosure.content,version:privacyDisclosure.version}});
async function evidenceDigest(proof) {
  return digest([Object.hasOwn(proof,'capacityDeclaration')?CAPACITY_DIGEST_VERSION:DIGEST_VERSION,proof.id,proof.scopeId,proof.tenant,proof.sessionId,proof.registrationId,
    proof.role,proof.signerId,proof.signer.label,proof.agreement.title,proof.agreement.content,proof.agreement.version,
    proof.agreement.revision,proof.agreement.privacyDisclosure.title,proof.agreement.privacyDisclosure.content,
    proof.agreement.privacyDisclosure.version,proof.createdAt,proof.mode,proof.consentElectronic,proof.consentText,Object.hasOwn(proof,'capacityDeclaration')&&proof.signature?[proof.signature.width,proof.signature.height,proof.signature.strokes]:proof.signature,proof.verificationId,...(Object.hasOwn(proof,'capacityDeclaration')?[proof.capacityDeclaration?[proof.capacityDeclaration.version,proof.capacityDeclaration.text,proof.capacityDeclaration.declaredAt,proof.capacityDeclaration.basis]:null]:[])]);
}
export function validateSignature(signature) {
  if(!signature || signature.width!==600 || signature.height!==200 ||
     !Array.isArray(signature.strokes) || signature.strokes.length<1 || signature.strokes.length>64) return null;
  let points=0, minX=600, maxX=0, minY=200, maxY=0, distance=0;
  const strokes=[];
  for(const stroke of signature.strokes) {
    if(!Array.isArray(stroke)||stroke.length<1||stroke.length>4096||points+stroke.length>4096) return null;
    points+=stroke.length;
    const normalized=[];
    let prev=null;
    for (const p of stroke) {
      if(!Array.isArray(p)||p.length!==2||!Number.isFinite(p[0])||!Number.isFinite(p[1])||p[0]<0||p[0]>600||p[1]<0||p[1]>200) return null;
      const pair=[Math.round(p[0]*10)/10,Math.round(p[1]*10)/10];
      minX=Math.min(minX,pair[0]);maxX=Math.max(maxX,pair[0]);minY=Math.min(minY,pair[1]);maxY=Math.max(maxY,pair[1]);
      if(prev)distance+=Math.hypot(pair[0]-prev[0],pair[1]-prev[1]);
      prev=pair; normalized.push(pair);
    }
    strokes.push(normalized);
  }
  // Prevent empty / accidental taps. This is not biometric verification.
  return points>=3 && maxX-minX>=5 && maxY-minY>=3 && distance>=12 ? {width:600,height:200,strokes} : null;
}
function matches(s,p,actor) {
  return s && isUuid(s.id) && s.tenant===p.tenant && s.registrationId===p.registrationId && isId(s.sessionId) &&
    s.signerId===actor.id && safeRole(s.role) && (p.role===undefined ? s.role==='registrant' : p.role===s.role) &&
    s.enabled===true && s.isEligibleNewRegistration===true && text(s.signerLabel,160);
}
const publicScope=s=>({registrationId:s.registrationId,sessionId:s.sessionId,role:s.role});
const publicProof=p=>({id:p.id,revision:p.agreement.revision,createdAt:p.createdAt,mode:p.mode,...(p.capacityDeclaration?{capacityDeclaration:p.capacityDeclaration}:{})});
const publicState=p=>p?.mode==='electronic'?'signed':p?.mode==='paper'?'paper':'unsigned';
const paperReason=s=>['guardian','identity-unverified','shared-contact'].includes(s?.paperRequiredReason)?s.paperRequiredReason:null;
const policy=s=>({electronicAllowed:!paperReason(s),requiresGuardian:paperReason(s)==='guardian',paperRequiredReason:paperReason(s)});

/*
 * All adapter inputs are production-server data only, never trusted client claims.
 * agreements are exact server-persisted snapshots captured at application time.
 * resolveMemberScope must do tenant-scoped verified member lookup then load exact
 * signer role. For duo this maps to a separately verified participant account.
 * resolveAdminScope must verify dedicated current export privilege (not generic read).
 * store.commit must serializably compare scope/revision, enforce unique proof per scope,
 * compare idempotency fingerprint, and atomically consume a server-verified unexpired
 * one-time step-up for electronic signing under the same DB transaction. Race losers
 * return conflict or stale. No fallback if absent or failed.
 */
export function createAgreementSigningService({resolveMemberScope,resolveAdminScope,resolveRosterScope,store,now=()=>new Date(),genId=()=>crypto.randomUUID()}) {
  if(typeof resolveMemberScope!=='function'||typeof resolveAdminScope!=='function'||!store||
     typeof store.find!=='function'||typeof store.commit!=='function'||typeof store.pageExport!=='function') {
    throw new TypeError('Agreement signing verification adapters are required');
  }
  async function member(p) {
    if(!p||!isId(p.tenant)||!isId(p.registrationId)||(p.role!==undefined&&!safeRole(p.role)))return null;
    const resolved=await resolveMemberScope(p);
    if(!resolved?.actor||!isUuid(resolved.actor.id)||!matches(resolved.scope,p,resolved.actor))return null;
    const s=resolved.scope;
    const r=await agreementRevision(s.agreement??{});
    if(!r||r!==s.agreement.revision)return null;
    return resolved;
  }
  const verified=(v,s,actor,instant)=>v?.purpose===PURPOSE && v.scopeId===s.id && v.actorId===actor.id &&
    v.revision===s.agreement.revision && isUuid(v.id) && iso(v.expiresAt) && iso(v.verifiedAt) &&
    Date.parse(v.verifiedAt)<=instant.getTime() && Date.parse(v.expiresAt)>instant.getTime();
  async function read(p) {
    const auth=await member(p);
    if(!auth)return err('unavailable');
    const {scope:s,actor,verification}=auth;
    const proof=await store.find(s.id);
    return {ok:true,scope:publicScope(s),signer:{label:s.signerLabel},agreement:publicAgreement(s.agreement),consentText:CONSENT_TEXT,
      state:publicState(proof),...policy(s),capacityDeclarationRequired:!paperReason(s),capacityDeclaration:CAPACITY_DECLARATION,verificationRequired:!paperReason(s)&&!verified(verification,s,actor,now()),
      ...(proof?{proof:publicProof(proof)}:{})};
  }
  async function submit(p) {
    if(!p||!isUuid(p.requestId)||!hex(p.revision)||!['electronic','paper'].includes(p.mode))return err('invalid-request');
    const auth=await member(p);if(!auth)return err('unavailable');
    const {scope:s,actor,verification}=auth;
    if(p.revision!==s.agreement.revision)return err('agreement-changed');
    let signature=null;
    if(p.mode==='electronic') {
      if(paperReason(s))return err('paper-required');
      if(!capacityConfirmed(p))return err('capacity-declaration-required');
      if(p.consentElectronic!==true||(signature=validateSignature(p.signature))===null)return err('signature-required');
    } else if(p.consentElectronic!==false||p.signature!=null) return err('paper-cannot-include-electronic-signature');
    const fingerprint=await digest([CAPACITY_DIGEST_VERSION,s.id,p.requestId,p.revision,p.mode,p.consentElectronic,signature,p.mode==='electronic'?CAPACITY_DECLARATION.version:null]);
    const maybe=await store.find(s.id);
    if(maybe) {
      if(maybe.requestId===p.requestId&&maybe.fingerprint===fingerprint)return {ok:true,state:publicState(maybe),proof:publicProof(maybe)};
      return err('already-recorded');
    }
    const instant=now();
    if(p.mode==='electronic'&&!verified(verification,s,actor,instant))return err('verification-required');
    const createdAt=instant.toISOString(), id=genId();
    const proof={id,scopeId:s.id,tenant:s.tenant,registrationId:s.registrationId,sessionId:s.sessionId,
      role:s.role,signerId:actor.id,signer:{label:s.signerLabel},agreement:publicAgreement(s.agreement),createdAt,mode:p.mode,
      consentElectronic:p.consentElectronic,consentText:p.mode==='electronic'?CONSENT_TEXT:'',signature,requestId:p.requestId,fingerprint,
      verificationId:p.mode==='electronic'?verification.id:null,capacityDeclaration:p.mode==='electronic'?{...CAPACITY_DECLARATION,declaredAt:createdAt,basis:'self-declaration'}:null};
    proof.proofDigest=await evidenceDigest(proof);
    const stored=await store.commit(proof);
    if(stored?.status==='stale')return err('agreement-changed');
    if(stored?.status==='verification-required')return err('verification-required');
    if(stored?.status==='paper-required')return err('paper-required');
    if(stored?.status==='capacity-declaration-required')return err('capacity-declaration-required');
    if(stored?.status==='conflict')return err('already-recorded');
    if(!['inserted','same'].includes(stored?.status)||!stored.proof||stored.proof.scopeId!==s.id||
       stored.proof.requestId!==p.requestId||stored.proof.fingerprint!==fingerprint)return err('temporarily-unavailable');
    return {ok:true,state:publicState(stored.proof),proof:publicProof(stored.proof)};
  }
  async function adminExport(p) {
    if(!p||!isId(p.tenant)||!isId(p.sessionId))return err('invalid-request');
    if(p.cursor!=null&&!isUuid(p.cursor))return err('invalid-request');
    if(p.proofIds!=null&&(!Array.isArray(p.proofIds)||p.proofIds.length<1||p.proofIds.length>25||p.proofIds.some(x=>!isUuid(x))))return err('invalid-request');
    if(p.proofIds&&p.cursor)return err('invalid-request');
    const limit=p.limit??25;
    if(!Number.isInteger(limit)||limit<1||limit>25)return err('invalid-request');
    const auth=await resolveAdminScope(p);
    if(!auth||auth.tenant!==p.tenant||auth.sessionId!==p.sessionId||auth.canExportSignedAgreements!==true||
       !isUuid(auth.actorId))return err('unavailable');
    const page=await store.pageExport({tenant:auth.tenant,sessionId:auth.sessionId,actorId:auth.actorId,mode:'electronic',
      limit,cursor:p.cursor??null,proofIds:p.proofIds?Array.from(new Set(p.proofIds)):null});
    if(!page||!Array.isArray(page.rows)||page.rows.length>limit||(page.nextCursor!=null&&!isUuid(page.nextCursor)))return err('temporarily-unavailable');
    if(page.rows.some(row=>!row||row.tenant!==auth.tenant||row.sessionId!==auth.sessionId||row.mode!=='electronic'||
        (p.proofIds&&!p.proofIds.includes(row.id))||row.consentElectronic!==true||
        row.consentText!==CONSENT_TEXT||!isUuid(row.id)||!isId(row.registrationId)||!safeRole(row.role)||
        !text(row.signer?.label,160)||!iso(row.createdAt)||!hex(row.proofDigest)||!validateSignature(row.signature)))return err('temporarily-unavailable');
    const records=[];
    for(const row of page.rows){
      const agreement=row.agreement;
      if(row.capacityDeclaration&&(row.capacityDeclaration.version!==CAPACITY_DECLARATION.version||row.capacityDeclaration.text!==CAPACITY_DECLARATION.text||row.capacityDeclaration.basis!=='self-declaration'||row.capacityDeclaration.declaredAt!==row.createdAt))return err('temporarily-unavailable');
      if(!agreement||!isUuid(row.scopeId)||!isUuid(row.signerId)||!isUuid(row.verificationId)||
         await agreementRevision(agreement)!==agreement.revision||await evidenceDigest(row)!==row.proofDigest)
        return err('temporarily-unavailable');
      records.push({id:row.id,registrationId:row.registrationId,sessionId:row.sessionId,role:row.role,
        signer:{label:row.signer.label},agreement:publicAgreement(agreement),
        createdAt:row.createdAt,mode:row.mode,consentElectronic:true,consentText:row.consentText,signature:row.signature,proofDigest:row.proofDigest,...(row.capacityDeclaration?{capacityDeclaration:row.capacityDeclaration}:{})});
    }
    return {ok:true,records,nextCursor:page.nextCursor??null};
  }
  async function adminIndividualExport(p) {
    if(!p||!isId(p.tenant)||!isId(p.sessionId)||!isId(p.registrationId)||!['registrant','solo','duo-1','duo-2','talent','debut','photographer'].includes(p.role)||
       p.cursor!==undefined||p.limit!==undefined||p.proofIds!==undefined||typeof store.exportOne!=='function')return err('invalid-request');
    const auth=await resolveAdminScope(p);
    if(!auth||auth.tenant!==p.tenant||auth.sessionId!==p.sessionId||auth.canExportSignedAgreements!==true||!isUuid(auth.actorId))return err('unavailable');
    const row=await store.exportOne({tenant:auth.tenant,sessionId:auth.sessionId,actorId:auth.actorId,registrationId:p.registrationId,role:p.role});
    // Recheck authorization after private RPC; revoked/stale staff never get the proof.
    const still=await resolveAdminScope(p);
    if(!still||still.tenant!==auth.tenant||still.sessionId!==auth.sessionId||still.actorId!==auth.actorId||still.canExportSignedAgreements!==true)return err('unavailable');
    if(!row)return err('unavailable');
    if(row.tenant!==auth.tenant||row.sessionId!==auth.sessionId||row.registrationId!==p.registrationId||row.role!==p.role||row.mode!=='electronic'||
       row.consentElectronic!==true||row.consentText!==CONSENT_TEXT||!isUuid(row.id)||!text(row.signer?.label,160)||!iso(row.createdAt)||!hex(row.proofDigest)||!validateSignature(row.signature)||
       !isUuid(row.scopeId)||!isUuid(row.signerId)||!isUuid(row.verificationId)||await agreementRevision(row.agreement??{})!==row.agreement?.revision||await evidenceDigest(row)!==row.proofDigest)
      return err('temporarily-unavailable');
    if(row.capacityDeclaration&&(row.capacityDeclaration.version!==CAPACITY_DECLARATION.version||row.capacityDeclaration.text!==CAPACITY_DECLARATION.text||row.capacityDeclaration.basis!=='self-declaration'||row.capacityDeclaration.declaredAt!==row.createdAt))return err('temporarily-unavailable');
    return {ok:true,record:{id:row.id,tenant:row.tenant,registrationId:row.registrationId,sessionId:row.sessionId,role:row.role,
      signer:{label:row.signer.label},agreement:publicAgreement(row.agreement),createdAt:row.createdAt,mode:'electronic',consentElectronic:true,consentText:row.consentText,
      signature:row.signature,proofDigest:row.proofDigest,...(row.capacityDeclaration?{capacityDeclaration:row.capacityDeclaration}:{})}};
  }
  async function onsiteRoster(p) {
    if(!p||!isId(p.tenant)||!isId(p.sessionId)||!/^\d{4}-\d{2}-\d{2}$/.test(p.activityDate??'')||(p.role!==undefined)||(p.cursor!=null&&(typeof p.cursor!=='string'||!/^[a-f0-9]{64}$/.test(p.cursor))))return err('invalid-request');
    const limit=p.limit??100;
    if(!Number.isInteger(limit)||limit<1||limit>100)return err('invalid-request');
    if(typeof resolveRosterScope!=='function'||typeof store.pageRoster!=='function')return err('unavailable');
    const auth=await resolveRosterScope(p);
    if(!auth||auth.tenant!==p.tenant||auth.sessionId!==p.sessionId||auth.activityDate!==p.activityDate||auth.canPrintOnsiteRoster!==true||
       !isUuid(auth.actorId))return err('unavailable');
    // Adapter enumerates actual signers/participants; LEFT JOIN proof by exact role and scope.
    // Legacy, paper and unsigned registrations are not filtered from this projection.
    const page=await store.pageRoster({tenant:auth.tenant,sessionId:auth.sessionId,actorId:auth.actorId,
      activityDate:auth.activityDate,limit,cursor:p.cursor??null});
    if(!page||!Array.isArray(page.rows)||page.rows.length>limit||
       (page.nextCursor!=null&&(typeof page.nextCursor!=='string'||!/^[a-f0-9]{64}$/.test(page.nextCursor)))||(!Number.isInteger(page.dateUnconfirmedCount)||page.dateUnconfirmedCount<0||!Number.isInteger(page.nameUnconfirmedPersonCount)||page.nameUnconfirmedPersonCount<0||page.complete!==(page.dateUnconfirmedCount===0&&page.nameUnconfirmedPersonCount===0)))return err('temporarily-unavailable');
    const repMarker=r=>{const d=r?.duoRepresentativeConsent;return d?.accepted===true&&d.version==='duo-representative-v3-20261231'&&typeof d.acceptedAt==='string'&&Number.isFinite(Date.parse(d.acceptedAt))&&typeof d.guardianPaperRequired==='boolean'&&['duo-1','duo-2'].includes(r.role)&&r.agreementState==='unsigned'?{accepted:true,version:d.version,acceptedAt:d.acceptedAt,guardianPaperRequired:d.guardianPaperRequired}:null;};
    if(page.rows.some(r=>!r||r.tenant!==auth.tenant||r.sessionId!==auth.sessionId||r.activityDate!==auth.activityDate||!isId(r.registrationId)||(r.registrationNumber!=null&&!text(r.registrationNumber,160))||
       !safeRole(r.role)||!text(r.signer?.label,160)||(r.duoRepresentativeConsent&&(!repMarker(r)||typeof r.guardianRequiredForRole!=='boolean'||typeof r.guardianPaperVerified!=='boolean'||(r.guardianPaperVerified&&!r.guardianRequiredForRole)||(r.checkedIn&&r.guardianRequiredForRole&&!r.guardianPaperVerified)||r.representativeSupplied!==(r.role==='duo-2')))||typeof r.checkedIn!=='boolean'||
       !['signed','unsigned','paper'].includes(r.agreementState)))return err('temporarily-unavailable');
    // A revoked or reassigned staff account must not finish an in-flight roster read.
    const still=await resolveRosterScope(p);
    if(!still||still.tenant!==auth.tenant||still.sessionId!==auth.sessionId||still.activityDate!==auth.activityDate||still.actorId!==auth.actorId||still.canPrintOnsiteRoster!==true)return err('unavailable');
    return {ok:true,rows:page.rows.map(r=>({tenant:r.tenant,registrationId:r.registrationId,sessionId:r.sessionId,role:r.role,
      signer:{label:r.signer.label},activityDate:r.activityDate,registrationNumber:r.registrationNumber??null,checkedIn:r.checkedIn,agreementState:r.agreementState,...(repMarker(r)?{duoRepresentativeConsent:repMarker(r),duoRepresentativeAccepted:true,guardianRequiredForRole:r.guardianRequiredForRole,guardianPaperVerified:r.guardianPaperVerified,representativeSupplied:r.representativeSupplied}:{}),requiresGuardian:r.requiresGuardian===true,paperRequiredReason:['guardian','identity-unverified','shared-contact'].includes(r.paperRequiredReason)?r.paperRequiredReason:null})),nextCursor:page.nextCursor??null,dateUnconfirmedCount:page.dateUnconfirmedCount,nameUnconfirmedPersonCount:page.nameUnconfirmedPersonCount,complete:page.complete};
  }
  return {read,submit,adminExport,adminIndividualExport,onsiteRoster};
}
