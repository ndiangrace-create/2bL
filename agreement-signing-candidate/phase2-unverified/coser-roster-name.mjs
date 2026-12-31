// Internal name-only projection for exactly authorized dated roster, no public raw ciphertext route.
import {nativeSigningStageEnabled} from './native-integration.mjs';
import {duoRepresentativeProjection,validRepresentativeTeammate} from './duo-representative-policy.mjs';
const T='tuibile',S='SES_46f5567c897d42a181d6',uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v),label=v=>typeof v==='string'&&v.trim().length>0&&v.trim().length<=160&&!/[\x00-\x1f\x7f]/.test(v)?v.trim():null;
const hex=v=>Uint8Array.from(v.match(/../g),x=>parseInt(x,16)),utf8=x=>new TextEncoder().encode(JSON.stringify(x));
export async function projectDatedRosterName(snapshot,o,{readKey,clock=Date.now}){
 if(!snapshot||snapshot.tenant!==T||snapshot.sessionId!==S||snapshot.activityDate!==o.activityDate||snapshot.registrationId!==o.registrationId||snapshot.role!==o.role||o.tenant!==T||o.sessionId!==S)return null;
 const x=snapshot.source;if(x?.sourceKind==='verified-current-member')return label(x.name);const q=x?.envelope;
 if(!['solo','duo'].includes(x?.sourceKind)||!q||!uuid(x.requestId)||!uuid(x.ref)||typeof x.memberId!=='string'||typeof x.ruleVersion!=='string'||!x.ruleVersion||typeof q.keyId!=='string'||!Number.isSafeInteger(q.expiry)||q.expiry<=clock()||!/^([a-f0-9]{2}){12}$/.test(q.iv??'')||typeof q.cipher!=='string'||q.cipher.length>24000||![0,1].includes(x.playerIndex)||x.sourceKind==='solo'&&x.playerIndex!==0)return null;
 if(o.role==='duo-1'&&x.playerIndex!==0||o.role==='duo-2'&&x.playerIndex!==1||o.role==='solo'&&x.sourceKind!=='solo')return null;
 try{const bytes=await readKey(q.keyId);if(!(bytes instanceof Uint8Array)||bytes.length!==32)return null;const key=await crypto.subtle.importKey('raw',bytes,'AES-GCM',false,['decrypt']);
 const aad=x.sourceKind==='duo'?['coser-team-once-1',T,S,x.memberId,x.requestId,x.ruleVersion,x.ref,q.expiry,q.keyId]:['2BL-solo-profile-v1',T,S,x.memberId,x.requestId,x.ruleVersion,q.keyId,q.expiry];
 const raw=await crypto.subtle.decrypt({name:'AES-GCM',iv:hex(q.iv),additionalData:utf8(aad)},key,Uint8Array.from(atob(q.cipher),c=>c.charCodeAt(0)));
 const obj=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));
 if(x.sourceKind==='duo'){if(!Array.isArray(obj)||obj.length!==2)return null;const marker=duoRepresentativeProjection(o).duoRepresentativeConsent,minimal=validRepresentativeTeammate(obj[1]);if(marker&&!minimal||!marker&&minimal)return null;return label(obj[x.playerIndex]?.name);}return obj&&!Array.isArray(obj)?label(obj.name):null;
 }catch{return null}
}
export function makeDatedRosterNameLoader({dbRpc}){
 if(typeof dbRpc!=='function')throw Error('scoped db required');
 return async(env,o)=>{
 if(!nativeSigningStageEnabled(env)||env.AGREEMENT_SIGNING_ROSTER_LABELS_READY!=='true'||env.COSER_NATIVE_ATTENDANCE_READY!=='true'||o.tenant!==T||o.sessionId!==S)return null;
 const snap=await dbRpc(env,'bl_agreement_candidate_coser_roster_name',{p_t:T,p_s:S,p_date:o.activityDate,p_reg:o.registrationId,p_role:o.role});
 return projectDatedRosterName(snap,o,{readKey:async id=>env.COSER_PROFILE_KEY_ID===id&&/^[a-f0-9]{64}$/.test(env.COSER_PROFILE_KEY_HEX??'')?hex(env.COSER_PROFILE_KEY_HEX):null});
 }
}
