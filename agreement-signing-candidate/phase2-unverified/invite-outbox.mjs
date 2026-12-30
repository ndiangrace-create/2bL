// Durable test-only partner invitation: no production provider and no customer address.
import {agreementSignerId} from './worker-adapter.mjs';
import {nativeSigningStageEnabled} from './native-integration.mjs';
import {productionAttested,signingAddressAllowed,signingMailMode} from './production-signing-policy.mjs';
const hex=b=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
const bytes=s=>new TextEncoder().encode(s);
const decode=b=>new TextDecoder('utf-8',{fatal:true}).decode(b);
const raw=k=>{if(typeof k!=='string'||!/^[a-f0-9]{64}$/i.test(k))throw Error('Missing isolated invitation key');return Uint8Array.from(k.match(/../g),x=>parseInt(x,16));};
const b64=b=>btoa(String.fromCharCode(...new Uint8Array(b)));
const unb64=s=>Uint8Array.from(atob(s),x=>x.charCodeAt(0));
const safeMail=(env,s)=>signingAddressAllowed(env,s);
const normMail=s=>String(s??'').trim().normalize('NFKC').toLowerCase();
const inviteRole=x=>['duo-1','duo-2','talent','debut','photographer'].includes(x);
const aad=d=>bytes(JSON.stringify(['2BL-signing-invite-outbox/v1',d.tenant,d.sessionId,d.scopeId,d.signerId,d.role,d.revision,d.inviteId]));
async function digest(key,token){
 const k=await crypto.subtle.importKey('raw',raw(key),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return hex(new Uint8Array(await crypto.subtle.sign('HMAC',k,bytes('2BL-signing-invite/v1:'+token))));
}
function frontend(env){
 const u=new URL(env.AGREEMENT_SIGNING_FRONTEND_URL);
 if(u.protocol!=='https:'||(productionAttested(env)?String(u)!=='https://2b-love.com/':!u.hostname.endsWith('.invalid'))||u.hash||u.username||u.password||u.search)throw Error('Only isolated frontend setup permitted');
 return u;
}
function enabled(env){
 const keys=[env.AGREEMENT_SIGNING_IDENTITY_KEY,env.AGREEMENT_SIGNING_OTP_KEY,env.AGREEMENT_SIGNING_INVITE_KEY,env.AGREEMENT_SIGNING_MAIL_KEY];
 return nativeSigningStageEnabled(env)&&env.AGREEMENT_SIGNING_MAIL_MODE===signingMailMode(env)&&typeof env.AGREEMENT_SIGNING_MAIL_KEY_ID==='string'&&env.AGREEMENT_SIGNING_MAIL_KEY_ID.length>0&&keys.every(k=>typeof k==='string'&&/^[a-f0-9]{64}$/i.test(k))&&new Set(keys.map(k=>k.toLowerCase())).size===keys.length;
}
export async function prepareDurablePartnerInvitation(env,{tenant,sessionId,scopeId,signerId,role,revision,email}){
 if(!enabled(env)||!inviteRole(role))throw Error('Isolated invitation unavailable');
 const address=normMail(email);
 if(!safeMail(env,address)||await agreementSignerId(env.AGREEMENT_SIGNING_IDENTITY_KEY,tenant,address)!==signerId)throw Error('Partner identity mismatch');
 const inviteId=crypto.randomUUID(),token=hex(crypto.getRandomValues(new Uint8Array(32))),iv=crypto.getRandomValues(new Uint8Array(12));
 const target=frontend(env);target.hash='agreementSigningInvite='+token;
 const d={tenant,sessionId,scopeId,signerId,role,revision,inviteId};
 const key=await crypto.subtle.importKey('raw',raw(env.AGREEMENT_SIGNING_MAIL_KEY),{name:'AES-GCM'},false,['encrypt']);
 const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(d)},key,bytes(JSON.stringify({recipient:address,url:String(target),...(productionAttested(env)?{from:env.AGREEMENT_SIGNING_MAIL_FROM,replyTo:env.AGREEMENT_SIGNING_MAIL_REPLY_TO}:{})})));
 return {...d,tokenHmac:await digest(env.AGREEMENT_SIGNING_INVITE_KEY,token),envelope:{keyId:env.AGREEMENT_SIGNING_MAIL_KEY_ID,iv:hex(iv),cipher:b64(cipher)}};
}
async function open(env,d){
 if(d.envelope?.keyId!==env.AGREEMENT_SIGNING_MAIL_KEY_ID||!/^[a-f0-9]{24}$/.test(d.envelope.iv??'')||
  typeof d.envelope.cipher!=='string'||d.envelope.cipher.length>10000||!inviteRole(d.role))throw Error('Invalid encrypted invitation');
 const iv=Uint8Array.from(d.envelope.iv.match(/../g),x=>parseInt(x,16));
 const key=await crypto.subtle.importKey('raw',raw(env.AGREEMENT_SIGNING_MAIL_KEY),{name:'AES-GCM'},false,['decrypt']);
 const clear=await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:aad(d)},key,unb64(d.envelope.cipher));
 const p=JSON.parse(decode(clear));const target=new URL(p.url),configured=frontend(env);
 const fragment=target.hash;target.hash='';
 if(String(target)!==String(configured)||!/^#agreementSigningInvite=[a-f0-9]{64}$/.test(fragment)||!safeMail(env,p.recipient)||
   await agreementSignerId(env.AGREEMENT_SIGNING_IDENTITY_KEY,d.tenant,p.recipient)!==d.signerId||(productionAttested(env)&&(p.from!==env.AGREEMENT_SIGNING_MAIL_FROM||p.replyTo!==env.AGREEMENT_SIGNING_MAIL_REPLY_TO)))throw Error('Invitation identity mismatch');
 return p;
}
/* Called only by a controlled synthetic scheduler; provider must honor idempotencyKey
 * across ambiguous acceptance and retries. Production integration cannot use this guard.
 */
export async function deliverNextPartnerInvitation(env,{tenant,sessionId,dbRpc,provider}){
 if(!enabled(env)||(productionAttested(env)?provider?.production!==true:provider?.synthetic!==true)||provider?.idempotent!==true||typeof provider.send!=='function')return {state:'disabled'};
 const leaseId=crypto.randomUUID();
 const d=await dbRpc(env,productionAttested(env)?'bl_agreement_candidate_invite_mail_lease_ready':'bl_agreement_candidate_invite_mail_lease',{t:tenant,s:sessionId,l:leaseId});
 if(!d)return {state:'empty'};
 if(d.tenant!==tenant||d.sessionId!==sessionId||d.leaseId!==leaseId)return {state:'invalid-lease'};
 let p,outcome;
 try{p=await open(env,d);}catch{outcome='dead';}
 if(!outcome){
  try{
   const r=await provider.send({recipient:p.recipient,url:p.url,idempotencyKey:'2BL-signing-invite-'+d.inviteId,...(productionAttested(env)?{kind:'invite',id:d.inviteId,from:p.from,replyTo:p.replyTo}:{})});
   outcome=r?.accepted===true?'sent':r?.retryable===false?'dead':'retry';
  }catch{outcome='retry';}
 }
 const ok=await dbRpc(env,productionAttested(env)?'bl_agreement_candidate_invite_mail_finish_ready':'bl_agreement_candidate_invite_mail_finish',{t:tenant,s:sessionId,i:d.inviteId,l:leaseId,outcome});
 return {state:ok===true?outcome:'lease-lost'};
}
