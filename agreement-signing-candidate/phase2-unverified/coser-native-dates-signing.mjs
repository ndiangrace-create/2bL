import {duoRepresentativeRequested,validDuoRepresentativeDeclaration,validRepresentativeTeammate,duoRepresentativeProjection} from './duo-representative-policy.mjs';
import {coserSubmissionHoldRequested,coserSubmissionHoldReady,validSubmissionProjection,projectOwnedSubmission,coserNewCheckboxRequested,newRegistrationCheckboxReady} from './final-submission-hold-policy.mjs';
// Isolated canonical native Coser date signing hook. No real email or production registration.
import {agreementSignerId} from './worker-adapter.mjs';
import {agreementRevision} from './service.mjs';
import {nativeSigningStageEnabled} from './native-integration.mjs';
import {productionAttemptFailed,signingAddressAllowed,signingMailMode} from './production-signing-policy.mjs';
import {prepareDurablePartnerInvitation} from './invite-outbox.mjs';
import {signingDisclosure} from './privacy-canonical.mjs';
import {coserAgePolicy,adultEligibleOn} from './signer-age-policy.mjs';
const kinds=['solo','duo','talent','debut','photographer'];
const email=x=>typeof x==='string'?x.trim().normalize('NFKC').toLowerCase():'';
const valid=e=>typeof e==='string'&&e.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const realLabel=x=>typeof x==='string'&&x.trim()&&x.trim().length<=160?x.trim():null;

