// Candidate adapter for the verified Coser receive boundary. Explicitly staging-only.
// No raw browser entry/contract content is used to construct the canonical snapshot.
import {planCoserSigning,committedCoserDescriptors} from './coser-link.mjs';
import {nativeSigningStageEnabled} from './native-integration.mjs';
import {prepareDurablePartnerInvitation} from './invite-outbox.mjs';
import {agreementSignerId} from './worker-adapter.mjs';
const matchingMail=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.trim().normalize('NFKC').toLowerCase()===b.trim().normalize('NFKC').toLowerCase();
const ageAtEvent=b=>typeof b==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(b)?b>'2009-03-13':true;
export async function receiveCoserSigningHook(env,{binding,reviewed,memberToken,readPublicSettings,verifyMemberSessionToken,dbRpc,
 disclosure,sourceReceiptVerified,issueOpaqueLink,queuePartnerDelivery,activeRpc=null}){
 if(!nativeSigningStageEnabled(env)||await sourceReceiptVerified(env)!==true)throw Error('Coser candidate not enabled for verified source');
 const verified=await verifyMemberSessionToken(env,binding.tenant,memberToken);
 if(!verified?.email||!verified.member||verified.payload?.member_id!==binding.memberId)throw Error('Coser signer source unavailable');
 const cfg=await readPublicSettings({tenant:binding.tenant,sessionId:binding.sessionId});
 const plans=[];
 const duo=reviewed.duo?.players;
 for(const [kind,entry] of Object.entries(binding.entries)){
  const current=cfg[kind];
  if(!current||current.version!==entry.rule_version||typeof current.rule!=='string'||!current.rule.trim())
   throw Error('Coser group rule changed');
  const selected=reviewed[kind];
  let people;
  if(kind==='duo')people=duo?.map(p=>({name:p.name,email:p.email,minor:ageAtEvent(p.birth)}));
  else if(selected?.performer==='partner'&&duo?.length===2)people=[{name:duo[1].name,email:duo[1].email,minor:ageAtEvent(duo[1].birth)}];
  else {
   // Actual compiled solo/private profile is authoritative only for the same verified account;
   // never copy a different applicant's DOB or identity. Same applicant can also use verified
   // duo player data for an additional show. No DOB -> paper path, not a fabricated adult.
   const exactSolo=reviewed.solo?.privatePlayer;
   const exactDuo=duo?.find(p=>matchingMail(p.email,verified.email));
   const actual=kind==='solo'?exactSolo:(exactDuo??exactSolo);
   if(kind==='solo'&&exactSolo&&!matchingMail(exactSolo.email,verified.email))people=[];
   else if(actual&&matchingMail(actual.email,verified.email))people=[{name:actual.name,email:actual.email,minor:ageAtEvent(actual.birth)}];
   else people=[{name:verified.member.name,email:verified.email,minor:ageAtEvent(verified.member.birth??verified.member.birth_date)}];
  }
  // Native member records do not always contain DOB: paper path is deliberate.
  // Do not manufacture age, identity or partner authorization.
  if(!people?.length||people.some(p=>!p.name))continue;
  const representative=kind==='duo'?verified.email:people[0].email;
  const plan=await planCoserSigning({tenant:binding.tenant,sessionId:binding.sessionId,kind,
    acceptedVersion:entry.rule_version,compiledPlayers:people,verifiedRepresentativeEmail:representative,key:env.AGREEMENT_SIGNING_IDENTITY_KEY,
    readGroupAgreement:async()=>({title:current.displayName||kind,content:current.rule,version:current.version,privacyDisclosure:disclosure})});
  if(!plan.available)continue;
  if(kind!=='duo')plan.signers[0].isRepresentative=String(people[0].email).trim().toLowerCase()===String(verified.email).trim().toLowerCase();
  plans.push(plan);
 }
 const fields={t:binding.tenant,s:binding.sessionId,m:binding.memberId,req:binding.requestId,h:binding.hmac,entries:binding.entries,
 plans:plans.flatMap(p=>p.signers.map(s=>({kind:p.kind,role:s.role,scopeId:s.scopeId,signerId:s.signerId,signerLabel:s.signerLabel,agreement:p.agreement})))};
 const durableMail=env.AGREEMENT_SIGNING_MAIL_MODE==='synthetic-idempotent';
 if(durableMail){
   const deliveries=[];
   for(const plan of plans.filter(x=>x.kind==='duo')){
     for(const signer of plan.signers.filter(x=>!x.isRepresentative)){
       const person=duo[signer.role==='duo-1'?0:1];
       deliveries.push(await prepareDurablePartnerInvitation(env,{tenant:plan.tenant,sessionId:plan.sessionId,scopeId:signer.scopeId,
         signerId:signer.signerId,role:signer.role,revision:plan.agreement.revision,email:person.email}));
     }
   }
   fields.deliveries=deliveries;
 }
 let saved;
 if(activeRpc!==null){
  if(activeRpc==='coser_priced_receive'){
   const args={p_t:fields.t,p_s:fields.s,p_m:fields.m,p_req:fields.req,p_h:fields.h,p_entries:fields.entries,
    p_price_revision:binding.priceRevision??null,p_signing_plans:fields.plans,...(durableMail?{p_deliveries:fields.deliveries}:{})};
   saved=await dbRpc(env,durableMail?'bl_agreement_candidate_coser_priced_receive_active_with_mail':'bl_agreement_candidate_coser_priced_receive_active',args);
  }else if(activeRpc==='coser_wire_team_once_submit'){
   saved=await dbRpc(env,durableMail?'bl_agreement_candidate_coser_receive_active_with_mail':'bl_agreement_candidate_coser_receive_active',fields);
  }else throw Error('Unverified active Coser receive RPC');
 }else saved=await dbRpc(env,durableMail?'bl_agreement_candidate_coser_receive_with_mail':'bl_agreement_candidate_coser_receive',fields);
 if(!saved?.ok)return saved;
 // No retrospective backfill: on replay only return prior committed role for actor, if present.
 // Fresh scopes only verify exact new scope IDs. Retry recovery through authenticated mine.
 if(saved.replayed){
   const actor=await agreementSignerId(env.AGREEMENT_SIGNING_IDENTITY_KEY,binding.tenant,verified.email);
   const roles=Object.keys(binding.entries).flatMap(k=>k==='duo'?['duo-1','duo-2']:[k]);
   const own=[];
   for(const role of roles){
     const sc=await dbRpc(env,'bl_agreement_candidate_scope',{t:binding.tenant,r:saved.receipt,k:role,a:actor});
     if(sc?.enabled&&sc.sessionId===binding.sessionId&&sc.signerId===actor)own.push({registrationId:saved.receipt,agreementSigningAvailable:true,agreementSigningRole:role});
   }
   return {...saved,agreementSigning:own};
 }
 const descriptors=[];
 for(const plan of plans){
  const d=await committedCoserDescriptors({plan,receiptId:saved.receipt,
   resolveCommitted:async x=>dbRpc(env,'bl_agreement_candidate_scope',{t:x.tenant,r:x.registrationId,k:x.role,a:x.signerId}),
   issueOpaqueLink:!durableMail&&plan.kind==='duo'?issueOpaqueLink:undefined,queuePartnerDelivery:!durableMail&&plan.kind==='duo'?queuePartnerDelivery:undefined});
  if(d)descriptors.push(...d);
 }
 return {...saved,agreementSigning:descriptors,agreementSigningState:descriptors.length?'unsigned':'paper-or-unavailable'};
}
