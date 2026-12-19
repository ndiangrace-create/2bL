import {validateSoloEntry} from './solo-entry.mjs';
const T='tuibile',S='SES_46f5567c897d42a181d6';
export function withSoloCandidate(core,{env,dbRpc,photoLink,activityDate,sealPrivateProfile,retentionUntil}){
 // Both activation flags are required. This candidate never sets either flag.
 if(env?.COSER_PRICING_READY!=='true'||env?.COSER_SOLO_READY!=='true')return core;
 if(typeof sealPrivateProfile!=='function'||!Number.isSafeInteger(retentionUntil)||retentionUntil<=Date.now())
  throw Error('Solo protected profile storage is not ready');
 const scope=x=>x?.tenant===T&&x?.sessionId===S&&typeof x?.memberId==='string';
 return {...core, readiness:{...core.readiness,solo:true},
  compileSolo({scope:q,version,body}){
   if(!scope(q)||typeof version!=='string'||!version)throw Error('Scope');
   return validateSoloEntry(body,{photoLink,activityDate});
  },
  async stageProtected(q){
   if(q.kind!=='solo')return core.stageProtected(q);
   if(!scope(q)||!q.record?.privatePlayer||!q.record?.review)return null;
   // Use a protected profile adapter, never write applicant contact into public review payload.
   const p=await sealPrivateProfile({tenant:T,sessionId:S,memberId:q.memberId,requestId:q.requestId,
    entryKind:'solo',ruleVersion:q.record.ruleVersion,retentionUntil,players:[q.record.privatePlayer]});
   return dbRpc(env,'coser_stage_solo_protected',{p_t:T,p_s:S,p_m:q.memberId,p_req:q.requestId,
    p_hash:q.hmac,p_payload:q.record.review,p_private:p,p_exp:new Date(retentionUntil).toISOString()});
  }
 };
}
