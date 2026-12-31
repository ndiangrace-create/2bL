// Isolated generic held finalization notification. Existing authorized provider and exact template renderer only.
// No actual sends unless formal attestation + held schema/DB readiness are present; no plaintext stored/logged.
import {productionAttested,signingAddressAllowed} from './production-signing-policy.mjs';
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i,ID=/^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/,HEX=/^[a-f0-9]{64}$/i,T='tuibile';
const enc=s=>new TextEncoder().encode(s),hex=x=>Array.from(x,b=>b.toString(16).padStart(2,'0')).join('');
function b64(bytes){let s='';for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(s);}
const raw=k=>{if(!HEX.test(k??''))throw Error('key');return Uint8Array.from(k.match(/../g),x=>parseInt(x,16));};
const aad=d=>enc(JSON.stringify(['2BL-final-submission-notice/v1',d.tenant,d.sessionId,d.registrationId,d.groupId,d.id,d.kind]));
const validMessage=(env,x)=>x&&signingAddressAllowed(env,x.to)&&typeof x.subject==='string'&&x.subject.length>0&&x.subject.length<=300&&!/\r|\n/.test(x.subject)&&typeof x.html==='string'&&x.html.length>0&&enc(x.html).length<=240000&&x.from===env.AGREEMENT_SIGNING_MAIL_FROM&&x.replyTo===env.AGREEMENT_SIGNING_MAIL_REPLY_TO;
async function seal(env,d,x){
 if(!validMessage(env,x))throw Error('render');const iv=crypto.getRandomValues(new Uint8Array(12)),key=await crypto.subtle.importKey('raw',raw(env.AGREEMENT_SIGNING_MAIL_KEY),'AES-GCM',false,['encrypt']);
 const msg={to:x.to,subject:x.subject,html:x.html,from:x.from,replyTo:x.replyTo},cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(d)},key,enc(JSON.stringify(msg)));
 return {keyId:env.AGREEMENT_SIGNING_MAIL_KEY_ID,iv:hex(iv),cipher:b64(new Uint8Array(cipher))};
}
async function open(env,d){
 const e=d.envelope;if(e?.keyId!==env.AGREEMENT_SIGNING_MAIL_KEY_ID||!(/^[a-f0-9]{24}$/.test(e.iv??''))||typeof e.cipher!=='string'||e.cipher.length>350000)throw Error('envelope');
 const key=await crypto.subtle.importKey('raw',raw(env.AGREEMENT_SIGNING_MAIL_KEY),'AES-GCM',false,['decrypt']),iv=Uint8Array.from(e.iv.match(/../g),x=>parseInt(x,16));
 const clear=await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:aad(d)},key,Uint8Array.from(atob(e.cipher),c=>c.charCodeAt(0)));
 const msg=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(clear));if(!validMessage(env,msg))throw Error('render');return msg;
}
export async function deliverNextFinalSubmissionNotice(env,{dbRpc,renderNotice,vendorEmailSendProvider,authorizeDelivery}){
 if(!productionAttested(env)||env.AGREEMENT_SIGNING_SUBMISSION_HOLD_SCHEMA_READY!=='true'||[dbRpc,renderNotice,vendorEmailSendProvider,authorizeDelivery].some(fn=>typeof fn!=='function'))return {state:'disabled'};
 const lease=crypto.randomUUID(),d=await dbRpc(env,'bl_agreement_candidate_final_notice_lease',{p_t:T,p_lease:lease});
 if(!d)return {state:'empty'};
 if(d.tenant!==T||d.leaseId!==lease||!UUID.test(d.id??'')||!UUID.test(d.groupId??'')||!ID.test(d.sessionId??'')||!ID.test(d.registrationId??'')||!['registration','fastpass-approval'].includes(d.kind)||!Number.isFinite(Date.parse(d.createdAt)))return {state:'invalid-lease'};
 let msg,outcome;
 try{
  if(d.envelope)msg=await open(env,d);else {
   let r;try{r=await renderNotice(env,d);}catch{r={retryable:true};}
   if(r?.disabled===true)outcome='skipped';
   else if(!r||r.retryable===true)outcome='retry';
   else{const envelope=await seal(env,d,r);if(await dbRpc(env,'bl_agreement_candidate_final_notice_bind',{p_t:T,p_id:d.id,p_lease:lease,p_envelope:envelope})!==true)return {state:'lease-lost'};msg=await open(env,{...d,envelope});}
  }
 }catch{outcome='dead';}
 if(!outcome){
  let authorized=false;try{authorized=await authorizeDelivery(env)===true;}catch{}if(!authorized)outcome='retry';
  else {let state;try{state=await dbRpc(env,'bl_agreement_candidate_final_notice_authorize',{p_t:T,p_id:d.id,p_lease:lease,p_expected_email:msg.to});}catch{state='retry';}if(state==='skip')outcome='skipped';else if(state!=='send')outcome='retry';}
  if(!outcome)try{const r=await vendorEmailSendProvider(env,{to:msg.to,subject:msg.subject,nonce:'signing-final-notice-'+d.id},msg.html,msg.from,msg.replyTo);outcome=r?.status==='accepted'?'sent':r?.status==='rejected'&&r?.provider_http_status!==429?'dead':'retry';}catch{outcome='retry';}
 }
 const ok=await dbRpc(env,'bl_agreement_candidate_final_notice_finish',{p_t:T,p_id:d.id,p_lease:lease,p_outcome:outcome});
 return {state:ok===true?outcome:'lease-lost'};
}
