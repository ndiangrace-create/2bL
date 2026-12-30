// Production delivery uses already verified 2BL provider function, never direct browser/network access.
import {agreementSignerId} from './worker-adapter.mjs';
import {productionAttested,signingAddressAllowed,PRODUCTION_SIGNING_TENANT as T} from './production-signing-policy.mjs';
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i,HEX=/^[a-f0-9]{64}$/i;
const hex=b=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join(''),raw=k=>{if(!HEX.test(k??''))throw Error('Missing outbox key');return Uint8Array.from(k.match(/../g),x=>parseInt(x,16));},encode=s=>new TextEncoder().encode(s),b64=x=>btoa(String.fromCharCode(...new Uint8Array(x)));
const aad=d=>encode(JSON.stringify(['2BL-signing-otp-outbox/v1',d.tenant,d.sessionId,d.scopeId,d.actorId,d.revision,d.challengeId]));
const escape=x=>String(x).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export async function prepareDurableOtp(env,{scope,actor,challengeId,code,address}){
 if(!productionAttested(env)||scope?.tenant!==T||scope.signerId!==actor.id||!UUID.test(scope.id??'')||!UUID.test(actor.id??'')||!UUID.test(challengeId??'')||!HEX.test(scope.agreement?.revision??'')||!/^\d{6}$/.test(code??'')||!signingAddressAllowed(env,address)||await agreementSignerId(env.AGREEMENT_SIGNING_IDENTITY_KEY,T,address)!==actor.id)throw Error('Signing queue identity unavailable');
 const d={tenant:T,sessionId:scope.sessionId,scopeId:scope.id,actorId:actor.id,revision:scope.agreement.revision,challengeId};
 const iv=crypto.getRandomValues(new Uint8Array(12)),key=await crypto.subtle.importKey('raw',raw(env.AGREEMENT_SIGNING_OTP_OUTBOX_KEY),'AES-GCM',false,['encrypt']);
 const message={recipient:address,code,from:env.AGREEMENT_SIGNING_MAIL_FROM,replyTo:env.AGREEMENT_SIGNING_MAIL_REPLY_TO};
 const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(d)},key,encode(JSON.stringify(message)));
 return {...d,envelope:{keyId:env.AGREEMENT_SIGNING_OTP_OUTBOX_KEY_ID,iv:hex(iv),cipher:b64(cipher)}};
}
async function open(env,d){
 if(!d||d.tenant!==T||!UUID.test(d.challengeId??'')||!UUID.test(d.scopeId??'')||!UUID.test(d.actorId??'')||!HEX.test(d.revision??'')||Date.parse(d.expiresAt)<=Date.now()+1000||!Number.isFinite(Date.parse(d.expiresAt))||d.envelope?.keyId!==env.AGREEMENT_SIGNING_OTP_OUTBOX_KEY_ID||!(/^[a-f0-9]{24}$/.test(d.envelope.iv??''))||typeof d.envelope.cipher!=='string'||d.envelope.cipher.length>8000)throw Error('Outbox invalid');
 const key=await crypto.subtle.importKey('raw',raw(env.AGREEMENT_SIGNING_OTP_OUTBOX_KEY),'AES-GCM',false,['decrypt']),iv=Uint8Array.from(d.envelope.iv.match(/../g),x=>parseInt(x,16));
 const clear=await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:aad(d)},key,Uint8Array.from(atob(d.envelope.cipher),c=>c.charCodeAt(0)));
 const x=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(clear));
 if(!/^\d{6}$/.test(x.code??'')||!signingAddressAllowed(env,x.recipient)||await agreementSignerId(env.AGREEMENT_SIGNING_IDENTITY_KEY,T,x.recipient)!==d.actorId||
  x.from!==env.AGREEMENT_SIGNING_MAIL_FROM||x.replyTo!==env.AGREEMENT_SIGNING_MAIL_REPLY_TO)throw Error('Outbox identity or sender changed');
 return x;
}
export function makeExistingSigningProvider(env,{vendorEmailSendProvider,authorizeDelivery}){
 if(!productionAttested(env)||(typeof vendorEmailSendProvider!=='function'||typeof authorizeDelivery!=='function'))return null;
 async function send(x){
  if(!productionAttested(env)||!x||!signingAddressAllowed(env,x.recipient)||!UUID.test(x.id??'')||!['otp','invite'].includes(x.kind)||x.from!==env.AGREEMENT_SIGNING_MAIL_FROM||x.replyTo!==env.AGREEMENT_SIGNING_MAIL_REPLY_TO)return {accepted:false,retryable:false};
  if(!await authorizeDelivery(env))return {accepted:false,retryable:true};
  const otp=x.kind==='otp',url=otp?null:new URL(x.url);
  if(otp?!/^\d{6}$/.test(x.code??''):url.origin!=='https://2b-love.com'||url.pathname!=='/'||url.search||!/^#agreementSigningInvite=[a-f0-9]{64}$/.test(url.hash))return {accepted:false,retryable:false};
  const subject=otp?'兔彼樂｜活動合約簽署驗證碼':'兔彼樂｜請完成您的活動合約簽署';
  const html=otp?'<p>您正在進行活動合約簽署。</p><p>驗證碼：<strong>'+escape(x.code)+'</strong></p><p>請在畫面顯示的有效期限內使用。若非本人操作請忽略，切勿轉交驗證碼。</p>':'<p>您已被列為活動參與者，請使用自己的會員資料登入並完成本人合約簽署。</p><p><a href="'+escape(x.url)+'">前往我的簽署頁面</a></p><p>請勿將私人簽署連結轉傳。</p>';
  try{
   // Existing provider adds its established vendor-registration/ prefix. Distinct signing nonce namespace cannot collide with original UUID.
   const p={to:x.recipient,subject,nonce:'signing-'+x.kind+'-'+x.id};
   const result=await vendorEmailSendProvider(env,p,html,x.from,x.replyTo);
   return {accepted:result?.status==='accepted',retryable:result?.status!=='rejected'||result?.provider_http_status===429};
  }catch{return {accepted:false,retryable:true};}
 }
 return {production:true,idempotent:true,send};
}
export async function deliverNextOtp(env,{dbRpc,provider}){
 if(!productionAttested(env)||provider?.production!==true||provider.idempotent!==true||typeof provider.send!=='function')return {state:'disabled'};
 const l=crypto.randomUUID(),d=await dbRpc(env,'bl_agreement_candidate_otp_mail_lease',{p_tenant:T,p_lease:l});if(!d)return {state:'empty'};
 if(d.tenant!==T||d.leaseId!==l)return {state:'invalid-lease'};
 let msg,outcome;
 try{msg=await open(env,d);}catch{outcome='dead';}
 if(!outcome){try{const r=await provider.send({...msg,kind:'otp',id:d.challengeId});outcome=r.accepted?'sent':r.retryable===false?'dead':'retry';}catch{outcome='retry';}}
 const saved=await dbRpc(env,'bl_agreement_candidate_otp_mail_finish',{p_tenant:T,p_challenge:d.challengeId,p_lease:l,p_outcome:outcome});
 return {state:saved===true?outcome:'lease-lost'};
}
