import {agreementSignerId} from './worker-adapter.mjs';
import {agreementRevision} from './service.mjs';
const supported=new Set(['solo','duo','talent','debut','photographer']);
const normalizeEmail=s=>typeof s==='string'?s.trim().normalize('NFKC').toLowerCase():'';
const validMail=e=>e.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
/*
 * Plan from Coser SERVER-verified/compiled data, NEVER from raw browser request.
 * Must be consumed inside the same existing receive RPC transaction, after it
 * creates the actual receipt. No production route or retired invitation action.
 * Caller MUST NOT stage against generic getSessionAgreement or vendor template.
 */
export async function planCoserSigning({tenant,sessionId,kind,acceptedVersion,compiledPlayers,verifiedRepresentativeEmail,readGroupAgreement,key}){
 if(!supported.has(kind)||!Array.isArray(compiledPlayers)||compiledPlayers.length!==(kind==='duo'?2:1))return {available:false};
 const source=await readGroupAgreement({tenant,sessionId,kind});
 if(!source||source.version!==acceptedVersion)return {available:false,reason:'rule-version-changed'};
 const revision=await agreementRevision(source);if(!revision)return {available:false,reason:'no-canonical-agreement'};
 const agreement={title:source.title,content:source.content,version:source.version,revision,
    privacyDisclosure:{title:source.privacyDisclosure.title,content:source.privacyDisclosure.content,version:source.privacyDisclosure.version}};
 const emails=compiledPlayers.map(p=>normalizeEmail(p.email));
 if(emails.some(e=>!validMail(e))||new Set(emails).size!==emails.length)return {available:false,reason:'paper-required-shared-or-missing-email'};
 if(!emails.includes(normalizeEmail(verifiedRepresentativeEmail)))return {available:false,reason:'representative-identity-mismatch'};
 // Do not assume the representative is always player 1; role is positional according to existing receipt.
 const signers=[];
 for(let i=0;i<compiledPlayers.length;i++){
  const participant=compiledPlayers[i];
  if(participant.minor===true)return {available:false,reason:'paper-required-guardian'};
  if(typeof participant.name!=='string'||!participant.name.trim()||participant.name.length>160)return {available:false};
  signers.push({scopeId:crypto.randomUUID(),role:kind==='duo'?(i===0?'duo-1':'duo-2'):kind==='solo'?'solo':'registrant',
   signerId:await agreementSignerId(key,tenant,emails[i]),signerLabel:participant.name,
   isRepresentative:emails[i]===normalizeEmail(verifiedRepresentativeEmail)});
 }
 // Do not persist the email list or sensitive player profile to signing snapshot table.
 return {available:true,tenant,sessionId,kind,agreement,signers};
}
/* After a real receipt+scope commit, show representative their own entry only;
 * partner descriptor can be delivered solely via a verified partner-address link
 * by an idempotent private server mail outbox, not to representative's browser.
 * resolveCommitted MUST check exact tenant/session/actual receipt/role/signerId/revision.
 * issueOpaqueLink is a separate future adapter: token digest stored privately, short-lived,
 * one target signer only; no registration/payment creation, no automatic signature.
 */
export async function committedCoserDescriptors({plan,receiptId,resolveCommitted,issueOpaqueLink,queuePartnerDelivery}){
 if(!plan?.available||typeof receiptId!=='string'||!receiptId||typeof resolveCommitted!=='function')return null;
 const verified=[];
 for(const signer of plan.signers){
  const scope=await resolveCommitted({tenant:plan.tenant,sessionId:plan.sessionId,registrationId:receiptId,role:signer.role,
    signerId:signer.signerId,scopeId:signer.scopeId,revision:plan.agreement.revision});
  if(!scope?.enabled||scope.id!==signer.scopeId||scope.registrationId!==receiptId||scope.role!==signer.role||
    scope.signerId!==signer.signerId||scope.agreement?.revision!==plan.agreement.revision)return null;
  verified.push(signer);
 }
 const descriptors=[];
 for(const s of verified){
  if(s.isRepresentative)descriptors.push({registrationId:receiptId,agreementSigningAvailable:true,agreementSigningRole:s.role});
  else if(typeof issueOpaqueLink==='function'&&typeof queuePartnerDelivery==='function'){
    const link=await issueOpaqueLink({tenant:plan.tenant,sessionId:plan.sessionId,receiptId,role:s.role,signerId:s.signerId,scopeId:s.scopeId});
    // Recipient must be resolved server-side from protected committed participant receipt. Retry deduplicated by scopeId.
    if(link?.opaqueUrl)await queuePartnerDelivery({tenant:plan.tenant,sessionId:plan.sessionId,receiptId,role:s.role,
      signerId:s.signerId,scopeId:s.scopeId,opaqueUrl:link.opaqueUrl});
  }
 }
 return descriptors;
}
