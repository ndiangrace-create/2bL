// Isolated representative-only duo: explicit team declaration, never fabricate a second participant or electronic signature.
import {agreementSignerId} from './worker-adapter.mjs';
import {agreementRevision} from './service.mjs';
import {productionAttested,isSigningFixture,signingAddressAllowed} from './production-signing-policy.mjs';
import {knownMinor,preciseBirth} from './signer-age-policy.mjs';
import {signingDisclosure} from './privacy-canonical.mjs';
export const DUO_REP_VERSION='duo-representative-v1-20261231',DUO_REP_COMMON='261231-1',DUO_REP_TEXT='我已閱讀並同意活動規範，並已取得隊友同意代表本組報名；如有未滿18歲成員，已取得其法定代理人同意。';
const T='tuibile',S='SES_46f5567c897d42a181d6',UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const mail=x=>typeof x==='string'?x.trim().normalize('NFKC').toLowerCase():'';
const phone=x=>{const d=String(x??'').replace(/[^0-9]/g,'');return d.startsWith('886')?'0'+d.slice(3):d;};
export const duoRepresentativeRequested=env=>env?.COSER_DUO_REPRESENTATIVE_READY==='true';
export async function duoRepresentativeReady(env,{dbRpc,readPublicSettings,canonical}){
 if(!duoRepresentativeRequested(env)||env.COSER_DUO_REPRESENTATIVE_SCHEMA_READY!=='true'||env.AGREEMENT_SIGNING_SUBMISSION_HOLD_SCHEMA_READY!=='true'||env.AGREEMENT_SIGNING_SUBMISSION_HOLD_COSER_READY!=='true'||(!productionAttested(env)&&!isSigningFixture(env))||[dbRpc,readPublicSettings,canonical].some(x=>typeof x!=='function'))return false;
 try{const r=await dbRpc(env,'bl_agreement_candidate_duo_rep_readiness',{p_t:T,p_s:S});if(r?.ready!==true||r.tenant!==T||r.sessionId!==S||r.version!==DUO_REP_VERSION)return false;const f=canonical(await readPublicSettings({tenant:T,sessionId:S}));return f?.version===DUO_REP_COMMON;}catch{return false;}
}
export async function prepareDuoRepresentative(env,{scope,body,memberToken,config},{verifyMemberSessionToken,canonical}){
 if(!duoRepresentativeRequested(env)||env.COSER_DUO_REPRESENTATIVE_SCHEMA_READY!=='true'||(!productionAttested(env)&&!isSigningFixture(env))||scope?.tenant!==T||scope?.sessionId!==S||!scope.memberId||typeof memberToken!=='string'||!body||body.representativeConsent!==true||body.representativeConsentVersion!==DUO_REP_VERSION||String(body.primary)!=='1'||!Array.isArray(body.players)||body.players.length!==1||body.acceptDoor!==true)return null;
 try{const who=await verifyMemberSessionToken(env,T,memberToken),p=body.players[0],address=mail(who?.email);if(!who?.member||who.payload?.member_id!==scope.memberId||!address||!signingAddressAllowed(env,address)||mail(p?.email)!==address||!phone(who.phone??who.member.phone)||phone(p.mobile)!==phone(who.phone??who.member.phone)||!preciseBirth(p.birth))return null;
 const formal=canonical(config);if(formal?.version!==DUO_REP_COMMON)return null;
 const agreement={title:formal.title,content:formal.content,version:formal.version,privacyDisclosure:signingDisclosure};agreement.revision=await agreementRevision(agreement);if(!agreement.revision)return null;
 const actorId=await agreementSignerId(env.AGREEMENT_SIGNING_IDENTITY_KEY,T,address);
 const guardianPaperRequired=knownMinor(p.birth)===true||knownMinor(who.member.birth??who.member.birth_date)===true;
 const declaration={accepted:true,version:DUO_REP_VERSION,text:DUO_REP_TEXT,guardianPaperRequired,actorId,agreement};
 const {representativeConsent,representativeConsentVersion,...clean}=body;
 return {body:clean,declaration};
 }catch{return null;}
}
export function validDuoRepresentativeDeclaration(d){return d?.accepted===true&&d.version===DUO_REP_VERSION&&d.text===DUO_REP_TEXT&&typeof d.guardianPaperRequired==='boolean'&&UUID.test(d.actorId??'')&&d.agreement?.version===DUO_REP_COMMON&&/^[a-f0-9]{64}$/.test(d.agreement?.revision??'');}
export function duoRepresentativeProjection(x){const d=x?.duoRepresentativeConsent;if(d?.accepted!==true||d.version!==DUO_REP_VERSION||typeof d.acceptedAt!=='string'||!Number.isFinite(Date.parse(d.acceptedAt))||typeof d.guardianPaperRequired!=='boolean')return {};return {duoRepresentativeConsent:{accepted:true,version:DUO_REP_VERSION,acceptedAt:d.acceptedAt,guardianPaperRequired:d.guardianPaperRequired},duoRepresentativeAccepted:true};}