// Mirror currently deployed frontend formal-contract parser, excluding all activity descriptions.
export function canonicalCoserFormalAgreement(cfg){
 const marker=/(?:^|\n\n)【幻日祭活動規範合約｜([A-Za-z0-9][A-Za-z0-9._-]{0,31})】\n/g;
 const parts=kinds.map(kind=>{
  const r=cfg?.[kind];if(typeof r?.rule!=='string'||typeof r?.version!=='string'||!r.version.trim())return null;
  const raw=r.rule.replace(/\r\n/g,'\n'),found=Array.from(raw.matchAll(marker));if(found.length!==1)return null;
  const m=found[0],intro=raw.slice(0,m.index).trim(),body=raw.slice(m.index+m[0].length);
  return intro&&body.trim()?{kind,intro,body,version:m[1],sourceRuleVersion:r.version,sourceRule:r.rule}:null;
 });
 const first=parts[0];if(!first||parts.some(p=>!p||p.version!==first.version||p.body!==first.body))return null;
 let content=first.body;const photo=parts.find(p=>p.kind==='photographer'),divider=/\n\n活動攝影與影像使用規範\s*(?=\n|$)/.exec(photo.intro);
 if(divider)content+='\n\n'+photo.intro.slice(divider.index).trim();
 return {title:'幻日祭活動規範合約｜'+first.version,content,version:first.version,
  sources:Object.fromEntries(parts.map(p=>[p.kind,{version:p.sourceRuleVersion,rule:p.sourceRule}]))};
}
function ownDescriptor(scope,regid,role){
 if(!scope?.enabled||scope.registrationId!==regid||scope.role!==role)return null;
 return {registrationId:regid,sessionId:scope.sessionId,agreementSigningAvailable:true,agreementSigningRole:role,electronicAllowed:scope.electronicAllowed!==false&&!scope.paperRequiredReason,requiresGuardian:scope.paperRequiredReason==='guardian',paperRequiredReason:scope.paperRequiredReason??null};
}
function canonicalRegistrationId(receipt,kind){return typeof receipt==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(receipt)&&kinds.includes(kind)?'REG-COSER-'+receipt.replace(/-/g,'').toLowerCase()+'-'+kind:null;}
const roleSet=k=>k==='duo'?['duo-1','duo-2']:[k];
const invalid=code=>({ok:false,code});
export function createCanonicalCoserDateSigningReceive(env,{dbRpc,verifyMemberSessionToken,readPublicSettings}){
 if(env.AGREEMENT_SIGNING_COSER_READY==='true'&&productionAttemptFailed(env))return async()=>invalid('signing-preparation-failed');
 if(!nativeSigningStageEnabled(env)||env.AGREEMENT_SIGNING_COSER_READY!=='true')return undefined;
 if(env.AGREEMENT_SIGNING_MAIL_MODE!==signingMailMode(env))return async()=>invalid('signing-invitation-unavailable');
 if(typeof dbRpc!=='function'||typeof verifyMemberSessionToken!=='function'||typeof readPublicSettings!=='function')throw Error('Verified Coser signing dependencies missing');
 return async ({binding,reviewed,memberToken,agreementSelections})=>{
  try{
   if(binding?.tenant!=='tuibile'||binding?.sessionId!=='SES_46f5567c897d42a181d6'||!binding.nativeRegistration||!binding.nativeDateAvailability||!binding.entries||!reviewed)return invalid('signing-source-mismatch');
   const auth=await verifyMemberSessionToken(env,binding.tenant,memberToken),who=email(auth?.email);
   if(!auth?.member||auth.payload?.member_id!==binding.memberId||!valid(who)||!signingAddressAllowed(env,who))return invalid('signing-identity-mismatch');
   const cfg=await readPublicSettings({tenant:binding.tenant,sessionId:binding.sessionId}),formal=canonicalCoserFormalAgreement(cfg);
   if(!formal)return invalid('signing-agreement-unavailable');
   const agreement={title:formal.title,content:formal.content,version:formal.version,privacyDisclosure:signingDisclosure};agreement.revision=await agreementRevision(agreement);
   if(!agreement.revision)return invalid('signing-agreement-unavailable');
   const plans=[],deliveries=[],checkboxPlans=[],duo=reviewed.duo?.players,checkboxMode=coserNewCheckboxRequested(env);if(checkboxMode){const keys=Object.keys(binding.entries);if(!await newRegistrationCheckboxReady(env,dbRpc)||!agreementSelections||typeof agreementSelections!=='object'||Array.isArray(agreementSelections)||Object.keys(agreementSelections).length!==keys.length||keys.some(k=>agreementSelections[k]!==formal.sources[k]?.version))return invalid('signing-agreement-changed');}
   const repRequested=duoRepresentativeRequested(env)&&Object.hasOwn(binding.entries,'duo'),repDeclaration=reviewed.duo?.duoRepresentativeDeclaration,repDuo=repRequested&&validDuoRepresentativeDeclaration(repDeclaration)&&Array.isArray(duo)&&duo.length===2&&email(duo[0]?.email)===who&&validRepresentativeTeammate(duo[1]);
   if(repRequested!==!!repDuo||repDeclaration&&!repDuo||repDuo&&(env.COSER_DUO_REPRESENTATIVE_SCHEMA_READY!=='true'||repDeclaration.agreement.revision!==agreement.revision||repDeclaration.actorId!==await agreementSignerId(env.AGREEMENT_SIGNING_IDENTITY_KEY,binding.tenant,who)))return invalid('signing-representative-declaration-invalid');
   const exactSolo=reviewed.solo?.privatePlayer,exactDuo=Array.isArray(duo)?duo.find(x=>email(x?.email)===who):null;
   const ownProfile=exactDuo??(email(exactSolo?.email)===who?exactSolo:null)??{name:auth.member.name,email:who,birth:auth.member.birth??auth.member.birth_date};
   for(const [kind,entry] of Object.entries(binding.entries)){
    if(!kinds.includes(kind)||entry.rule_version!==formal.sources[kind].version)return invalid('signing-agreement-changed');
    if(kind==='duo'&&repDuo)continue; // representative consent is not a signature scope
    if(checkboxMode&&kind==='duo')return invalid('signing-representative-declaration-invalid');
    const roles=roleSet(kind),selected=reviewed[kind];if(repDuo&&selected?.performer==='partner')return invalid('signing-representative-partner-not-authenticated');let people;
    if(kind==='duo')people=Array.isArray(duo)&&duo.length===2?duo:null;
    else if(kind==='solo')people=exactSolo&&email(exactSolo.email)===who?[exactSolo]:null;
    else if(selected?.performer==='partner')people=Array.isArray(duo)&&duo.length===2?[duo[1]]:null;
    else people=[ownProfile];
    if(!people||people.length!==roles.length||people.some(p=>!realLabel(p?.name)))return invalid('signing-person-unconfirmed');
    const emails=people.map(p=>email(p.email)),shared=kind==='duo'&&emails[0]===emails[1],independent=kind==='duo'&&emails.every(valid)&&new Set(emails).size===2;
    if(kind==='duo'&&!emails.includes(who))return invalid('signing-identity-mismatch');
    for(let i=0;i<people.length;i++){
     const person=people[i],address=emails[i],role=roles[i];
     let reason=coserAgePolicy(person.birth);
     if(shared)reason=reason==='guardian'?'guardian':'shared-contact';else if(!valid(address)||(kind==='duo'&&!independent))reason=reason??'identity-unverified';
     const canMapActor=valid(address)&&!shared,signerId=canMapActor?await agreementSignerId(env.AGREEMENT_SIGNING_IDENTITY_KEY,binding.tenant,address):crypto.randomUUID();
     const isRepresentative=canMapActor&&address===who;
     if(checkboxMode){if(!isRepresentative)return invalid('signing-identity-unconfirmed');checkboxPlans.push({kind,role,actorId:signerId,agreement,sourceRuleVersion:entry.rule_version,source:'member-checkbox-agreement',confirmed:true,guardianPaperRequired:reason==='guardian',guardianAgeUnconfirmed:reason==='identity-unverified'});continue;}
     const scopeId=crypto.randomUUID(),plan={kind,role,scopeId,signerId,signerLabel:realLabel(person.name),agreement,sourceRuleVersion:entry.rule_version,paperRequiredReason:reason,adultEligibleOn:reason==='guardian'&&canMapActor&&(!shared)&&valid(address)?adultEligibleOn(person.birth):null,isRepresentative};
     plans.push(plan);
     if(!reason&&!isRepresentative){
      if(!signingAddressAllowed(env,address))return invalid('signing-identity-unconfirmed');
      deliveries.push(await prepareDurablePartnerInvitation(env,{tenant:binding.tenant,sessionId:binding.sessionId,scopeId,signerId,role,revision:agreement.revision,email:address}));
     }
    }
   }
   if(checkboxMode){const saved=await dbRpc(env,'bl_agreement_candidate_coser_native_dates_checkbox',{p_t:binding.tenant,p_s:binding.sessionId,p_m:binding.memberId,p_req:binding.requestId,p_h:binding.hmac,p_entries:binding.entries,p_price_revision:binding.priceRevision??null,p_availability:binding.nativeDateAvailability,p_contract_sources:formal.sources,p_checkbox_consent:checkboxPlans});if(saved?.ok!==true)return saved??invalid('signing-receipt-unconfirmed');if(saved.registrationAgreementConsentAccepted!==true||saved.agreementSigningPending!==false||saved.agreementSigningComplete!==false||saved.submissionState!=='legacy')return invalid('signing-receipt-unconfirmed');if(repDuo&&(saved.duoRepresentativeAccepted!==true||duoRepresentativeProjection(saved).duoRepresentativeConsent?.guardianPaperRequired!==repDeclaration.guardianPaperRequired))return invalid('signing-representative-receipt-unconfirmed');for(const kind of Object.keys(binding.entries)){const id=canonicalRegistrationId(saved.receipt,kind);if(!id||!saved.registrations?.some(x=>x.kind===kind&&x.registrationId===id))return invalid('signing-receipt-unconfirmed');}return {...saved,agreementSigning:[],agreementSigningState:'checkbox-consent'};}
   const hold=coserSubmissionHoldRequested(env);if(repDuo&&!hold)return invalid('final-submission-hold-unavailable');if(hold&&!await coserSubmissionHoldReady(env,dbRpc))return invalid('final-submission-hold-unavailable');
   const saved=await dbRpc(env,repDuo?'bl_agreement_candidate_coser_native_dates_rep':hold?'bl_agreement_candidate_coser_native_dates_hold':'bl_agreement_candidate_coser_native_dates',{p_t:binding.tenant,p_s:binding.sessionId,p_m:binding.memberId,p_req:binding.requestId,p_h:binding.hmac,p_entries:binding.entries,p_price_revision:binding.priceRevision??null,p_availability:binding.nativeDateAvailability,p_contract_sources:formal.sources,p_signing_plans:plans,p_deliveries:deliveries});
   if(saved?.ok!==true)return saved??invalid('signing-receipt-unconfirmed');
   if(hold&&!validSubmissionProjection(saved))return invalid('signing-receipt-unconfirmed');if(repDuo&&(saved.duoRepresentativeAccepted!==true||duoRepresentativeProjection(saved).duoRepresentativeConsent?.guardianPaperRequired!==repDeclaration.guardianPaperRequired))return invalid('signing-representative-receipt-unconfirmed');
   const actor=await agreementSignerId(env.AGREEMENT_SIGNING_IDENTITY_KEY,binding.tenant,who),descriptors=[];
   // Never backfill pre-feature receipt. On replay only resolve existing exact actor-role scopes.
   for(const [kind] of Object.entries(binding.entries)){
    const regid=canonicalRegistrationId(saved.receipt,kind);
    if(!regid||!saved.registrations?.some(x=>x.kind===kind&&x.registrationId===regid))return invalid('signing-receipt-unconfirmed');
    if(kind==='duo'&&repDuo)continue;
    for(const role of roleSet(kind)){
     const p=plans.find(x=>x.kind===kind&&x.role===role);
     if(!saved.replayed&&!p?.isRepresentative)continue;
     try{const scope=await dbRpc(env,'bl_agreement_candidate_scope',{t:binding.tenant,r:regid,k:role,a:actor});
      if(scope?.signerId===actor&&scope.sessionId===binding.sessionId&&(saved.replayed||scope.id===p.scopeId&&scope.agreement?.revision===agreement.revision)){const d=ownDescriptor(scope,regid,role);if(d){if(env.AGREEMENT_SIGNING_SUBMISSION_HOLD_SCHEMA_READY==='true'){const v=await dbRpc(env,'bl_agreement_candidate_submission_status',{t:binding.tenant,s:binding.sessionId,r:regid,k:role,a:actor});if(validSubmissionProjection(v,{owner:true}))Object.assign(d,projectOwnedSubmission(v));}descriptors.push(d);}}
     }catch{/* Receipt already committed; recover only from authenticated own scope lookup. */}
    }
   }
   let holdState=null;if(!hold&&saved.replayed&&descriptors[0])try{const d=descriptors[0],v=await dbRpc(env,'bl_agreement_candidate_submission_status',{t:binding.tenant,s:binding.sessionId,r:d.registrationId,k:d.agreementSigningRole,a:actor});if(validSubmissionProjection(v,{owner:true}))holdState=v;}catch{}
   return {...saved,...(holdState??{}),agreementSigning:descriptors,agreementSigningState:repDuo&&!descriptors.length?'representative-declaration':descriptors.some(x=>x.electronicAllowed)?'unsigned':'paper-or-unavailable'};
  }catch{return invalid('signing-preparation-failed');}
 };
}

