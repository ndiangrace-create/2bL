// Production-shaped but isolation-only native RPC adapter. No writes to a live Supabase project.
import {candidateRpcBindings} from './rpc-bindings.mjs';
import {compileTeamOnce} from '../2bl-coser-combined/team-once.mjs';
const bytes=x=>new TextEncoder().encode(JSON.stringify(x));
const hex=x=>Array.from(x,b=>b.toString(16).padStart(2,'0')).join('');
const b64=x=>{let t='';for(let n=0;n<x.length;n+=8192)t+=String.fromCharCode(...x.subarray(n,n+8192));return btoa(t);};
const taiwanDay=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export async function candidateTeamOnceBindings(env,{dbRpc,privateMedia,keyBytes,keyId,retentionUntil,day=taiwanDay,linkMode=false}){
 if(!(keyBytes instanceof Uint8Array)||keyBytes.length!==32||typeof keyId!=='string'||!keyId||!Number.isSafeInteger(retentionUntil)||retentionUntil<=Date.now())throw Error('Require explicit staged data policy');
 const base=candidateRpcBindings(env,{dbRpc,privateMedia,linkMode});
 const sealKey=await crypto.subtle.importKey('raw',keyBytes,'AES-GCM',false,['encrypt']);
 const verifyPhoto=(x)=>dbRpc(env,'coser_wire_verify_photo',{p_t:x.tenant,p_s:x.sessionId,p_m:x.memberId,p_req:x.requestId,p_kind:'duo',p_ref:x.ref});
 async function stage(s){
  if(s.kind!=='duo')return base.stageProtected(s);
  const p=s.record;
  const ref=crypto.randomUUID(),iv=crypto.getRandomValues(new Uint8Array(12));
  const aad=bytes(['coser-team-once-1',s.tenant,s.sessionId,s.memberId,s.requestId,p.ruleVersion,ref,retentionUntil,keyId]);
  const sealed=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad},sealKey,bytes(p.players));
  const projection={...Object.fromEntries(['performance','intro','workType','times','props','audio','propsDetail','audioDetail'].map(k=>[k,p[k]])),photoMode:p.photo.mode,photoExpected:p.photo.expected??null,...(p.photo.url?{externalPhotoUrl:p.photo.url}:{})};
  return dbRpc(env,'coser_wire_team_once_stage',{t:s.tenant,s:s.sessionId,m:s.memberId,req:s.requestId,h:s.hmac,v:p.ruleVersion,r:ref,p:projection,
    pr:{keyId,expiry:retentionUntil,iv:hex(iv),cipher:b64(new Uint8Array(sealed))},expiry:new Date(retentionUntil).toISOString(),photo:p.photo.attachment??null});
 }
 const recv=s=>dbRpc(env,'coser_wire_team_once_submit',{t:s.tenant,s:s.sessionId,m:s.memberId,req:s.requestId,h:s.hmac,entries:s.entries});
 return {...base,readiness:{...base.readiness,protectedProofs:true,teamOnce:true},compileTeamOnce:s=>compileTeamOnce({...s,day:day(),verifyPhoto,linkMode}),stageProtected:stage,receive:recv,receiveTeamOnce:recv};
}

// Caller must verify scoped onsite permission and, separately, accepted duo receipt, every request.
export async function makeDoorDetailResolver({dbRpc,readKeys,ageAsOf='2027-03-13',clock=Date.now}){
 const fromHex=x=>Uint8Array.from(x.match(/../g),b=>parseInt(b,16));
 return async ({env,tenant,sessionId,receipt,actorId})=>{
  if(tenant!=='tuibile'||sessionId!=='SES_46f5567c897d42a181d6'||!actorId)return null;
  const v=await dbRpc(env,'coser_wire_door_read_envelope',{t:tenant,s:sessionId,r:receipt,a:actorId});
  const q=v?.record;
  if(!q||!Number.isSafeInteger(q.expiry)||q.expiry<=clock()||!/^([a-f0-9]{2}){12}$/.test(q.iv??'')||typeof q.cipher!=='string'||q.cipher.length>22000)return null;
  const kb=await readKeys(env,q.keyId);
  if(!(kb instanceof Uint8Array)||kb.length!==32)return null;
  const key=await crypto.subtle.importKey('raw',kb,'AES-GCM',false,['decrypt']);
  const aad=bytes(['coser-team-once-1',tenant,sessionId,v.memberId,v.requestId,v.version,v.ref,q.expiry,q.keyId]);
  const decoded=await crypto.subtle.decrypt({name:'AES-GCM',iv:fromHex(q.iv),additionalData:aad},key,Uint8Array.from(atob(q.cipher),x=>x.charCodeAt(0)));
  const pair=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(decoded));
  if(!Array.isArray(pair)||pair.length!==2||pair.some(x=>typeof x.name!=='string'||!x.name.trim()||typeof x.birth!=='string'))return null;
  const threshold=String(Number(ageAsOf.slice(0,4))-18).padStart(4,'0')+ageAsOf.slice(4);
  const toSafe=x=>({name:x.name,minor:x.birth>threshold});
  return {player1:toSafe(pair[0]),player2:toSafe(pair[1])};
 };
}
