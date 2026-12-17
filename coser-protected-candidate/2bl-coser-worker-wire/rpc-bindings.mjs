import {CONTEST_SESSION} from '../2bl-coser-combined/duo-contract.mjs';
const TENANT='tuibile';
const scope=s=>s.tenant===TENANT&&s.sessionId===CONTEST_SESSION;
const required=(s,m)=>s&&typeof s[m]==='function';
const onlyObject=x=>x&&typeof x==='object'&&!Array.isArray(x);
function canonical(x){
 if(Array.isArray(x))return x.map(canonical);
 if(onlyObject(x))return Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])]));
 return x;
}
async function tag(secret,domain,value){
 if(typeof secret!=='string'||secret.length<32)throw Error('Dedicated staging HMAC key required');
 const enc=new TextEncoder();
 const key=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,enc.encode(domain+'\n'+JSON.stringify(canonical(value))))),b=>b.toString(16).padStart(2,'0')).join('');
}
// Adapter for an isolated candidate PostgREST; calls the native Worker's dbRpc, not a live target here.
// The host must own a private service binding that gives no participant the service key or arbitrary lookup.
export function candidateRpcBindings(env,{dbRpc,privateMedia,duoService,linkMode=false}){
 if(typeof dbRpc!=='function')throw Error('native Worker RPC binding is missing');
 const call=(name,s,p={})=>{
  if(!scope(s))throw Error('Unrecognized tenant/session');
  return dbRpc(env,name,p);
 };
 const who=(x)=>typeof x==='string'&&x.length>0&&x.length<=160;
 const args=s=>({t:s.tenant,s:s.sessionId});
 const accept=async(s,refs)=>{
  if(!who(s.memberId))throw Error('Missing verified member');
  return call('coser_fixture_atomic_receive',s,{p_tenant:s.tenant,p_session:s.sessionId,p_member:s.memberId,p_key:s.requestId,p_hmac:s.hmac,p_entries:s.entries,p_refs:refs});
 };
 const hasSecret=typeof env.COSER_FIXTURE_HMAC_KEY==='string'&&env.COSER_FIXTURE_HMAC_KEY.length>=32;
 const photos=hasSecret&&['uploadPhoto','verifyAssets','stageProtected'].every(k=>required(privateMedia,k));
 const photoLinks=linkMode===true&&hasSecret&&required(privateMedia,'stageProtected');
 const duo=photos&&['proof','confirmation','submission','stageTeam'].every(k=>required(duoService,k));
 const notRegistered=()=>{throw Error('This is a public staging binding; no admin here');};
 return {
  readiness:{enabled:photos||photoLinks,identity:true,photoUploads:photos&&!linkMode,photoLinks,protectedProofs:duo,receive:photos||photoLinks},
  ...(duo?{duo:duoService}:{}),
  readPublicSettings:s=>call('coser_wire_public_settings',s,args(s)),
  readMine:s=>who(s.memberId)?call('coser_wire_read_mine',s,{...args(s),m:s.memberId}):notRegistered(),
  authorizeStaff:notRegistered,readRoster:notRegistered,writeOptions:notRegistered,review:notRegistered,
  uploadPhoto:photos?s=>scope(s)&&who(s.memberId)?privateMedia.uploadPhoto(s):notRegistered():undefined,
  stageProtected:(photos||photoLinks)?s=>scope(s)&&who(s.memberId)?privateMedia.stageProtected(s):notRegistered():notRegistered,
  verifyAssets:photos?s=>scope(s)&&who(s.memberId)?privateMedia.verifyAssets(s):notRegistered():notRegistered,
  receive:s=>accept(s,[]),
  receiveWithDuoProofs:duo?s=>accept(s,s.initialRefs):undefined,
  receiptTag:s=>tag(env.COSER_FIXTURE_HMAC_KEY,'coser-receipt-v1',s),
  pairTag:(s,players)=>tag(env.COSER_FIXTURE_HMAC_KEY,'coser-pair-v1',{tenant:s.tenant,session:s.sessionId,players:players.map(x=>x.participant).sort()}),
 };
}
