import nativeBase,{coserNativeDbRpc as dbRpc,coserNativeVerifyMember as verifyMemberSessionToken,coserNativeStaff as loadFreshAdminAuthorization,coserNativeSessionScope as _authAllowsSession,coserOriginalTransferProfile as readTransferSnapshot} from './candidate-base-exports.mjs';
import {CONTEST_SESSION} from '../2bl-coser-combined/duo-contract.mjs';
import {bindExisting2BL} from '../2bl-coser-combined/identity-2bl.mjs';
import {wireCoserStaging} from '../2bl-coser-worker-wire/staging-bridge.mjs';
import {wireCoserStaffStaging} from '../2bl-coser-worker-wire/staff-bridge.mjs';
import {makeDoorDetailResolver} from '../2bl-coser-worker-wire/team-once-bindings.mjs';
import {makeSoloProtectedProfile} from './solo-protected-profile.mjs';
import {nativeTeamOnceBindings} from './native-bindings.mjs';
import {makeNativePhotoStorage} from './photo-storage.mjs';
import {makeJpegSanitizer} from './photo-normalize.mjs';
import jpeg from 'jpeg-js';
import {photoLink} from '../2bl-coser-combined/photo-link.mjs';
const sanitize=makeJpegSanitizer(jpeg);
const auth={dbRpc,verifyMemberSessionToken,loadFreshAdminAuthorization,_authAllowsSession};
// The launch scope is the single team form. Never expose the abandoned separate
// invitations, identity-document, mailbox confirmation, or signature endpoints.
const RETIRED_DUO_ACTIONS=new Set(['coserDuoStart','coserDuoStatus','coserDuoPrepare','coserDuoMailSend','coserDuoMailConfirm','coserDuoProof','coserDuoConfirm']);
function retiredDuoResponse(){
 return new Response(JSON.stringify({ok:false,error:'請由同一位代表在原報名表填完兩人資料'}),{status:503,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
}
const validMode=e=>e.COSER_NATIVE_MODE==='configured'&&e.COSER_APPROVED_SESSION===CONTEST_SESSION&&e.SUPABASE_URL?.replace(/\/$/,'')==='https://douhmxipedgpfbvfynbq.supabase.co';
const key=e=>{
 const raw=e.COSER_PROFILE_KEY_HEX;
 if(typeof raw!=='string'||!/^[a-f0-9]{64}$/.test(raw))return null;
 return Uint8Array.from(raw.match(/../g),x=>parseInt(x,16));
};
const resolveDuoDoorDetails=await makeDoorDetailResolver({dbRpc,readKeys:async(env,id)=>validMode(env)&&env.COSER_PROFILE_KEY_ID===id?key(env):null});
const contestDate='2027-03-13'; // Original published event; do not infer from applicant data.
const getSoloProfile=async env=>makeSoloProtectedProfile({keyBytes:key(env),keyId:env.COSER_PROFILE_KEY_ID,
 readKey:async id=>validMode(env)&&env.COSER_PROFILE_KEY_ID===id?key(env):null});
async function resolveSoloDoorDetails({env,tenant,sessionId,receipt,actorId}){
 if(!validMode(env)||env.COSER_SOLO_READY!=='true'||tenant!=='tuibile'||sessionId!==CONTEST_SESSION)return null;
 const q=await dbRpc(env,'coser_open_solo_door_profile',{t:tenant,s:sessionId,r:receipt,a:actorId});
 if(!q)return null;
 const adapter=await getSoloProfile(env);
 return adapter.openDoorProfile({...q,tenant,sessionId},{onsiteAllowed:true,accepted:true,activityDate:contestDate});
}
async function resolveReviewPhoto({env,tenant,sessionId,receipt,kind,actorId}){
 if(!validMode(env)||tenant!=='tuibile'||sessionId!==CONTEST_SESSION)return null;
 const metadata=await dbRpc(env,'coser_review_open_photo',{t:tenant,s:sessionId,r:receipt,k:kind,a:actorId});
 if(!metadata)return null;
 if(metadata.externalPhotoUrl){const url=photoLink(metadata.externalPhotoUrl);return url?{externalPhotoUrl:url}:null;}
 const photo=await makeNativePhotoStorage(env,{dbRpc,sessionId,validateImage:sanitize,evaluateExpiry:async()=>0});
 return photo.readForReviewer(metadata);
}
const wrapped=wireCoserStaffStaging(wireCoserStaging(nativeBase,auth,async e=>{
 if(!validMode(e))throw Error('2BL experience disabled for this worker');
 const retentionUntil=Date.parse(e.COSER_PRIVATE_UNTIL);
 const keyBytes=key(e);
 if(!keyBytes||!Number.isFinite(retentionUntil)||retentionUntil<=Date.now())throw Error('Protected 2BL registration configuration required');
 const bindings=Object.create(e);
 // Domain-separated receipt/pair signing even when no legacy staging HMAC binding was provisioned.
 const hk=await crypto.subtle.importKey('raw',keyBytes,{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const derived=Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',hk,new TextEncoder().encode('2BL Coser receipt and pair v1'))),x=>x.toString(16).padStart(2,'0')).join('');
 Object.defineProperty(bindings,'COSER_FIXTURE_HMAC_KEY',{value:e.COSER_FIXTURE_HMAC_KEY||derived});
 const soloProfile=e.COSER_SOLO_READY==='true'&&e.COSER_PRICING_READY==='true'?await getSoloProfile(e):null;
 return nativeTeamOnceBindings(bindings,{dbRpc,sessionId:CONTEST_SESSION,validateImage:sanitize,soloProfile,soloActivityDate:contestDate,memberBinding:bindExisting2BL(bindings,auth),readTransferSnapshot,
  evaluateExpiry:async()=>retentionUntil,keyBytes,keyId:e.COSER_PROFILE_KEY_ID,retentionUntil,linkMode:true});
}),auth,dbRpc,{resolveDuoDoorDetails,resolveSoloDoorDetails,resolveReviewPhoto,readTransferSnapshot});
export default {...nativeBase,scheduled(ev,env,ctx){
 if(validMode(env)&&env.COSER_RETENTION_ENABLED==='true'&&ev.cron!=='* * * * *'&&new Date(ev.scheduledTime).getUTCHours()===2){
  const retention=makeNativePhotoStorage(env,{dbRpc,sessionId:CONTEST_SESSION,validateImage:sanitize,evaluateExpiry:async()=>0})
   .then(storage=>storage.reapExpired()).catch(()=>{console.error('2BL Coser scheduled photo retention failed');});
  if(typeof ctx?.waitUntil==='function')ctx.waitUntil(retention);
 }
 return nativeBase.scheduled(ev,env,ctx);
},fetch(req,env,ctx){
 const action=new URL(req.url).searchParams.get('action')??'';
 if(!action.startsWith('coser'))return nativeBase.fetch(req,env,ctx);
 if(RETIRED_DUO_ACTIONS.has(action))return retiredDuoResponse();
 // Construct state only for new actions; never replace secrets/sessions on the pre-existing routes.
 const scoped=Object.create(env);
 Object.defineProperty(scoped,'COSER_INTEGRATION_MODE',{value:validMode(env)?'staging':'off'});
 return wrapped.fetch(req,scoped,ctx);
}};