export async function enrichCoserSigningMine(env,p,body,{verifyMemberSessionToken,dbRpc}){
 if(!nativeSigningStageEnabled(env)||env.AGREEMENT_SIGNING_COSER_READY!=='true'||p?.tenant!=='tuibile'||p?.sessionId!=='SES_46f5567c897d42a181d6'||!Array.isArray(body?.entries))return body;
 try{const auth=await verifyMemberSessionToken(env,p.tenant,p.memberToken),e=email(auth?.email);if(!auth?.member||!valid(e)||!signingAddressAllowed(env,e))return body;
 const actor=await agreementSignerId(env.AGREEMENT_SIGNING_IDENTITY_KEY,p.tenant,e),mine=await dbRpc(env,'bl_agreement_candidate_mine',{t:p.tenant,s:p.sessionId,a:actor});
 if(!mine?.complete||!Array.isArray(mine.records)||mine.records.length>100)return body;
 const held=new Map();if(env.AGREEMENT_SIGNING_SUBMISSION_HOLD_SCHEMA_READY==='true'){const hs=await dbRpc(env,'bl_agreement_candidate_submission_mine_status',{t:p.tenant,s:p.sessionId,a:actor});if(!Array.isArray(hs)||hs.length>100)return body;for(const h of hs){const key=h.registrationId+'__'+h.role;if(h.sessionId!==p.sessionId||held.has(key)||!mine.records.some(d=>d.registrationId===h.registrationId&&d.agreementSigningRole===h.role)||!validSubmissionProjection(h,{owner:true}))return body;held.set(key,projectOwnedSubmission(h));}}
 return {...body,entries:body.entries.map(x=>{
  const id=canonicalRegistrationId(x.receipt,x.kind);if(!id||x.registrationId!==id)return x;
  const own=mine.records.filter(d=>d.registrationId===id&&roleSet(x.kind).includes(d.agreementSigningRole)&&d.agreementSigningAvailable===true&&['signed','paper','unsigned'].includes(d.agreementSigningState));
  if(!own.length)return x;const holdState=held.get(id+'__'+own[0].agreementSigningRole);
  return {...x,...(holdState?{submissionState:holdState.submissionState,submissionGroupId:holdState.submissionGroupId,agreementSigningPending:holdState.agreementSigningPending,agreementSigningComplete:holdState.agreementSigningComplete,requiredCount:holdState.requiredCount,confirmedCount:holdState.confirmedCount,remainingCount:holdState.remainingCount,paperPendingCount:holdState.paperPendingCount}:{}),agreementSigning:own.map(d=>({registrationId:id,sessionId:p.sessionId,...(held.get(id+'__'+d.agreementSigningRole)??{}),agreementSigningAvailable:true,agreementSigningRole:d.agreementSigningRole,agreementSigningState:d.agreementSigningState,electronicAllowed:d.electronicAllowed!==false,requiresGuardian:d.requiresGuardian===true,paperRequiredReason:['guardian','identity-unverified','shared-contact'].includes(d.paperRequiredReason)?d.paperRequiredReason:null}))};
 })};
 }catch{return body;}
}
