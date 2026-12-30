import {agreementSignerId} from './worker-adapter.mjs';
const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
async function tokenDigest(key,token){
 if(typeof key!=='string'||!(/^[0-9a-f]{64}$/i.test(key)))throw Error('Invite secret required');
 const k=await crypto.subtle.importKey('raw',Uint8Array.from(key.match(/../g),x=>parseInt(x,16)),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return hex(new Uint8Array(await crypto.subtle.sign('HMAC',k,new TextEncoder().encode('2BL-signing-invite/v1:'+token))));
}
/* Internal capability issuer. Invoke only after real duo atomic scope/receipt commit.
 * Frontend claim requires partner's own verified native member token. Separate per-signature OTP follows.
 * Token in fragment avoids HTTP referer/query transmission; frontend must remove fragment after capture.
 * Real mail outbox must reliably deliver once or formally revoke/reissue; never log opaqueUrl.
 */
export async function issuePartnerLink(env,{scopeId,signerId,frontendUrl},dbRpc){
 const token=hex(crypto.getRandomValues(new Uint8Array(32))),id=crypto.randomUUID();
 const target=new URL(frontendUrl);if(target.protocol!=='https:'||target.username||target.password||target.hash)throw Error('Invalid configured signing URL');
 const h=await tokenDigest(env.AGREEMENT_SIGNING_INVITE_KEY,token);
 const ok=await dbRpc(env,'bl_agreement_candidate_issue_invite',{s:scopeId,a:signerId,i:id,h});
 if(ok!==true)return null;
 target.hash='agreementSigningInvite='+token;
 return {opaqueUrl:String(target)};
}
export async function claimPartnerLink(env,p,{verifyMemberSessionToken,dbRpc}){
 if(!p||typeof p.tenant!=='string'||typeof p.memberToken!=='string'||typeof p.inviteToken!=='string'||!(/^[a-f0-9]{64}$/i.test(p.inviteToken)))return null;
 const actor=await verifyMemberSessionToken(env,p.tenant,p.memberToken);
 if(!actor?.member||!actor.email)return null;
 const a=await agreementSignerId(env.AGREEMENT_SIGNING_IDENTITY_KEY,p.tenant,actor.email);
 const h=await tokenDigest(env.AGREEMENT_SIGNING_INVITE_KEY,p.inviteToken);
 return dbRpc(env,'bl_agreement_candidate_claim_invite',{t:p.tenant,a,h});
}
