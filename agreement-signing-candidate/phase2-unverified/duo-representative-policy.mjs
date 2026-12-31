// Isolated representative-only duo: explicit team declaration, never fabricate a second participant or electronic signature.
import {agreementSignerId} from './worker-adapter.mjs';
import {agreementRevision} from './service.mjs';
import {productionAttested,isSigningFixture,signingAddressAllowed} from './production-signing-policy.mjs';
import {knownMinor,preciseBirth} from './signer-age-policy.mjs';
import {signingDisclosure} from './privacy-canonical.mjs';
export const DUO_REP_VERSION='duo-representative-v3-20261231',DUO_REP_COMMON='261231-1',DUO_REP_TEXT='我已閱讀並同意活動規範及個資告知，並已向隊友說明、取得其同意由我代表本組報名及提供姓名、角色、年齡、電話與電子郵件；如有未滿18歲成員，已取得其法定代理人同意。';
const T='tuibile',S='SES_46f5567c897d42a181d6',UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const mail=x=>typeof x==='string'?x.trim().normalize('NFKC').toLowerCase():'';
const phone=x=>{const d=String(x??'').replace(/[^0-9]/g,'');return d.startsWith('886')?'0'+d.slice(3):d;};
const safeText=(v,max)=>typeof v==='string'&&v.trim().length>0&&v.trim().length<=max&&!/[\\x00-\\x1f\\x7f]/.test(v)?v.trim():null;
function normalizeTeammate(v){if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).sort().join(',')!=='age,character,email,name,phone')return null;const name=safeText(v.name,160),character=safeText(v.character,180),age=v.age,email=mail(v.email),mobile=typeof v.phone==='string'&&v.phone.trim().length<=20?v.phone.trim().replace(/[\\s()-]/g,''):null;if(!name||!character||!Number.isInteger(age)||age<1||age>120||!mobile||!/^\\+?[0-9]{7,15}$/.test(mobile)||!email||email.length>254||!(/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email)))return null;return {name,character,age,mobile,email};}
export function validRepresentativeTeammate(v){return !!v&&Object.keys(v).sort().join(',')==='age,character,email,mobile,name'&&normalizeTeammate({name:v.name,character:v.character,age:v.age,phone:v.mobile,email:v.email})!==null;}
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
 const teammate=normalizeTeammate(body.teammate);if(!teammate)return null;
 const guardianRoles=[...(knownMinor(p.birth)===true||knownMinor(who.member.birth??who.member.birth_date)===true?['duo-1']:[]),...(teammate.age<18?['duo-2']:[])],guardianPaperRequired=guardianRoles.length>0;
 const declaration={accepted:true,version:DUO_REP_VERSION,text:DUO_REP_TEXT,guardianPaperRequired,guardianRoles,actorId,agreement};
 const {representativeConsent,representativeConsentVersion,teammate:_teammate,...clean}=body;
 return {body:clean,declaration,teammate};
 }catch{return null;}
}
export function validDuoRepresentativeDeclaration(d){return d?.accepted===true&&d.version===DUO_REP_VERSION&&d.text===DUO_REP_TEXT&&typeof d.guardianPaperRequired==='boolean'&&Array.isArray(d.guardianRoles)&&d.guardianRoles.every(x=>['duo-1','duo-2'].includes(x))&&new Set(d.guardianRoles).size===d.guardianRoles.length&&d.guardianPaperRequired===(d.guardianRoles.length>0)&&UUID.test(d.actorId??'')&&d.agreement?.version===DUO_REP_COMMON&&/^[a-f0-9]{64}$/.test(d.agreement?.revision??'');}
export function duoRepresentativeProjection(x){const d=x?.duoRepresentativeConsent;if(d?.accepted!==true||d.version!==DUO_REP_VERSION||typeof d.acceptedAt!=='string'||!Number.isFinite(Date.parse(d.acceptedAt))||typeof d.guardianPaperRequired!=='boolean')return {};return {duoRepresentativeConsent:{accepted:true,version:DUO_REP_VERSION,acceptedAt:d.acceptedAt,guardianPaperRequired:d.guardianPaperRequired},duoRepresentativeAccepted:true};}
